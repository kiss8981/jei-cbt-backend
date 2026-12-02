import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, MoreThan } from 'typeorm';
import { randomUUID } from 'crypto';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportChunk } from 'src/entities/question-import-chunk.entity';
import { AdminQuestionImportReviewService } from './admin.question-import-review.service';
import { ImportExtractionService } from './extract/import-extraction.service';
import { QuestionImportSimilarityService } from './similarity/similarity.service';
import { invalidateApproval } from './review/approval';
import {
  AnswerEvidence,
  ImportDraft,
  UnsupportedReasonValues,
} from './types/import-draft';
import { AnswersOutput } from './types/ai-output';
import {
  allBlocks,
  blockAssets,
  blockText,
  IRBlock,
} from './types/document-ir';
import {
  answerAt,
  matchEvidence,
  parseAnswerValue,
  sourceNumber,
} from './assemble/answer-matcher';
import { parseChoiceBlocks } from './assemble/choice.parser';

type Operation = Record<string, unknown> & { op: string };

function invalid(): never {
  throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
}
const positive = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    return invalid();
  return value;
};
const text = (value: unknown, limit: number) =>
  typeof value === 'string' ? value.slice(0, limit).trim() : '';
const emptyDraft = (): ImportDraft => ({
  title: '',
  type: QuestionType.MULTIPLE_CHOICE,
  additionalText: null,
  explanation: null,
  answers: [],
  photoAssetIds: [],
});

@Injectable()
export class AdminQuestionImportOperationService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly review: AdminQuestionImportReviewService,
    private readonly extraction: ImportExtractionService,
    private readonly similarity: QuestionImportSimilarityService,
  ) {}

  async run(jobId: number, adminId: number, body: Operation) {
    return this.manager.transaction(async (manager) => {
      const job = await this.review.lockReview(manager, jobId);
      const op = body?.op;
      let itemIds: number[] = [];
      let groupId: number | null = null;
      if (op === 'ADD_ITEM') itemIds = [await this.add(manager, job, body)];
      else if (op === 'BULK_SET_UNIT')
        itemIds = await this.bulkUnit(manager, job, body);
      else if (op === 'LINK_ANSWER_REGION')
        itemIds = await this.linkAnswers(manager, job, body);
      else if (op === 'REORDER_GROUP') {
        groupId = positive(body.groupId);
        itemIds = await this.reorder(manager, job, groupId, body);
      } else {
        const item = await this.review.item(
          manager,
          jobId,
          positive(body.itemId),
          positive(body.version),
          true,
        );
        if (op === 'SPLIT_ITEM')
          itemIds = [
            Number(item.id),
            await this.split(manager, job, item, body),
          ];
        else if (op === 'MERGE_ITEMS')
          itemIds = [await this.merge(manager, job, item, body)];
        else if (op === 'SET_GROUP' || op === 'UNSET_GROUP') {
          groupId = await this.assignGroup(manager, job, item, body);
          itemIds = [Number(item.id)];
        } else if (op === 'MOVE_ASSET') {
          groupId = await this.moveAsset(manager, job, item, body);
          itemIds = [Number(item.id)];
        } else if (op === 'SET_SUPPORT') {
          if (body.support !== 'SUPPORTED' && body.support !== 'UNSUPPORTED')
            invalid();
          item.support = body.support;
          const requested = (
            typeof body.reason === 'string' ? body.reason : 'OTHER'
          ) as (typeof UnsupportedReasonValues)[number];
          item.unsupportedReason =
            body.support === 'SUPPORTED'
              ? null
              : UnsupportedReasonValues.includes(requested)
                ? requested
                : 'OTHER';
          await this.save(manager, item);
          itemIds = [Number(item.id)];
        } else invalid();
      }
      await this.similarity.refresh(manager, jobId);
      await this.refreshReconciliation(manager, job);
      await this.review.touch(manager, jobId, itemIds[0]);
      return { itemIds, groupId, adminId };
    });
  }

  private async save(manager: EntityManager, item: QuestionImportItem) {
    item.version++;
    item.edited = true;
    item.titlePreview = item.draft.title.slice(0, 120) || '발문 없음';
    invalidateApproval(item);
    return manager.save(QuestionImportItem, item);
  }

  private async group(manager: EntityManager, jobId: number, id: number) {
    const group = await manager.findOneBy(QuestionImportGroup, { jobId, id });
    if (!group) throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);
    return group;
  }

  private async add(
    manager: EntityManager,
    job: QuestionImportJob,
    body: Operation,
  ) {
    const sectionId = positive(body.sectionId);
    const section = await manager.findOneBy(QuestionImportSection, {
      jobId: job.id,
      id: sectionId,
      kind: 'QUESTIONS',
    });
    if (!section) return invalid();
    const number = sourceNumber(text(body.sourceNumber, 20));
    if (!number) return invalid();
    const items = await manager.find(QuestionImportItem, {
      where: { jobId: job.id, sectionId },
      order: { orderIndex: 'ASC' },
    });
    if (items.some((item) => item.sourceNumber === number)) return invalid();
    const afterId =
      body.afterItemId == null ? null : positive(body.afterItemId);
    const after = afterId
      ? items.find((item) => Number(item.id) === afterId)
      : [...items]
          .reverse()
          .find((item) => Number(item.sourceNumber) < Number(number));
    if (afterId && !after) return invalid();
    const order =
      after?.orderIndex ??
      (items[0]
        ? items[0].orderIndex - 1
        : ((await manager.maximum(QuestionImportItem, 'orderIndex', {
            jobId: job.id,
          })) ?? 0));
    const item = await this.insert(
      manager,
      job.id,
      section.id,
      order,
      number,
      emptyDraft(),
      [],
    );
    const refs = Object.entries(job.stats?.regionSections ?? {})
      .filter(([, id]) => Number(id) === sectionId)
      .map(([id]) => id);
    const sourceRows = await this.answerRows(manager, job.id);
    const pairs = sourceRows.filter(
      (row) =>
        refs.includes(row.regionId) && sourceNumber(row.number) === number,
    );
    if (pairs.length) {
      const blocks = await this.blocks(job.id);
      const evidence = this.evidence(pairs, blocks, item.draft.type, '정답표');
      this.replaceEvidence(item, evidence, true);
      await manager.save(QuestionImportItem, item);
    }
    return Number(item.id);
  }

  private async insert(
    manager: EntityManager,
    jobId: number,
    sectionId: number,
    order: number,
    number: string,
    draft: ImportDraft,
    refs: string[],
  ) {
    await manager.update(
      QuestionImportItem,
      { jobId, orderIndex: MoreThan(order) },
      { orderIndex: () => 'orderIndex + 1' },
    );
    return manager.save(QuestionImportItem, {
      jobId,
      sectionId,
      orderIndex: order + 1,
      sourceNumber: number,
      titlePreview: draft.title.slice(0, 120) || '발문 없음',
      support: 'SUPPORTED',
      draft,
      aiDraft: draft,
      issues: [],
      answerEvidence: [],
      answerStatus: 'NONE',
      sourceRef: { blockIds: refs },
      bodyHash: '',
      fullHash: '',
      duplicates: [],
      edited: true,
    });
  }

  private async blocks(jobId: number) {
    const docs = await Promise.all([
      this.extraction.read(jobId, 'QUESTION'),
      this.extraction.read(jobId, 'ANSWER'),
    ]);
    return new Map(
      docs
        .filter(Boolean)
        .flatMap((doc) =>
          [...allBlocks(doc.ir.blocks)].map(
            (block) => [block.id, block] as const,
          ),
        ),
    );
  }

  private draftFrom(
    refs: string[],
    blocks: Map<string, IRBlock>,
    original: ImportDraft,
  ): ImportDraft {
    const source = refs.map((ref) => blocks.get(ref)).filter(Boolean);
    const choices = parseChoiceBlocks(source).choices;
    const choiceRefs = new Set(choices.map((choice) => choice.ref));
    const [stem, ...other] = source;
    const stemText = stem
      ? blockText(stem).replace(/^\s*\d{1,4}\s*[.)]\s*/u, '')
      : '';
    return {
      ...original,
      title: stemText.trim(),
      explanation: null,
      additionalText:
        other
          .filter((block) => !choiceRefs.has(block.id))
          .map(blockText)
          .filter(Boolean)
          .join('\n\n') || null,
      photoAssetIds: [
        ...new Set(
          source
            .filter((block) => !choiceRefs.has(block.id))
            .flatMap(blockAssets)
            .filter(Boolean),
        ),
      ],
      answers: choices.map((choice, index) => ({
        content: choice.content,
        isCorrect: false,
        orderIndex: index + 1,
        assetId: choice.assetId,
      })),
    };
  }

  private async split(
    manager: EntityManager,
    job: QuestionImportJob,
    item: QuestionImportItem,
    body: Operation,
  ) {
    const boundary = text(body.blockId, 100);
    const number = sourceNumber(text(body.sourceNumber, 20));
    const refs = item.sourceRef.blockIds ?? [];
    const index = refs.indexOf(boundary);
    if (
      !number ||
      index < 1 ||
      (await manager.existsBy(QuestionImportItem, {
        jobId: job.id,
        sectionId: item.sectionId,
        sourceNumber: number,
      }))
    )
      return invalid();
    const blocks = await this.blocks(job.id);
    const left = refs.slice(0, index);
    const right = refs.slice(index);
    item.sourceRef = { blockIds: left };
    item.draft = this.draftFrom(left, blocks, item.draft);
    item.answerStatus = 'NONE';
    await this.save(manager, item);
    const added = await this.insert(
      manager,
      job.id,
      item.sectionId,
      item.orderIndex,
      number,
      this.draftFrom(right, blocks, item.draft),
      right,
    );
    return Number(added.id);
  }

  private async merge(
    manager: EntityManager,
    job: QuestionImportJob,
    item: QuestionImportItem,
    body: Operation,
  ) {
    const right = await this.review.item(
      manager,
      job.id,
      positive(body.otherItemId),
      positive(body.otherVersion),
      true,
    );
    const next = await manager.findOne(QuestionImportItem, {
      where: {
        jobId: job.id,
        sectionId: item.sectionId,
        orderIndex: MoreThan(item.orderIndex),
      },
      order: { orderIndex: 'ASC' },
    });
    if (
      !next ||
      String(next.id) !== String(right.id) ||
      String(item.groupId) !== String(right.groupId)
    )
      return invalid();
    if (item.groupId) {
      const group = await this.group(manager, job.id, Number(item.groupId));
      if (group.createdGroupId) return invalid();
      await this.review.bumpGroup(manager, group);
      item.version++;
    }
    const refs = [
      ...new Set([
        ...(item.sourceRef.blockIds ?? []),
        ...(right.sourceRef.blockIds ?? []),
      ]),
    ];
    item.sourceRef = { blockIds: refs };
    item.draft = this.draftFrom(refs, await this.blocks(job.id), item.draft);
    item.answerStatus = 'NONE';
    await this.save(manager, item);
    await manager.softDelete(QuestionImportItem, right.id);
    return Number(item.id);
  }

  private async assignGroup(
    manager: EntityManager,
    job: QuestionImportJob,
    item: QuestionImportItem,
    body: Operation,
  ) {
    const original = item.groupId
      ? await this.group(manager, job.id, Number(item.groupId))
      : null;
    let target: QuestionImportGroup | null = null;
    if (body.op === 'SET_GROUP') {
      if (body.groupId)
        target = await this.group(manager, job.id, positive(body.groupId));
      else
        target = await manager.save(QuestionImportGroup, {
          jobId: job.id,
          sectionId: item.sectionId,
          stableKey: 'manual-' + randomUUID(),
          title: text(body.title, 255) || null,
          passage: text(body.passage, 16000) || null,
          assetIds: [],
          sourceRef: {},
        });
      if (String(target.sectionId) !== String(item.sectionId)) return invalid();
    }
    if (String(original?.id ?? '') === String(target?.id ?? ''))
      return target ? Number(target.id) : null;
    if (original?.createdGroupId) return invalid();
    item.groupId = target?.id ?? null;
    item.groupOrder = target
      ? ((await manager.maximum(QuestionImportItem, 'groupOrder', {
          jobId: job.id,
          groupId: target.id,
        })) ?? 0) + 1
      : null;
    await this.save(manager, item);
    if (original) await this.review.bumpGroup(manager, original);
    if (target) await this.review.bumpGroup(manager, target);
    return target ? Number(target.id) : null;
  }

  private async reorder(
    manager: EntityManager,
    job: QuestionImportJob,
    groupId: number,
    body: Operation,
  ) {
    const group = await this.group(manager, job.id, groupId);
    if (group.version !== positive(body.version) || group.createdGroupId)
      throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);
    const ids = Array.isArray(body.itemIds) ? body.itemIds.map(positive) : [];
    const members = await manager.findBy(QuestionImportItem, {
      jobId: job.id,
      groupId,
    });
    if (
      ids.length !== members.length ||
      new Set(ids).size !== ids.length ||
      members.some((item) => !ids.includes(Number(item.id)))
    )
      return invalid();
    for (const [i, id] of ids.entries())
      await manager.update(QuestionImportItem, id, { groupOrder: i + 1 });
    await this.review.bumpGroup(manager, group);
    return ids;
  }

  private async moveAsset(
    manager: EntityManager,
    job: QuestionImportJob,
    item: QuestionImportItem,
    body: Operation,
  ) {
    type Target = { kind: 'group' | 'question' | 'choice'; index?: number };
    const id = positive(body.assetId);
    const from = body.from as Target;
    const to = body.to as Target;
    if (!from || !to || (from.kind === to.kind && from.index === to.index))
      return invalid();
    const group = item.groupId
      ? await this.group(manager, job.id, Number(item.groupId))
      : null;
    const groupChanged = from.kind === 'group' || to.kind === 'group';
    if (groupChanged && (!group || group.createdGroupId)) return invalid();

    const change = (target: Target, add: boolean) => {
      if (target.kind === 'group' || target.kind === 'question') {
        const assets =
          target.kind === 'group' ? group.assetIds : item.draft.photoAssetIds;
        if (assets.includes(id) === add) return invalid();
        if (add) assets.push(id);
        else assets.splice(assets.indexOf(id), 1);
      } else if (target.kind === 'choice') {
        const choice = item.draft.answers[positive(target.index) - 1];
        if (!choice || (add ? choice.assetId != null : choice.assetId !== id))
          return invalid();
        choice.assetId = add ? id : null;
      } else invalid();
    };
    change(from, false);
    change(to, true);
    await this.save(manager, item);
    if (groupChanged) await this.review.bumpGroup(manager, group);
    return group ? Number(group.id) : null;
  }

  private async bulkUnit(
    manager: EntityManager,
    job: QuestionImportJob,
    body: Operation,
  ) {
    const fields = await this.review.unitAssignment(
      {
        unitId: body.unitId == null ? null : positive(body.unitId),
        newUnitName: text(body.newUnitName, 255) || null,
      },
      manager,
      true,
    );
    const ids = Array.isArray(body.itemIds) ? body.itemIds.map(positive) : [];
    const sectionId = body.sectionId == null ? null : positive(body.sectionId);
    if ((!ids.length && !sectionId) || ids.length > 500) return invalid();
    const items = await manager.findBy(QuestionImportItem, {
      jobId: job.id,
      ...(ids.length ? { id: In(ids) } : { sectionId }),
    });
    const updated = [];
    for (const item of items) {
      if (item.reviewStatus === 'REGISTERED') continue;
      Object.assign(item, fields);
      await this.save(manager, item);
      updated.push(Number(item.id));
    }
    return updated;
  }

  private async answerRows(manager: EntityManager, jobId: number) {
    const chunks = await manager.findBy(QuestionImportChunk, {
      jobId,
      stage: 'ANSWERS',
      status: 'DONE',
    });
    return chunks.flatMap(
      (chunk) => (chunk.output as unknown as AnswersOutput)?.answers ?? [],
    );
  }

  private evidence(
    rows: AnswersOutput['answers'],
    blocks: Map<string, IRBlock>,
    type: QuestionType,
    label: string,
  ): AnswerEvidence[] {
    return rows.flatMap((row) => {
      const block = blocks.get(row.ref);
      const raw = block && answerAt(block, row.cell, row.number);
      return raw
        ? [
            {
              source: 'SECTION_TABLE',
              label,
              raw,
              normalized: parseAnswerValue(raw, type).normalized,
              ref: {
                blockId: row.ref,
                ...(row.cell ? { cell: row.cell } : {}),
              },
            },
          ]
        : [];
    });
  }

  private replaceEvidence(
    item: QuestionImportItem,
    added: AnswerEvidence[],
    reset: boolean,
  ) {
    const previous = item.answerEvidence ?? [];
    item.answerEvidence = [
      ...previous.filter(
        (entry) => !added.some((candidate) => candidate.label === entry.label),
      ),
      ...added,
    ];
    item.answerStatus = matchEvidence(item.answerEvidence, []);
    if (
      !reset ||
      item.answerStatus === 'MANUAL' ||
      item.answerStatus === 'CONFLICT' ||
      !added.length
    )
      return;
    const value = parseAnswerValue(added[0].raw, item.draft.type);
    if (item.draft.type === 'MULTIPLE_CHOICE')
      item.draft.answers = item.draft.answers.map((answer) => ({
        ...answer,
        isCorrect: value.indexes.includes(answer.orderIndex),
      }));
    if (item.draft.type === 'SHORT_ANSWER')
      item.draft.answers = [value.text, ...value.alternatives].map(
        (content, i) => ({
          content,
          isCorrect: true,
          orderIndex: i + 1,
        }),
      );
  }

  private async linkAnswers(
    manager: EntityManager,
    job: QuestionImportJob,
    body: Operation,
  ) {
    const [source, target] = await Promise.all([
      manager.findOneBy(QuestionImportSection, {
        jobId: job.id,
        id: positive(body.sectionId),
        kind: 'ANSWER_KEY',
      }),
      manager.findOneBy(QuestionImportSection, {
        jobId: job.id,
        id: positive(body.questionSectionId),
        kind: 'QUESTIONS',
      }),
    ]);
    if (!source || !target) return invalid();
    const blocks = await this.blocks(job.id);
    const refs = [...blocks.keys()];
    const start = refs.indexOf(source.sourceRange.startRef);
    const end = refs.indexOf(source.sourceRange.endRef);
    if (start < 0 || end < start) return invalid();
    const allowed = new Set(refs.slice(start, end + 1));
    const answers = (await this.answerRows(manager, job.id)).filter((row) =>
      allowed.has(row.ref),
    );
    const items = await manager.findBy(QuestionImportItem, {
      jobId: job.id,
      sectionId: target.id,
    });
    const updated = [];
    for (const item of items) {
      if (item.reviewStatus === 'REGISTERED') continue;
      const evidence = this.evidence(
        answers.filter(
          (answer) => sourceNumber(answer.number) === item.sourceNumber,
        ),
        blocks,
        item.draft.type,
        source.label,
      );
      if (!evidence.length) continue;
      this.replaceEvidence(item, evidence, true);
      await this.save(manager, item);
      updated.push(Number(item.id));
    }
    await manager.update(QuestionImportSection, source.id, {
      linkedQuestionSectionId: target.id,
    });
    return updated;
  }

  private async refreshReconciliation(
    manager: EntityManager,
    job: QuestionImportJob,
  ) {
    const items = await manager.findBy(QuestionImportItem, { jobId: job.id });
    const rows = (
      Array.isArray(job.stats?.reconciliation) ? job.stats.reconciliation : []
    ) as {
      sectionId: number;
      expected: number;
      both: number;
      found: number;
      unsupported: number;
      bodyOnly: string[];
      answerOnly: string[];
    }[];
    const next = rows.map((row) => {
      const own = items.filter(
        (item) => Number(item.sectionId) === Number(row.sectionId),
      );
      const bodyNumbers = new Set(own.map((item) => item.sourceNumber));
      const evidence = own.filter((item) =>
        item.answerEvidence?.some((answer) => answer.source !== 'MANUAL'),
      );
      return {
        ...row,
        found: bodyNumbers.size,
        unsupported: own.filter((item) => item.support === 'UNSUPPORTED')
          .length,
        both: evidence.filter((item) => item.support === 'SUPPORTED').length,
        bodyOnly: own
          .filter(
            (item) => item.support === 'SUPPORTED' && !evidence.includes(item),
          )
          .map((item) => item.sourceNumber),
        answerOnly: row.answerOnly.filter((number) => !bodyNumbers.has(number)),
      };
    });
    await manager.update(QuestionImportJob, job.id, {
      stats: {
        ...job.stats,
        found: items.length,
        unsupported: items.filter((item) => item.support === 'UNSUPPORTED')
          .length,
        reconciliation: next,
      },
    });
  }
}

import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { digest } from 'src/admin/question/question-excel.codec';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { Answer } from 'src/entities/answer.entity';
import { QuestionGroup } from 'src/entities/question-group.entity';
import { Question } from 'src/entities/question.entity';
import { Unit } from 'src/entities/unit.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import {
  AssignImportUnitDto,
  BulkReviewImportDto,
  ImportReviewBucket,
  importReviewBuckets,
  ReviewImportItemDto,
  UpdateImportGroupDto,
  UpdateImportItemDto,
} from 'src/dtos/admin/question-import/review.admin.dto';
import { AdminQuestionImportService } from './admin.question-import.service';
import { activity } from './question-import.config';
import { ImportExtractionService } from './extract/import-extraction.service';
import { allBlocks, blockAssets } from './types/document-ir';
import { matchEvidence } from './assemble/answer-matcher';
import {
  QuestionImportSimilarityService,
  unitFrom,
} from './similarity/similarity.service';
import {
  approvalHash,
  assertApprovable,
  assertReviewedGroupVersion,
  correctAnswers,
  invalidateApproval,
} from './review/approval';
import { ImportReviewAssetsService } from './review/import-review-assets.service';
import { reviewStem } from './assemble/stem-rewrite';
import { UnsupportedReason } from './types/import-draft';

const reasonLabels: Record<UnsupportedReason, string> = {
  LISTENING_AUDIO: '듣기 음성',
  LISTENING_VIDEO: '듣기 동영상',
  DRAG_DROP: '끌어 놓기',
  COMBO_BOX: '콤보 박스',
  COMPOSITE_ANSWER: '복합 응답',
  DEPENDS_ON_PREVIOUS: '앞 문항의 정답 필요',
  NO_CONTENT: '발문과 자료 없음',
  OTHER: '유형 확인 필요',
};

function draftHash(draft: UpdateImportItemDto['draft']) {
  return digest([
    draft.type,
    draft.title,
    draft.additionalText ?? null,
    draft.explanation ?? null,
    draft.photoAssetIds,
    draft.answers.map((answer) => [
      answer.content,
      answer.isCorrect,
      answer.orderIndex,
      answer.rightContent ?? null,
      answer.assetId ?? null,
    ]),
  ]);
}

function bucketOf(
  item: Pick<QuestionImportItem, 'support' | 'reviewStatus'>,
): ImportReviewBucket {
  if (item.support === 'UNSUPPORTED' || item.reviewStatus === 'EXCLUDED')
    return 'skipped';
  if (item.reviewStatus === 'PENDING') return 'todo';
  if (item.reviewStatus === 'HELD') return 'later';
  return 'done';
}

function cleanForBulk(item: QuestionImportItem) {
  return (
    bucketOf(item) === 'todo' &&
    item.issues.every((issue) => issue.severity === 'info') &&
    item.duplicates.every((match) => match.grade === 'HINT') &&
    ['AGREED', 'SINGLE', 'MANUAL'].includes(item.answerStatus) &&
    Number(item.confidence) >= 0.85
  );
}

@Injectable()
export class AdminQuestionImportReviewService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly jobs: AdminQuestionImportService,
    private readonly extraction: ImportExtractionService,
    private readonly similarity: QuestionImportSimilarityService,
    private readonly images: ImportReviewAssetsService,
  ) {}

  async lockReview(manager: EntityManager, jobId: number) {
    const job = await this.jobs.getJob(jobId, manager, true);
    if (job.status !== 'REVIEW_READY' || job.expiresAt <= new Date())
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    return job;
  }

  async touch(manager: EntityManager, jobId: number, itemId?: number) {
    await manager.update(QuestionImportJob, jobId, {
      ...activity(),
      ...(itemId ? { lastReviewedItemId: itemId } : {}),
    });
  }

  async item(
    manager: EntityManager,
    jobId: number,
    id: number,
    version?: number,
    mutable = false,
  ) {
    const item = await manager.findOneBy(QuestionImportItem, { jobId, id });
    if (!item) throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_NOT_FOUND);
    if (mutable && item.reviewStatus === 'REGISTERED')
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    if (version !== undefined && item.version !== version)
      throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_CONFLICT);
    return item;
  }

  async unitAssignment(
    dto: AssignImportUnitDto,
    manager: EntityManager,
    mandatory = false,
  ) {
    const newUnitName = dto.newUnitName?.trim() || null;
    const unitId = dto.unitId ?? null;
    if ((unitId && newUnitName) || (mandatory && !unitId && !newUnitName))
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    if (
      unitId &&
      (!Number.isSafeInteger(unitId) ||
        unitId < 1 ||
        !(await manager.existsBy(Unit, { id: unitId })))
    )
      throw new CustomHttpException(ErrorCodes.UNIT_NOT_FOUND);
    if (newUnitName && newUnitName.length > 255)
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    return { unitId, newUnitName };
  }

  async list(jobId: number, query: Record<string, string>) {
    const job = await this.jobs.getJob(jobId);
    if (!['REVIEW_READY', 'COMPLETED', 'EXPIRED'].includes(job.status))
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const {
      sectionId,
      support,
      reviewStatus,
      issue,
      dup,
      answerStatus,
      keyword,
      bucket,
    } = query;
    if (
      bucket !== undefined &&
      !importReviewBuckets.some((value) => value === bucket)
    )
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    const page = Math.min(100000, Math.max(1, parseInt(query.page, 10) || 1));
    const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 40));
    const [items, sections] = await Promise.all([
      this.manager.find(QuestionImportItem, {
        where: { jobId },
        order: { orderIndex: 'ASC', id: 'ASC' },
      }),
      this.manager.findBy(QuestionImportSection, { jobId }),
    ]);
    const labels = new Map(
      sections.map((section) => [Number(section.id), section.label]),
    );
    const matchDup = (item: QuestionImportItem) => {
      const grades = item.duplicates.map(({ grade }) => grade);
      if (dup === 'none') return !grades.length;
      if (dup === 'blocked') return grades.includes('SAME_UNIT_EXACT');
      if (dup === 'mismatch') return grades.includes('ANSWER_MISMATCH');
      if (dup === 'exact')
        return (
          grades.includes('SAME_UNIT_EXACT') ||
          grades.includes('OTHER_UNIT_EXACT')
        );
      if (dup === 'near') return grades.includes('NEAR');
      return true;
    };
    const found = items.filter(
      (item) =>
        (!sectionId || Number(item.sectionId) === Number(sectionId)) &&
        (!support || item.support === support) &&
        (!bucket || bucketOf(item) === bucket) &&
        (!reviewStatus || item.reviewStatus === reviewStatus) &&
        (!answerStatus || item.answerStatus === answerStatus) &&
        (!keyword ||
          `${item.sourceNumber} ${item.titlePreview}`
            .toLowerCase()
            .includes(keyword.trim().toLowerCase())) &&
        (!issue ||
          (issue === 'clean'
            ? item.issues.every((row) => row.severity === 'info')
            : item.issues.some((row) => row.severity === issue))) &&
        matchDup(item),
    );
    const counts: Record<string, number> = {
      todo: 0,
      todoClean: 0,
      later: 0,
      waiting: 0,
      registered: 0,
      done: 0,
      skipped: 0,
      supportedTotal: 0,
    };
    for (const item of items) {
      counts[item.reviewStatus] = 1 + (counts[item.reviewStatus] ?? 0);
      const bucket = bucketOf(item);
      counts[bucket]++;
      if (bucket === 'done')
        counts[item.reviewStatus === 'APPROVED' ? 'waiting' : 'registered']++;
      if (cleanForBulk(item)) {
        counts.clean = 1 + (counts.clean ?? 0);
        counts.todoClean++;
      }
      if (item.support === 'UNSUPPORTED')
        counts.unsupported = 1 + (counts.unsupported ?? 0);
      else counts.supportedTotal++;
    }
    return {
      pageNum: page,
      perPage: limit,
      totalCount: found.length,
      counts,
      items: found.slice((page - 1) * limit, page * limit).map((item) => ({
        id: Number(item.id),
        sectionId: Number(item.sectionId),
        sourceNumber: item.sourceNumber,
        title: item.titlePreview,
        sectionLabel: labels.get(Number(item.sectionId)),
        version: item.version,
        support: item.support,
        unsupportedReason: item.unsupportedReason,
        reviewStatus: item.reviewStatus,
        issues: item.issues,
        answerStatus: item.answerStatus,
        duplicates: item.duplicates,
        createdQuestionId: item.createdQuestionId,
      })),
    };
  }

  async detail(
    jobId: number,
    itemId: number,
    record = false,
    bucket?: ImportReviewBucket,
  ) {
    let item: QuestionImportItem;
    if (record) {
      item = await this.manager.transaction(async (manager) => {
        const job = await this.jobs.getJob(jobId, manager, true);
        if (
          !['REVIEW_READY', 'COMPLETED'].includes(job.status) ||
          job.expiresAt <= new Date()
        )
          throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
        const value = await this.item(manager, jobId, itemId);
        if (job.status === 'REVIEW_READY') {
          if (!value.firstOpenedAt) {
            value.firstOpenedAt = new Date();
            await manager.update(QuestionImportItem, value.id, {
              firstOpenedAt: value.firstOpenedAt,
            });
          }
          await this.touch(manager, jobId, itemId);
        }
        return value;
      });
    } else {
      const job = await this.jobs.getJob(jobId);
      if (
        !['REVIEW_READY', 'COMPLETED'].includes(job.status) ||
        job.expiresAt <= new Date()
      )
        throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
      item = await this.item(this.manager, jobId, itemId);
    }
    if (!item.draft)
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const [section, group, questionDoc, answerDoc, around] = await Promise.all([
      this.manager.findOneByOrFail(QuestionImportSection, {
        id: item.sectionId,
        jobId,
      }),
      item.groupId
        ? this.manager.findOneBy(QuestionImportGroup, {
            id: item.groupId,
            jobId,
          })
        : null,
      this.extraction.read(jobId, 'QUESTION'),
      this.extraction.read(jobId, 'ANSWER'),
      this.manager.find(QuestionImportItem, {
        where: { jobId },
        select: ['id', 'sourceNumber', 'groupId', 'support', 'reviewStatus'],
        order: { orderIndex: 'ASC', id: 'ASC' },
      }),
    ]);
    const liveGroup = group?.createdGroupId
      ? await this.manager.findOne(QuestionGroup, {
          where: { id: group.createdGroupId },
          relations: ['photoMaps'],
        })
      : null;
    const blocks = new Map(
      [questionDoc, answerDoc]
        .filter(Boolean)
        .flatMap((doc) =>
          [...allBlocks(doc.ir.blocks)].map(
            (block) => [block.id, block] as const,
          ),
        ),
    );
    const sourceBlocks = (item.sourceRef.blockIds ?? [])
      .map((id) => blocks.get(id))
      .filter(Boolean);
    const evidenceBlocks = (item.answerEvidence ?? []).flatMap((evidence) => {
      if (!evidence.ref || !('blockId' in evidence.ref)) return [];
      const block = blocks.get(evidence.ref.blockId);
      if (!block) return [];
      const cell = evidence.ref.cell;
      return [
        block.kind === 'table' && cell
          ? {
              ...block,
              cells: block.cells.filter(
                (value) => Math.abs(value.r - cell.r) <= 2 || value.r < 2,
              ),
            }
          : block,
      ];
    });
    const pdfSources = (item.sourceRef.pages ?? []).flatMap((entry) => {
      const page = questionDoc?.ir.pages?.find(
        (page) => page.page === entry.page,
      );
      return page
        ? [
            {
              ...entry,
              assetId: page.renderAssetId,
              width: page.width,
              height: page.height,
            },
          ]
        : [];
    });
    const pdfEvidence = (item.answerEvidence ?? []).flatMap((evidence) => {
      if (!evidence.ref || !('page' in evidence.ref)) return [];
      const ref = evidence.ref;
      const doc = evidence.source === 'ANSWER_FILE' ? answerDoc : questionDoc;
      const page = doc?.ir.pages?.find((page) => page.page === ref.page);
      return page
        ? [
            {
              ...ref,
              assetId: page.renderAssetId,
              width: page.width,
              height: page.height,
              label: evidence.label,
            },
          ]
        : [];
    });
    const assetIds = new Set(
      [
        ...item.draft.photoAssetIds,
        ...item.draft.answers.flatMap((answer) =>
          answer.assetId ? [answer.assetId] : [],
        ),
        ...(group?.assetIds ?? []),
        ...pdfSources.map((page) => page.assetId),
        ...pdfEvidence.map((page) => page.assetId),
        ...[...allBlocks(sourceBlocks), ...allBlocks(evidenceBlocks)].flatMap(
          blockAssets,
        ),
      ].filter((id) => id > 0),
    );
    const assets = assetIds.size
      ? await this.manager.findBy(QuestionImportAsset, {
          jobId,
          id: In([...assetIds]),
        })
      : [];
    const media = await Promise.all(
      assets.map(async (asset) => ({
        id: Number(asset.id),
        kind: asset.kind,
        sourceRef: asset.sourceRef,
        width: asset.width,
        height: asset.height,
        ...(await this.jobs.assetUrl(jobId, asset.id)),
      })),
    );
    const neighbors = bucket
      ? around.filter((entry) => bucketOf(entry) === bucket)
      : around;
    const position = neighbors.findIndex(
      (entry) => Number(entry.id) === Number(itemId),
    );
    const unit = unitFrom(item, section);
    const unitRecord = unit.id
      ? await this.manager.findOneBy(Unit, { id: unit.id })
      : null;
    const duplicates = await Promise.all(
      item.duplicates.map(async (duplicate) => {
        if (duplicate.questionId) {
          const q = await this.manager.findOneBy(Question, {
            id: duplicate.questionId,
          });
          const answers = q
            ? await this.manager.find(Answer, {
                where: { questionId: q.id },
                order: { id: 'ASC' },
              })
            : [];
          return {
            ...duplicate,
            existing: q
              ? {
                  title: q.title,
                  answers: answers.map(({ content, isCorrect }) => ({
                    content,
                    isCorrect,
                  })),
                }
              : null,
          };
        }
        const other = duplicate.itemId
          ? await this.manager.findOneBy(QuestionImportItem, {
              id: duplicate.itemId,
              jobId,
            })
          : null;
        return {
          ...duplicate,
          item: other?.draft
            ? { title: other.draft.title, answers: other.draft.answers }
            : null,
        };
      }),
    );
    return {
      ...item,
      id: Number(item.id),
      sectionId: Number(item.sectionId),
      sectionLabel: section.label,
      stemReview: item.issues.some(({ code }) => code === 'TYPE_CONVERTED')
        ? reviewStem(item.draft.title, item.draft.type)
        : null,
      unit: {
        ...unit,
        name: unitRecord?.name ?? unit.newName,
        isNew: Boolean(unit.newName),
      },
      group: group
        ? {
            ...group,
            id: Number(group.id),
            ...(liveGroup
              ? {
                  title: liveGroup.title,
                  passage: liveGroup.passage,
                  liveVersion: liveGroup.version,
                  livePhotos: (liveGroup.photoMaps ?? []).map(
                    ({ id, key, originalName, orderIndex }) => ({
                      id: Number(id),
                      key,
                      originalFileName: originalName,
                      orderIndex,
                    }),
                  ),
                }
              : {}),
            assets: media.filter((asset) => group.assetIds.includes(asset.id)),
            memberNumbers: around
              .filter((entry) => String(entry.groupId) === String(group.id))
              .map((entry) => entry.sourceNumber),
          }
        : null,
      assets: media,
      source:
        questionDoc?.ir.fileType === 'PDF'
          ? { kind: 'PDF', blocks: sourceBlocks, pages: pdfSources }
          : { kind: 'HWPX', blocks: sourceBlocks },
      answerPages: pdfEvidence,
      answerSourceBlocks: evidenceBlocks,
      duplicates,
      prevId: position > 0 ? Number(neighbors[position - 1].id) : null,
      nextId:
        position >= 0 && position + 1 < neighbors.length
          ? Number(neighbors[position + 1].id)
          : null,
      ...(bucket
        ? { position: { index: position + 1, total: neighbors.length } }
        : {}),
    };
  }

  async save(
    jobId: number,
    itemId: number,
    adminId: number,
    dto: UpdateImportItemDto,
  ) {
    await this.manager.transaction(async (manager) => {
      await this.lockReview(manager, jobId);
      const item = await this.item(manager, jobId, itemId, dto.version, true);
      const before = structuredClone(item);
      const draft = dto.draft;
      await this.images.ensureReady(
        jobId,
        [
          ...draft.photoAssetIds,
          ...draft.answers.flatMap((answer) =>
            answer.assetId ? [answer.assetId] : [],
          ),
        ],
        manager,
      );
      const opChanged =
        dto.unitId !== undefined || dto.newUnitName !== undefined;
      if (opChanged)
        Object.assign(item, await this.unitAssignment(dto, manager));
      const manual =
        dto.confirmAnswer ||
        digest([item.draft.type, correctAnswers(item.draft)]) !==
          digest([draft.type, correctAnswers(draft)]);
      if (dto.undoAnswer) {
        const latest = item.answerEvidence?.at(-1);
        if (
          opChanged ||
          dto.confirmAnswer ||
          latest?.source !== 'MANUAL' ||
          latest.confirmedBy !== adminId ||
          latest.undo?.version !== item.version ||
          latest.undo.draftHash !== draftHash(draft)
        )
          throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_CONFLICT);
        item.answerEvidence = item.answerEvidence.slice(0, -1);
        item.answerStatus = latest.undo.status;
        item.edited = latest.undo.edited;
      } else if (manual) {
        const raw = correctAnswers(draft)
          .map(([value, correct]) => value || (correct ? 'O' : 'X'))
          .join(', ');
        item.answerEvidence = [
          ...(item.answerEvidence ?? []),
          {
            source: 'MANUAL',
            label: '관리자 확정',
            raw,
            normalized: raw.normalize('NFKC').toLowerCase(),
            ref: null,
            confirmedBy: adminId,
            confirmedAt: new Date().toISOString(),
            ...(dto.confirmAnswer
              ? {
                  undo: {
                    draftHash: draftHash(item.draft),
                    version: item.version + 1,
                    status: item.answerStatus,
                    edited: item.edited,
                  },
                }
              : {}),
          },
        ];
        item.answerStatus = 'MANUAL';
      }
      item.draft = {
        ...draft,
        explanation: draft.explanation ?? null,
        additionalText: draft.additionalText ?? null,
      };
      item.titlePreview = draft.title.slice(0, 120) || '발문 없음';
      if (!dto.undoAnswer) item.edited = true;
      item.version++;
      invalidateApproval(item);
      await manager.save(QuestionImportItem, item);
      await this.similarity.refresh(manager, jobId, item, before);
      await this.touch(manager, jobId, itemId);
    });
    return this.detail(jobId, itemId);
  }

  async revert(jobId: number, itemId: number, version: number) {
    await this.manager.transaction(async (manager) => {
      await this.lockReview(manager, jobId);
      const item = await this.item(manager, jobId, itemId, version, true);
      const before = structuredClone(item);
      item.draft = structuredClone(item.aiDraft);
      item.titlePreview = item.draft.title.slice(0, 120) || '발문 없음';
      item.answerEvidence = (item.answerEvidence ?? []).filter(
        (entry) => entry.source !== 'MANUAL',
      );
      const originalStatus = matchEvidence(item.answerEvidence, []);
      item.answerStatus =
        originalStatus === 'SINGLE' &&
        item.issues.some((issue) => issue.code === 'ANSWER_PARTIAL_MISSING')
          ? 'PARTIAL_MISSING'
          : originalStatus;
      item.edited = false;
      item.version++;
      invalidateApproval(item);
      await manager.save(QuestionImportItem, item);
      await this.similarity.refresh(manager, jobId, item, before);
      await this.touch(manager, jobId, itemId);
    });
    return this.detail(jobId, itemId);
  }

  private async applyDecision(
    manager: EntityManager,
    item: QuestionImportItem,
    adminId: number,
    dto: ReviewImportItemDto,
  ) {
    if (dto.duplicateDecision !== undefined)
      item.duplicateDecision = dto.duplicateDecision;
    item.approvedSnapshotHash = null;
    if (dto.action === 'APPROVE' && item.duplicateDecision !== 'SKIP') {
      const section = await manager.findOneByOrFail(QuestionImportSection, {
        id: item.sectionId,
        jobId: item.jobId,
      });
      assertApprovable(item, section);
      const group = item.groupId
        ? await manager.findOneBy(QuestionImportGroup, {
            id: item.groupId,
            jobId: item.jobId,
          })
        : null;
      if (item.groupId && !group)
        throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_NOT_APPROVABLE);
      if (group) await this.validateGroupUnit(manager, item, section, group);
      const live = group?.createdGroupId
        ? await manager.findOneBy(QuestionGroup, { id: group.createdGroupId })
        : null;
      assertReviewedGroupVersion(
        group?.createdGroupId,
        live?.version,
        dto.liveGroupVersion,
      );
      item.approvedSnapshotHash = approvalHash(
        item,
        section,
        group,
        live?.version,
      );
      item.reviewStatus = 'APPROVED';
    } else {
      item.reviewStatus =
        dto.action === 'RESET'
          ? 'PENDING'
          : dto.action === 'HOLD'
            ? 'HELD'
            : 'EXCLUDED';
      if (dto.action === 'RESET') item.duplicateDecision = 'NONE';
    }
    item.version++;
    item.decidedAt = new Date();
    item.decidedBy = adminId;
    await manager.save(QuestionImportItem, item);
  }

  private async validateGroupUnit(
    manager: EntityManager,
    item: QuestionImportItem,
    section: QuestionImportSection,
    group: QuestionImportGroup,
  ) {
    const sections = await manager.findBy(QuestionImportSection, {
      jobId: item.jobId,
    });
    const unit = unitFrom(item, section);
    const members = await manager.findBy(QuestionImportItem, {
      groupId: group.id,
      jobId: item.jobId,
    });
    for (const member of members.filter(
      (candidate) =>
        candidate.reviewStatus !== 'EXCLUDED' &&
        candidate.support === 'SUPPORTED',
    )) {
      const memberUnit = unitFrom(
        member,
        sections.find((entry) => String(entry.id) === String(member.sectionId)),
      );
      if (memberUnit.id !== unit.id || memberUnit.newName !== unit.newName)
        throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_NOT_APPROVABLE);
    }
  }

  async review(
    jobId: number,
    itemId: number,
    adminId: number,
    dto: ReviewImportItemDto,
  ) {
    await this.manager.transaction(async (manager) => {
      await this.lockReview(manager, jobId);
      const item = await this.item(manager, jobId, itemId, dto.version, true);
      const before = structuredClone(item);
      await this.applyDecision(manager, item, adminId, dto);
      if (
        (before.reviewStatus === 'EXCLUDED') !==
        (item.reviewStatus === 'EXCLUDED')
      )
        await this.similarity.refresh(manager, jobId, item, before);
      await this.touch(manager, jobId, itemId);
    });
    return this.detail(jobId, itemId);
  }

  async bulk(jobId: number, adminId: number, dto: BulkReviewImportDto) {
    return this.manager.transaction(async (manager) => {
      await this.lockReview(manager, jobId);
      if (!dto.itemIds?.length && dto.filter !== 'CLEAN')
        throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
      const items = await manager.findBy(QuestionImportItem, {
        jobId,
        ...(dto.itemIds?.length
          ? { id: In([...new Set(dto.itemIds)]) }
          : { reviewStatus: 'PENDING' }),
      });
      let updated = 0;
      let recheckDuplicates = false;
      const skipped = [];
      for (const item of items) {
        if (
          item.reviewStatus === 'REGISTERED' ||
          (dto.filter === 'CLEAN' && !cleanForBulk(item))
        ) {
          skipped.push({
            itemId: Number(item.id),
            reason: '검토가 필요합니다.',
          });
          continue;
        }
        try {
          const wasExcluded = item.reviewStatus === 'EXCLUDED';
          await this.applyDecision(manager, item, adminId, {
            version: item.version,
            action: dto.action,
          });
          recheckDuplicates ||=
            wasExcluded !== (item.reviewStatus === 'EXCLUDED');
          updated++;
        } catch (error) {
          if (!(error instanceof CustomHttpException)) throw error;
          skipped.push({ itemId: Number(item.id), reason: error.message });
        }
      }
      if (recheckDuplicates) await this.similarity.refresh(manager, jobId);
      await this.touch(manager, jobId);
      return { updated, skipped };
    });
  }

  async assign(jobId: number, sectionId: number, dto: AssignImportUnitDto) {
    return this.manager.transaction(async (manager) => {
      await this.lockReview(manager, jobId);
      const section = await manager.findOneBy(QuestionImportSection, {
        id: sectionId,
        jobId,
        kind: 'QUESTIONS',
      });
      if (!section)
        throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_NOT_FOUND);
      const fields = await this.unitAssignment(dto, manager, true);
      const changed =
        String(fields.unitId) !== String(section.unitId) ||
        fields.newUnitName !== section.newUnitName;
      if (!changed) return { ...section, affected: 0 };
      Object.assign(section, fields);
      await manager.save(QuestionImportSection, section);
      const items = (
        await manager.findBy(QuestionImportItem, { jobId, sectionId })
      ).filter(
        (item) =>
          item.reviewStatus !== 'REGISTERED' &&
          !item.unitId &&
          !item.newUnitName,
      );
      for (const item of items) {
        item.version++;
        invalidateApproval(item);
        await manager.save(QuestionImportItem, item);
      }
      await this.similarity.refresh(manager, jobId);
      await this.touch(manager, jobId);
      return { ...section, affected: items.length };
    });
  }

  async editGroup(jobId: number, groupId: number, dto: UpdateImportGroupDto) {
    return this.manager.transaction(async (manager) => {
      await this.lockReview(manager, jobId);
      const group = await manager.findOneBy(QuestionImportGroup, {
        jobId,
        id: groupId,
      });
      if (!group || group.version !== dto.version || group.createdGroupId)
        throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);
      if (dto.assetIds)
        await this.images.ensureReady(jobId, dto.assetIds, manager);
      if (dto.title !== undefined) group.title = dto.title;
      if (dto.passage !== undefined) group.passage = dto.passage;
      if (dto.assetIds !== undefined) group.assetIds = dto.assetIds;
      await this.bumpGroup(manager, group);
      await this.similarity.refresh(manager, jobId);
      await this.touch(manager, jobId);
      return group;
    });
  }

  async bumpGroup(manager: EntityManager, group: QuestionImportGroup) {
    group.version++;
    await manager.save(QuestionImportGroup, group);
    const members = await manager.findBy(QuestionImportItem, {
      jobId: group.jobId,
      groupId: group.id,
    });
    for (const member of members.filter(
      (item) => item.reviewStatus !== 'REGISTERED',
    )) {
      member.version++;
      invalidateApproval(member);
      await manager.save(QuestionImportItem, member);
    }
  }

  async unsupported(jobId: number) {
    await this.jobs.getJob(jobId);
    const items = await this.manager.find(QuestionImportItem, {
      where: { jobId, support: 'UNSUPPORTED' },
      order: { orderIndex: 'ASC' },
    });
    const sections = await this.manager.findBy(QuestionImportSection, {
      jobId,
    });
    const labels = new Map(
      sections.map((section) => [Number(section.id), section.label]),
    );
    return items.map((item) => ({
      id: Number(item.id),
      sectionLabel: labels.get(Number(item.sectionId)) ?? '',
      sourceNumber: item.sourceNumber,
      title: item.titlePreview,
      reason: item.unsupportedReason,
      reasonLabel: reasonLabels[item.unsupportedReason] ?? '유형 확인 필요',
    }));
  }
}

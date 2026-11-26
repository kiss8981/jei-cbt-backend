import {
  PdfAnalysisService,
  pdfWindows,
  validFigure,
} from '../ai/pdf-analysis.service';
import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { Unit } from 'src/entities/unit.entity';
import { ImportStageContext } from './import-stage-context';
import { AiPassService } from '../ai/ai-pass.service';
import { conversionChunkStart, conversionInput } from '../ai/convert-pass';
import { CodexError } from 'src/external/codex/codex.cli.adapter';
import {
  answerChunks,
  blockSlice,
  outlineChunks,
  segmentChunks,
} from '../ai/chunker';
import {
  ImportExtractionService,
  ImportDocument,
} from '../extract/import-extraction.service';
import { refsInBlocks, serializeBlocks } from '../extract/ir.serializer';
import {
  AnswersOutput,
  ConvertOutput,
  OutlineOutput,
  OutlineRegion,
  SegmentOutput,
} from '../types/ai-output';
import {
  DocumentIR,
  DocumentRole,
  IRBlock,
  blockText,
} from '../types/document-ir';
import { AnswerEvidence, SectionKind } from '../types/import-draft';
import {
  assembleSection,
  canonicalSegment,
  documentBlocks,
  LocatedAnswer,
  textFor,
  verifiedSourceAnswers,
} from '../assemble/assembler';
import {
  convertInteraction,
  type ConversionResult,
} from '../assemble/interaction-converter';
import { answerAt, cellText, sourceNumber } from '../assemble/answer-matcher';
import { reconcileImport } from '../assemble/reconciliation';
import { validateImportDraft } from '../assemble/draft.validator';
import {
  QuestionImportSimilarityService,
  suggestUnit,
} from '../similarity/similarity.service';
import { normalizeText } from '../similarity/normalize';
import { questionHashes } from '../similarity/hashes';
import { QuestionImportAiStatusService } from '../question-import-ai-status.service';

interface Region {
  outline: OutlineRegion;
  role: DocumentRole;
  document: DocumentIR;
  blocks: IRBlock[];
}
type QuestionRegion = Region & { segment: SegmentOutput };
const segmentConcurrency = 2;

export function hwpxQuestionRounds(blocks: IRBlock[]) {
  const rounds = new Map<number, string>();
  let previousSummary = 0;
  for (const block of blocks) {
    if (
      block.kind !== 'para' ||
      block.footnote ||
      block.section <= previousSummary
    )
      continue;
    const heading = block.text
      .trim()
      .match(
        /^(?:\d+\.\s*)?(?:제\s*)?(\d+)\s*회(?:차)?\s*전체\s*문항\s*답안$/u,
      );
    if (!heading) continue;
    for (let section = previousSummary + 1; section < block.section; section++)
      rounds.set(section, `${heading[1]}회차`);
    previousSummary = block.section;
  }
  return rounds;
}

@Injectable()
export class QuestionImportAnalysisService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly extraction: ImportExtractionService,
    private readonly ai: AiPassService,
    private readonly status: QuestionImportAiStatusService,
    private readonly similarity: QuestionImportSimilarityService,
    private readonly pdf: PdfAnalysisService,
  ) {}

  async run(job: QuestionImportJob, context: ImportStageContext) {
    const documents = (
      await Promise.all([
        this.extraction.prepare(job, 'QUESTION', context.signal),
        this.extraction.prepare(job, 'ANSWER', context.signal),
      ])
    ).filter(Boolean);
    const info = await this.status.status();
    await context.update({ cliVersion: info.cliVersion, aiModel: info.model });

    const regions = await this.outline(job, context, documents);
    const final = [];
    for (const document of documents) {
      const selected = regions.filter(
        (region) =>
          region.role === document.ir.role &&
          ['questions', 'answer_key', 'explanations'].includes(
            region.outline.kind,
          ),
      );
      const ir = await this.extraction.materialize(
        job,
        document,
        selected.flatMap((region) => region.blocks),
        context.signal,
      );
      final.push(ir);
      for (const region of regions.filter((region) => region.role === ir.role))
        region.blocks = blockSlice(
          ir.blocks,
          region.outline.startRef,
          region.outline.endRef,
        );
    }
    const questionRegions = regions.filter(
      (region) => region.outline.kind === 'questions',
    );
    const segmented = await this.segment(job, context, questionRegions);
    const answerRegions = regions.filter((region) =>
      ['answer_key', 'item_metadata', 'explanations'].includes(
        region.outline.kind,
      ),
    );
    const results = await this.answers(
      job,
      context,
      answerRegions,
      questionRegions,
    );
    const lookup = documentBlocks(final);
    const raw = results.flatMap(({ region, data }): LocatedAnswer[] =>
      data.answers.map((answer) => ({
        answer,
        label: region.outline.label,
        source: this.answerSource(region),
        document: region.document,
      })),
    );
    const conversions = await this.convert(
      job,
      context,
      segmented,
      raw,
      lookup,
    );
    await context.progress(
      'MATCHING',
      'MATCH',
      0,
      1,
      '초안과 대조표를 만드는 중입니다.',
    );
    const candidates = [];
    for (const region of segmented) {
      if (region.document.fileType === 'PDF')
        await this.pdf.addFigures(
          job.id,
          region.document,
          region.segment,
          lookup,
          context.signal,
        );
      const expected = answerRegions
        .filter((answer) => this.expectedAnswerSource(answer, region, results))
        .map((answer) => answer.outline.label);
      const assembled = assembleSection(
        region.outline,
        region.segment,
        raw,
        lookup,
        [...new Set(expected)],
        region.document.ocrMode === true,
        conversions.get(region.outline.id),
      );
      if (region.document.fileType === 'PDF') {
        for (const item of assembled.items) {
          const original = region.segment.questions.find(
            (question) => question.number === item.sourceNumber,
          );
          const figures = [...original.materials, ...original.choices].flatMap(
            (entry) => (entry.figure ? [entry.figure] : []),
          );
          item.sourceRef.pages = this.pdf.regionsFor(
            region.document,
            item.sourceRef.blockIds ?? [],
            figures,
          );
        }
      }
      candidates.push({ region, assembled });
    }
    const assets = await this.manager.findBy(QuestionImportAsset, {
      jobId: job.id,
    });
    const available = new Set(assets.map((asset) => Number(asset.id)));
    const units = await this.manager.find(Unit, { select: ['id', 'name'] });
    const stats = await this.manager.transaction(async (manager) => {
      context.signal.throwIfAborted();
      await manager.findOneOrFail(QuestionImportJob, {
        where: { id: job.id, lockedBy: context.lease, status: 'MATCHING' },
        lock: { mode: 'pessimistic_write' },
      });
      await manager.delete(QuestionImportItem, { jobId: job.id });
      await manager.delete(QuestionImportGroup, { jobId: job.id });
      await manager.delete(QuestionImportSection, { jobId: job.id });
      const byRegion = new Map<string, QuestionImportSection>();
      for (const [orderIndex, region] of regions.entries()) {
        const { outline } = region;
        const candidate = candidates.find(
          (candidate) => candidate.region.outline.id === outline.id,
        );
        const suggested =
          outline.kind === 'questions'
            ? suggestUnit(outline.subject ?? outline.label, units)
            : undefined;
        const unit = units.find(
          (unit) => Number(unit.id) === Number(job.defaultUnitId),
        );
        const section = await manager.save(QuestionImportSection, {
          jobId: job.id,
          orderIndex: orderIndex + 1,
          kind: outline.kind.toUpperCase() as SectionKind,
          label: outline.label.slice(0, 255),
          round: outline.round?.slice(0, 100) ?? null,
          subject: outline.subject?.slice(0, 100) ?? null,
          sourceRange: { startRef: outline.startRef, endRef: outline.endRef },
          suggestedUnitName:
            outline.kind === 'questions'
              ? (outline.subject ?? outline.label).slice(0, 255)
              : null,
          suggestedUnitId: suggested?.id ?? null,
          unitId: outline.kind === 'questions' ? (unit?.id ?? null) : null,
          itemCount: candidate?.assembled.items.length ?? null,
          expectedCount:
            candidate?.assembled.answerNumbers.length ??
            outline.expectedQuestionCount,
        });
        byRegion.set(outline.id, section);
      }
      const metadata = results.flatMap((entry) => entry.data.metadata);
      const explanations = results.flatMap((entry) => entry.data.explanations);
      const reconciliation = [];
      let found = 0;
      let unsupported = 0;
      let conflicts = 0;
      let orderIndex = 0;
      for (const { region, assembled } of candidates) {
        context.signal.throwIfAborted();
        const section = byRegion.get(region.outline.id);
        const groups = new Map<string, QuestionImportGroup>();
        for (const group of assembled.groups) {
          if (
            !assembled.items.some((item) => item.groupKey === group.stableKey)
          )
            continue;
          const unique = await manager.findOneBy(QuestionImportGroup, {
            jobId: job.id,
            stableKey: group.stableKey,
          });
          const saved =
            unique ??
            (await manager.save(QuestionImportGroup, {
              jobId: job.id,
              sectionId: section.id,
              ...group,
            }));
          groups.set(group.stableKey, saved);
        }
        const items = [];
        for (const entry of assembled.items) {
          const group = groups.get(entry.groupKey);
          const metadataEntry = metadata.find(
            (item) =>
              item.regionId === region.outline.id &&
              sourceNumber(item.number) === entry.sourceNumber,
          );
          if (!entry.draft.explanation) {
            const explanation = explanations.find(
              (item) =>
                item.regionId === region.outline.id &&
                sourceNumber(item.number) === entry.sourceNumber,
            );
            const source = lookup.get(explanation?.ref);
            if (source)
              entry.draft.explanation =
                source.kind === 'table'
                  ? explanation.cell
                    ? cellText(source, explanation.cell)
                    : null
                  : blockText(source).trim() || null;
          }
          const issues = [
            ...entry.issues,
            ...validateImportDraft(entry.draft, {
              answerStatus: entry.answerStatus,
              unitResolved: section.unitId != null,
              hasAsset: (id) => available.has(id),
              groupAssets: group?.assetIds,
            }),
          ];
          const hashes = questionHashes({
            ...entry.draft,
            passage: group?.passage,
          });
          items.push({
            jobId: job.id,
            sectionId: section.id,
            groupId: group?.id ?? null,
            groupOrder: group ? entry.groupOrder : null,
            orderIndex: ++orderIndex,
            sourceNumber: entry.sourceNumber.slice(0, 20),
            titlePreview: entry.draft.title.slice(0, 120) || '발문 없음',
            support: entry.support,
            unsupportedReason: entry.unsupportedReason,
            draft: entry.draft,
            aiDraft: entry.draft,
            answerEvidence: entry.answerEvidence,
            answerStatus: entry.answerStatus,
            confidence: entry.confidence,
            issues: issues.filter(
              (issue, index) =>
                issues.findIndex((other) => other.code === issue.code) ===
                index,
            ),
            sourceRef: entry.sourceRef,
            ...hashes,
            duplicates: [],
            metadata: metadataEntry
              ? {
                  subArea: metadataEntry.subArea,
                  standard: metadataEntry.standard,
                }
              : null,
          });
          found++;
          if (entry.support === 'UNSUPPORTED') unsupported++;
          if (entry.answerStatus === 'CONFLICT') conflicts++;
        }
        if (items.length) await manager.insert(QuestionImportItem, items);
        reconciliation.push({
          sectionId: Number(section.id),
          ...reconcileImport(
            section.label,
            assembled.items,
            assembled.answerNumbers,
          ),
        });
      }
      await this.similarity.refresh(manager, job.id);
      return {
        found,
        unsupported,
        conflicts,
        registered: 0,
        expected: reconciliation.reduce((sum, line) => sum + line.expected, 0),
        reconciliation,
        regionSections: Object.fromEntries(
          [...byRegion].map(([id, section]) => [id, Number(section.id)]),
        ),
      };
    });
    await context.update({ stats });
  }

  private async outline(
    job: QuestionImportJob,
    context: ImportStageContext,
    documents: ImportDocument[],
  ) {
    const chunks = documents.flatMap(({ ir }) =>
      (ir.fileType === 'PDF'
        ? pdfWindows(ir.blocks, 6)
        : outlineChunks(ir.blocks)
      ).map((blocks) => ({ role: ir.role, blocks, document: ir })),
    );
    const roundHints = new Map(
      documents
        .filter(({ ir }) => ir.fileType === 'HWPX')
        .map(({ ir }) => [ir, hwpxQuestionRounds(ir.blocks)]),
    );
    const regions: Region[] = [];
    for (const [index, chunk] of chunks.entries()) {
      await context.progress(
        'ANALYZING',
        'OUTLINE',
        index,
        chunks.length,
        '문서 구간을 분류하는 중입니다.',
      );
      const source = serializeBlocks(chunk.blocks, true);
      const positions = new Map(
        chunk.blocks.map((block, pos) => [block.id, pos]),
      );
      const result = await this.ai.run<OutlineOutput>(
        job,
        context,
        'OUTLINE',
        index,
        {
          role: chunk.role,
          source,
          mode:
            chunk.document.fileType === 'PDF'
              ? chunk.document.ocrMode
                ? 'scanned PDF'
                : 'text PDF'
              : 'HWPX',
          imagePages: [...new Set(chunk.blocks.map((block) => block.section))],
        },
        (value) => {
          const result = value as OutlineOutput;
          if (!Array.isArray(result?.regions)) return false;
          let last = -1;
          return result.regions.every((region) => {
            const start = positions.get(region.startRef);
            const end = positions.get(region.endRef);
            if (
              start == null ||
              end == null ||
              start <= last ||
              end < start ||
              (chunk.role === 'ANSWER' && region.kind === 'questions')
            )
              return false;
            last = end;
            return [
              ...region.questionStarts.map((q) => q.ref),
              ...region.groupHeaderRefs,
            ].every(
              (ref) => positions.get(ref) >= start && positions.get(ref) <= end,
            );
          });
        },
        chunk.document.ocrMode
          ? await this.pdf.attachments(
              job.id,
              chunk.document,
              chunk.blocks,
              context.signal,
            )
          : undefined,
      );
      for (const region of result.regions) {
        const blocks = blockSlice(chunk.blocks, region.startRef, region.endRef);
        const sections = new Set(blocks.map(({ section }) => section));
        const round =
          region.round?.trim() ||
          (region.kind === 'questions' && sections.size === 1
            ? roundHints.get(chunk.document)?.get(blocks[0].section)
            : null) ||
          null;
        const area = region.subject?.trim() || region.label;
        const label =
          region.kind === 'questions' && round
            ? area.startsWith(round)
              ? area
              : `${round} ${area}`
            : region.label;
        regions.push({
          role: chunk.role,
          document: chunk.document,
          outline: { ...region, id: `r${regions.length + 1}`, label, round },
          blocks,
        });
      }
    }
    return regions;
  }

  private async segment(
    job: QuestionImportJob,
    context: ImportStageContext,
    regions: Region[],
  ): Promise<QuestionRegion[]> {
    const tasks = regions.flatMap((region) =>
      (region.document.fileType === 'PDF'
        ? pdfWindows(region.blocks, 5, 1)
        : segmentChunks(region.blocks, region.outline)
      ).map((blocks) => ({
        region,
        blocks,
      })),
    );
    const stop = new AbortController();
    const signal = AbortSignal.any([context.signal, stop.signal]);
    // Persist progress and cumulative usage in the order each snapshot was taken.
    let pendingUpdate = Promise.resolve();
    const queueUpdate = (update: () => Promise<void>) => {
      pendingUpdate = pendingUpdate.then(update);
      return pendingUpdate;
    };
    const segmentContext: ImportStageContext = {
      ...context,
      signal,
      update: (fields) => queueUpdate(() => context.update(fields)),
    };
    const reportProgress = (done: number) =>
      queueUpdate(() =>
        context.progress(
          'ANALYZING',
          'SEGMENT',
          done,
          tasks.length,
          '문항 구간을 분석하는 중입니다.',
        ),
      );
    if (tasks.length) await reportProgress(0);

    const results: SegmentOutput[] = [];
    let next = 0;
    let completed = 0;
    const worker = async () => {
      try {
        while (next < tasks.length) {
          signal.throwIfAborted();
          const index = next++;
          const { region, blocks } = tasks[index];
          results[index] = await this.analyzeSegment(
            job,
            segmentContext,
            region,
            blocks,
            index,
          );
          await reportProgress(++completed);
        }
      } catch (error) {
        stop.abort(error);
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(segmentConcurrency, tasks.length) },
        worker,
      ),
    );
    signal.throwIfAborted();

    const outputs = new Map<string, SegmentOutput[]>();
    for (const [index, { region }] of tasks.entries()) {
      const id = region.outline.id;
      const group = outputs.get(id) ?? [];
      group.push(results[index]);
      outputs.set(id, group);
    }
    return regions.map((region) => ({
      ...region,
      segment: canonicalSegment(
        outputs.get(region.outline.id) ?? [],
        documentBlocks([{ blocks: region.blocks } as DocumentIR]),
      ),
    }));
  }

  private async analyzeSegment(
    job: QuestionImportJob,
    context: ImportStageContext,
    region: Region,
    blocks: IRBlock[],
    index: number,
  ) {
    const refs = refsInBlocks(blocks);
    const pageNumbers = new Set(blocks.map((block) => block.section));
    return this.ai.run<SegmentOutput>(
      job,
      context,
      'SEGMENT',
      index,
      {
        region: region.outline,
        source: serializeBlocks(blocks),
        mode: region.document.ocrMode ? 'scanned' : 'text',
        imagePages: [...pageNumbers],
      },
      (raw) => {
        const value = raw as SegmentOutput;
        if (!Array.isArray(value?.questions) || !Array.isArray(value.groups))
          return false;
        const valid = (entry: {
          refs: string[];
          figure?: import('../types/ai-output').Figure;
        }) =>
          Array.isArray(entry?.refs) &&
          entry.refs.every((ref) => refs.has(ref)) &&
          validFigure(entry.figure, pageNumbers);
        return (
          value.questions.every(
            (item) =>
              item.number.trim() &&
              item.task &&
              [...item.task.optionRefs, ...item.task.listRefs].every((ref) =>
                refs.has(ref),
              ) &&
              valid(item.stem) &&
              [
                ...item.choices,
                ...item.materials,
                ...(item.inlineAnswer ? [item.inlineAnswer] : []),
                ...(item.inlineExplanation ? [item.inlineExplanation] : []),
              ].every(valid),
          ) &&
          value.groups.every((item) =>
            [item.passage, ...item.materials].every(valid),
          )
        );
      },
      region.document.fileType === 'PDF'
        ? await this.pdf.attachments(
            job.id,
            region.document,
            blocks,
            context.signal,
          )
        : undefined,
    );
  }

  private async answers(
    job: QuestionImportJob,
    context: ImportStageContext,
    regions: Region[],
    questions: Region[],
  ) {
    const tasks = regions.flatMap((region) =>
      (region.document.fileType === 'PDF'
        ? pdfWindows(region.blocks, 5)
        : answerChunks(region.blocks)
      ).map((blocks) => ({ region, blocks })),
    );
    const values = [];
    const questionRegions = questions.map(({ outline }) => ({
      id: outline.id,
      label: outline.label,
      round: outline.round,
      subject: outline.subject,
    }));
    const ids = new Set(questionRegions.map((region) => region.id));
    for (const [index, task] of tasks.entries()) {
      const { region, blocks } = task;
      if (!questions.length) break;
      await context.progress(
        'ANALYZING',
        'ANSWERS',
        index,
        tasks.length,
        `정답표 분석 중 (${region.outline.label})`,
      );
      const lookup = documentBlocks([{ blocks } as ImportDocument['ir']]);
      const data = await this.ai.run<AnswersOutput>(
        job,
        context,
        'ANSWERS',
        index,
        {
          region: region.outline,
          questionRegions,
          source: serializeBlocks(blocks),
          mode: region.document.ocrMode ? 'scanned' : 'text',
          imagePages: [...new Set(blocks.map((block) => block.section))],
        },
        (raw) => {
          const value = raw as AnswersOutput;
          if (
            !Array.isArray(value?.answers) ||
            !Array.isArray(value?.metadata) ||
            !Array.isArray(value?.explanations)
          )
            return false;
          return (
            value.answers.every(
              (row) =>
                ids.has(row.regionId) &&
                lookup.has(row.ref) &&
                validFigure(
                  row.figure,
                  new Set(blocks.map((block) => block.section)),
                ),
            ) &&
            value.metadata.every((row) => ids.has(row.regionId)) &&
            value.explanations.every(
              (row) => ids.has(row.regionId) && lookup.has(row.ref),
            )
          );
        },
        region.document.ocrMode
          ? await this.pdf.attachments(
              job.id,
              region.document,
              blocks,
              context.signal,
            )
          : undefined,
      );
      const verified = data.answers.filter((answer) => {
        const block = lookup.get(answer.ref);
        return (
          block &&
          (region.document.fileType === 'PDF' ||
            answerAt(block, answer.cell, answer.number))
        );
      });
      values.push({ region, data: { ...data, answers: verified } });
    }
    return values;
  }

  private async convert(
    job: QuestionImportJob,
    context: ImportStageContext,
    regions: QuestionRegion[],
    located: LocatedAnswer[],
    lookup: Map<string, IRBlock>,
  ) {
    const tasks = regions.flatMap((region) => {
      const source = verifiedSourceAnswers(region.outline, located, lookup);
      return region.segment.questions.flatMap((question) => {
        const stem = textFor(
          question.stem,
          lookup,
          Boolean(region.document.ocrMode),
        );
        if (
          !question.task ||
          question.task.kind === 'none' ||
          !['drag_drop', 'combo_box'].includes(question.interaction) ||
          question.media !== 'none' ||
          question.dependsOnPrevious ||
          /\[[^\]]*(?:동영상|듣기[^\]]*음성)/u.test(stem)
        )
          return [];
        const answers = source.get(sourceNumber(question.number)) ?? [];
        const distinct = new Set(
          answers.map(({ raw }) =>
            raw.normalize('NFKC').toLowerCase().replace(/\s+/gu, ''),
          ),
        );
        return [
          { region, question, raw: distinct.size === 1 ? answers[0].raw : '' },
        ];
      });
    });
    const result = new Map<string, Map<string, ConversionResult>>();
    for (const [index, { region, question, raw }] of tasks.entries()) {
      await context.progress(
        'ANALYZING',
        'CONVERT',
        index,
        tasks.length,
        '문항 유형을 맞추는 중입니다.',
      );
      const prepared = conversionInput(
        region.outline,
        question,
        region.document,
        lookup,
        raw,
      );
      const attachments =
        raw &&
        (await this.extraction.conversionAttachments(
          job.id,
          prepared.images,
          context.signal,
        ));
      let output: ConvertOutput | null = null;
      if (attachments) {
        try {
          output = await this.ai.run<ConvertOutput>(
            job,
            context,
            'CONVERT',
            conversionChunkStart + index,
            prepared.input,
            (value) => {
              const parsed = value as ConvertOutput;
              return (
                Array.isArray(parsed?.options) &&
                parsed.options.every(
                  ({ image }) =>
                    Number.isInteger(image) &&
                    image >= 1 &&
                    image <= prepared.images.length,
                )
              );
            },
            attachments,
          );
        } catch (error) {
          if (!(error instanceof CodexError) || error.kind !== 'INVALID_OUTPUT')
            throw error;
        }
      }
      const converted = convertInteraction(
        question.task,
        output,
        raw,
        prepared.images,
      );
      const items =
        result.get(region.outline.id) ?? new Map<string, ConversionResult>();
      items.set(sourceNumber(question.number), converted);
      result.set(region.outline.id, items);
    }
    return result;
  }

  private answerSource(region: Region): AnswerEvidence['source'] {
    if (region.role === 'ANSWER') return 'ANSWER_FILE';
    if (/통합|전체\s*회차/u.test(region.outline.label)) return 'COMBINED_TABLE';
    if (region.outline.round && !region.outline.subject) return 'ROUND_TABLE';
    return 'SECTION_TABLE';
  }

  private expectedAnswerSource(
    answer: Region,
    question: Region,
    results: { region: Region; data: AnswersOutput }[],
  ) {
    if (answer.outline.kind !== 'answer_key') return false;
    if (
      results.some(
        (result) =>
          result.region === answer &&
          result.data.answers.some(
            (row) => row.regionId === question.outline.id,
          ),
      )
    )
      return true;
    const { round, subject } = answer.outline;
    return (
      this.answerSource(answer) === 'COMBINED_TABLE' ||
      (Boolean(round || subject) &&
        (!round ||
          normalizeText(round) === normalizeText(question.outline.round)) &&
        (!subject ||
          normalizeText(subject) === normalizeText(question.outline.subject)))
    );
  }
}

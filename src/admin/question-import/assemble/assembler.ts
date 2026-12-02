import { pdfReference } from '../ai/pdf-analysis.service';
import { QuestionType } from 'src/common/constants/question-type.enum';
import {
  AiAnswer,
  LocatedText,
  Material,
  OutlineRegion,
  SegmentGroup,
  SegmentOutput,
  SegmentQuestion,
} from '../types/ai-output';
import {
  allBlocks,
  blockAssets,
  blockText,
  DocumentIR,
  IRBlock,
} from '../types/document-ir';
import {
  AnswerEvidence,
  AnswerStatus,
  ImportDraft,
  ImportDraftAnswer,
  ImportIssue,
  ImportSourceRef,
  Support,
  UnsupportedReason,
} from '../types/import-draft';
import {
  answerAt,
  matchEvidence,
  parseAnswerValue,
  sourceNumber,
} from './answer-matcher';
import { choiceMarkerIndex, parseChoiceBlocks } from './choice.parser';
import { normalizeText } from '../similarity/normalize';
import { ngrams } from '../similarity/minhash';
import type { ConversionResult } from './interaction-converter';
import { rewriteStem } from './stem-rewrite';
import {
  dedupeGroupSources,
  removeSetHeadings,
  setRangeFromHeading,
  setRangeFromNumbers,
  uniqueGroupSize,
  uniqueTexts,
} from './group-passage';

type BlockLookup = Map<string, IRBlock>;
export type LocatedAnswer = {
  answer: AiAnswer;
  label: string;
  source: AnswerEvidence['source'];
  document?: DocumentIR;
};
export interface AssembledGroup {
  stableKey: string;
  title: string | null;
  passage: string | null;
  assetIds: number[];
  sourceRef: ImportSourceRef;
}
export interface AssembledItem {
  sourceNumber: string;
  draft: ImportDraft;
  support: Support;
  unsupportedReason: UnsupportedReason | null;
  issues: ImportIssue[];
  answerEvidence: AnswerEvidence[];
  answerStatus: AnswerStatus;
  confidence: number;
  groupKey: string | null;
  groupOrder: number | null;
  sourceRef: ImportSourceRef;
}
const mediaTag = /\[[^\]\r\n]*(?:듣기|동영상|음성)[^\]\r\n]*\]/gu;
const comparison = (value: string) =>
  normalizeText(value).replace(/[\p{P}\p{Z}]/gu, '');
const sortedUnique = <T>(items: T[]) => [...new Set(items)];
const stripStem = (value: string) =>
  value
    .replace(/^\s*\d{1,4}\s*[.)]\s*/u, '')
    .replace(mediaTag, '')
    .trim();

export function documentBlocks(documents: DocumentIR[]) {
  return new Map(
    documents.flatMap((document) =>
      [...allBlocks(document.blocks)].map(
        (block) => [block.id, block] as const,
      ),
    ),
  );
}

export function textFor(
  source: LocatedText,
  blocks: BlockLookup,
  scanned: boolean,
) {
  const originals = source.refs.map((ref) => blocks.get(ref)).filter(Boolean);
  const value = originals.map(blockText).filter(Boolean).join('\n');
  return value || (scanned ? (source.text ?? '') : '');
}

function warning(
  issues: ImportIssue[],
  code: string,
  message: string,
  severity: ImportIssue['severity'] = 'warning',
) {
  if (!issues.some((issue) => issue.code === code))
    issues.push({ code, message, severity });
}

function textMismatch(left: string, right?: string) {
  if (!left || !right) return false;
  const a = ngrams(comparison(left), 2);
  const b = ngrams(comparison(right), 2);
  if (!a.size || !b.size) return false;
  let same = 0;
  for (const gram of a) if (b.has(gram)) same++;
  return (2 * same) / (a.size + b.size) < 0.9;
}

function materials(
  source: Material[],
  blocks: BlockLookup,
  scanned: boolean,
  issues?: ImportIssue[],
  dedupeText = false,
) {
  const photos: number[] = [];
  const text: string[] = [];
  for (const material of source) {
    const refs = material.refs.map((ref) => blocks.get(ref)).filter(Boolean);
    if (material.kind === 'text') {
      const original = textFor(material, blocks, scanned);
      if (original?.trim()) text.push(original.trim());
      photos.push(...[...allBlocks(refs)].flatMap(blockAssets));
      continue;
    }
    const ids = refs.flatMap((ref) =>
      ref.kind === 'table'
        ? blockAssets(ref)
        : [...allBlocks([ref])].flatMap(blockAssets),
    );
    if (ids.length) photos.push(...ids);
    else if (material.kind === 'table') {
      const fallback = textFor(material, blocks, scanned);
      if (fallback) text.push(fallback);
      if (issues)
        warning(
          issues,
          'TABLE_AS_TEXT',
          '표를 글자로 표시했습니다. 원문을 확인해 주세요.',
        );
    }
  }
  return {
    text: (dedupeText ? uniqueTexts(text) : text).join('\n\n') || null,
    photos: sortedUnique(photos),
  };
}

function hasSeparateAnswerFields(raw: string) {
  const fields = raw.split(/[,;\n]/u).flatMap((part) => {
    const field = part.match(/^\s*(\p{L}[\p{L}\p{N} ]{0,30})\s*[:：]\s*\S/u);
    return field ? [field[1].trim()] : [];
  });
  return new Set(fields).size > 1;
}

function reasonFor(
  question: SegmentQuestion,
  rawStem: string,
  title: string,
  hasMaterial: boolean,
  rawAnswer?: string,
): UnsupportedReason | null {
  if (question.media === 'video' || /\[[^\]]*동영상/u.test(rawStem))
    return 'LISTENING_VIDEO';
  if (question.media === 'audio' || /\[[^\]]*듣기[^\]]*음성/u.test(rawStem))
    return 'LISTENING_AUDIO';
  if (question.dependsOnPrevious) return 'DEPENDS_ON_PREVIOUS';
  if (question.interaction === 'drag_drop') return 'DRAG_DROP';
  if (
    question.interaction === 'combo_box' ||
    question.task?.kind === 'multi_dropdown' ||
    (question.interaction === 'single_choice' &&
      !question.choices.length &&
      hasSeparateAnswerFields(rawAnswer ?? ''))
  )
    return 'COMBO_BOX';
  if (!title && !hasMaterial) return 'NO_CONTENT';
  if (
    ['multi_blank', 'matching', 'unknown'].includes(question.interaction) &&
    /[:：].*[,;].*[:：]/u.test(rawAnswer ?? '')
  )
    return 'COMPOSITE_ANSWER';
  if (['multi_blank', 'matching', 'unknown'].includes(question.interaction))
    return 'OTHER';
  return null;
}

function choiceAnswers(
  question: SegmentQuestion,
  blocks: BlockLookup,
  scanned: boolean,
  issues: ImportIssue[],
): ImportDraftAnswer[] {
  const refs = sortedUnique(question.choices.flatMap((choice) => choice.refs));
  const raw = refs.map((ref) => blocks.get(ref)).filter(Boolean);
  const parsed = parseChoiceBlocks(raw);
  if (parsed.ambiguous)
    warning(
      issues,
      'CHOICE_IMAGE_AMBIGUOUS',
      '보기와 그림의 연결을 확인해 주세요.',
    );
  if (
    !parsed.ambiguous &&
    parsed.choices.length &&
    parsed.choices.length === question.choices.length
  )
    return parsed.choices.map((choice, index) => ({
      content: choice.content,
      orderIndex: index + 1,
      isCorrect: false,
      assetId: choice.assetId,
    }));

  if (question.choices.length)
    warning(
      issues,
      'CHOICE_PARSE_FALLBACK',
      '원문 보기 분리 결과를 확인해 주세요.',
    );
  const used = new Set<number>();
  return question.choices.map((choice, index) => {
    const marker = choiceMarkerIndex(choice.marker);
    const fromOriginal = parsed.choices.findIndex(
      (candidate, pos) =>
        !used.has(pos) &&
        (choice.refs.includes(candidate.ref) || !choice.refs.length) &&
        candidate.index === marker,
    );
    if (fromOriginal >= 0) used.add(fromOriginal);
    const parsedChoice = parsed.choices[fromOriginal];
    const source = textFor(choice, blocks, scanned);
    const content =
      parsedChoice?.content ??
      (parsed.choices.length ? '' : source.trim()) ??
      '';
    const choiceImages = [
      ...allBlocks(choice.refs.map((ref) => blocks.get(ref)).filter(Boolean)),
    ].flatMap(blockAssets);
    return {
      content: content || (scanned ? choice.text : null) || choice.marker,
      orderIndex: index + 1,
      isCorrect: false,
      ...(parsedChoice?.assetId != null
        ? { assetId: parsedChoice.assetId }
        : choiceImages.length === 1
          ? { assetId: choiceImages[0] }
          : {}),
    };
  });
}

export function canonicalSegment(
  outputs: SegmentOutput[],
  blocks?: BlockLookup,
) {
  // 원문이 세트 문항마다 같은 지문을 반복하므로, 중복을 지운 뒤의 크기로 비교한다.
  const size = (group: SegmentGroup) =>
    blocks ? uniqueGroupSize(group, blocks) : group.passage.refs.length;
  const byNumber = new Map<string, SegmentQuestion>();
  const groups = new Map<string, SegmentGroup>();
  for (const output of outputs) {
    const groupKeys = new Map<string, string>();
    for (const group of output.groups) {
      const ids = sortedUnique(group.numbers.map(sourceNumber)).sort(
        (a, b) => Number(a) - Number(b),
      );
      const key = ids.length ? ids.join('-') : group.key;
      groupKeys.set(group.key, key);
      const old = groups.get(key);
      if (!old || size(group) > size(old))
        groups.set(key, { ...group, key, numbers: ids });
    }
    for (const question of output.questions) {
      const number = sourceNumber(question.number);
      const previous = byNumber.get(number);
      if (
        previous &&
        ((previous.complete && !question.complete) ||
          (previous.complete === question.complete &&
            previous.confidence >= question.confidence))
      )
        continue;
      byNumber.set(number, {
        ...question,
        number,
        groupKey:
          groupKeys.get(question.groupKey) ??
          (groups.has(question.groupKey) ? question.groupKey : null),
      });
    }
  }
  return { groups: [...groups.values()], questions: [...byNumber.values()] };
}

export function verifiedSourceAnswers(
  region: Pick<OutlineRegion, 'id'>,
  located: LocatedAnswer[],
  blocks: BlockLookup,
) {
  const byNumber = new Map<string, { row: LocatedAnswer; raw: string }[]>();
  for (const row of located) {
    if (row.answer.regionId !== region.id) continue;
    const number = sourceNumber(row.answer.number);
    const block = blocks.get(row.answer.ref);
    const verified = block && answerAt(block, row.answer.cell, number);
    const pdfRaw =
      row.document?.fileType === 'PDF' &&
      block &&
      blockText(block).includes(row.answer.raw) &&
      new RegExp(
        '(?:^|\\s)' + number.replace(/[^\\d]/g, '') + '\\s*[.)번]?(?:\\s|$)',
      ).test(blockText(block))
        ? row.answer.raw.trim()
        : null;
    const raw =
      verified ||
      pdfRaw ||
      (row.document?.ocrMode ? row.answer.raw.trim() : null);
    if (!raw) continue;
    const entries = byNumber.get(number) ?? [];
    if (
      !entries.some(
        (entry) => entry.row.label === row.label && entry.raw === raw,
      )
    )
      entries.push({ row, raw });
    byNumber.set(number, entries);
  }

  return byNumber;
}

export function assembleSection(
  region: OutlineRegion,
  segment: SegmentOutput,
  located: LocatedAnswer[],
  blocks: BlockLookup,
  expectedSources: string[],
  scanned = false,
  conversions: ReadonlyMap<string, ConversionResult> = new Map(),
): {
  groups: AssembledGroup[];
  items: AssembledItem[];
  answerNumbers: string[];
} {
  const groupByKey = new Map<string, AssembledGroup>();
  for (const group of segment.groups) {
    // 원문은 세트 문항마다 머리말과 지문을 반복한다. 같은 블록은 한 번만 쓴다.
    const unique = dedupeGroupSources(group, blocks);
    const material = materials(
      unique.materials,
      blocks,
      scanned,
      undefined,
      true,
    );
    const rawPassage = textFor(unique.passage, blocks, scanned);
    const paragraphs = sortedUnique(
      rawPassage
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    );
    const passage = removeSetHeadings(
      [paragraphs.join('\n'), material.text].filter(Boolean).join('\n\n'),
    ).trim();
    const stableKey = [
      region.round ?? '',
      region.subject ?? region.id,
      group.key,
    ]
      .join('/')
      .slice(0, 100);
    groupByKey.set(group.key, {
      stableKey,
      // 원본 머리말 대신 관리자용 번호 범위만 둔다. 예: "21~24번"
      title:
        setRangeFromHeading(group.title) ??
        setRangeFromHeading(rawPassage) ??
        setRangeFromNumbers(group.numbers),
      passage: passage || null,
      assetIds: material.photos,
      sourceRef: {
        blockIds: sortedUnique([
          ...group.passage.refs,
          ...group.materials.flatMap((material) => material.refs),
        ]),
      },
    });
  }

  const byNumber = verifiedSourceAnswers(region, located, blocks);

  const items = segment.questions.map((question): AssembledItem => {
    const issues: ImportIssue[] = [];
    const rawStem = textFor(question.stem, blocks, scanned);
    const title = stripStem(rawStem);
    const group = segment.groups.find(
      (value) => value.key === question.groupKey,
    );
    const groupRefs = new Set(
      group
        ? [
            ...group.passage.refs,
            ...group.materials.flatMap((material) => material.refs),
          ]
        : [],
    );
    const ownMaterials = question.materials.filter(
      (material) =>
        !material.refs.length ||
        material.refs.some((ref) => !groupRefs.has(ref)),
    );
    const prepared = materials(ownMaterials, blocks, scanned, issues);
    const groupData = group && groupByKey.get(group.key);
    let photoAssetIds = prepared.photos.filter(
      (id) => !groupData?.assetIds.includes(id),
    );
    const byAnswer = byNumber.get(question.number) ?? [];
    let reason = reasonFor(
      question,
      rawStem,
      title,
      Boolean(prepared.text || photoAssetIds.length),
      byAnswer[0]?.raw,
    );
    const type =
      question.interaction === 'true_false'
        ? QuestionType.TRUE_FALSE
        : question.interaction === 'short_text'
          ? QuestionType.SHORT_ANSWER
          : question.interaction === 'essay'
            ? QuestionType.INTERVIEW
            : QuestionType.MULTIPLE_CHOICE;
    const evidence: AnswerEvidence[] = byAnswer.map(({ row, raw }) => ({
      source: row.source,
      label: row.label,
      raw,
      normalized: parseAnswerValue(raw, type).normalized,
      ref: row.answer.figure
        ? { page: row.answer.figure.page, bbox: row.answer.figure.bbox }
        : row.document?.fileType === 'PDF'
          ? pdfReference(row.document, row.answer.ref)
          : {
              blockId: row.answer.ref,
              ...(row.answer.cell ? { cell: row.answer.cell } : {}),
            },
    }));
    if (question.inlineAnswer) {
      const raw = textFor(question.inlineAnswer, blocks, scanned)
        .replace(/^\s*정답\s*[:：]?\s*/u, '')
        .trim();
      if (raw)
        evidence.push({
          source: 'INLINE',
          label: '문항에 표기된 정답',
          raw,
          normalized: parseAnswerValue(raw, type).normalized,
          ref: question.inlineAnswer.refs[0]
            ? { blockId: question.inlineAnswer.refs[0] }
            : null,
        });
    }
    const answerStatus = matchEvidence(evidence, expectedSources);
    const conversion =
      reason === 'DRAG_DROP' || reason === 'COMBO_BOX'
        ? conversions.get(sourceNumber(question.number))
        : undefined;
    let convertedTitle: string | null = null;
    const usable =
      answerStatus !== 'CONFLICT' && evidence[0]
        ? parseAnswerValue(evidence[0].raw, type)
        : null;
    let answers: ImportDraftAnswer[] = [];
    if (conversion) issues.push(...conversion.issues);
    if (
      !conversion &&
      reason === 'COMBO_BOX' &&
      (question.task?.kind === 'multi_dropdown' ||
        (!question.choices.length &&
          hasSeparateAnswerFields(evidence[0]?.raw ?? '')))
    )
      issues.push({
        code: 'CONVERT_SKIPPED',
        severity: 'info',
        message: '고르는 칸이 여러 개라 한 문제로 옮길 수 없어요.',
      });
    if (conversion?.type) {
      reason = null;
      answers = conversion.answers;
      const optionAssets = new Set(
        [
          ...allBlocks(
            [
              ...(question.task?.optionRefs ?? []),
              ...(question.task?.listRefs ?? []),
            ]
              .map((ref) => blocks.get(ref))
              .filter(Boolean),
          ),
        ].flatMap(blockAssets),
      );
      const stemPhotos = [
        ...allBlocks(
          question.stem.refs.map((ref) => blocks.get(ref)).filter(Boolean),
        ),
      ].flatMap(blockAssets);
      photoAssetIds = [...new Set([...stemPhotos, ...photoAssetIds])].filter(
        (id) => !optionAssets.has(id) && !groupData?.assetIds.includes(id),
      );
      convertedTitle = rewriteStem(title, conversion.type);
      if (convertedTitle)
        issues.push({
          code: 'STEM_REWRITTEN',
          severity: 'info',
          message: '문제 문장의 끝을 우리 화면에 맞게 바꿨어요.',
          data: { original: title },
        });
    } else if (type === QuestionType.MULTIPLE_CHOICE) {
      answers = choiceAnswers(question, blocks, scanned, issues);
      for (const answer of answers)
        answer.isCorrect = usable?.indexes.includes(answer.orderIndex) ?? false;
      if (usable?.indexes.some((index) => index < 1 || index > answers.length))
        warning(
          issues,
          'ANSWER_OUT_OF_RANGE',
          '원문 정답 번호가 보기 범위를 벗어납니다.',
          'error',
        );
      if (![4, 5].includes(answers.length) && answers.length)
        warning(
          issues,
          'CHOICE_COUNT_UNUSUAL',
          '보기 개수를 원문에서 확인해 주세요.',
          'info',
        );
    } else if (type === QuestionType.TRUE_FALSE) {
      let truth = usable?.truth ?? null;
      if (truth === null && usable && question.choices.length) {
        const chosen = choiceMarkerIndex(usable.text);
        const choice = question.choices[chosen - 1];
        if (choice) {
          const parsed = parseChoiceBlocks(
            choice.refs.map((ref) => blocks.get(ref)).filter(Boolean),
          );
          const value =
            parsed.choices.find((entry) => entry.index === chosen)?.content ??
            (scanned ? choice.text : '');
          truth = parseAnswerValue(value ?? '', type).truth;
        }
      }
      if (truth !== null)
        answers = [{ content: '', isCorrect: truth, orderIndex: 1 }];
    } else if (usable?.text) {
      answers = [
        usable.text,
        ...(type === QuestionType.SHORT_ANSWER ? usable.alternatives : []),
      ].map((content, index) => ({
        content,
        isCorrect: true,
        orderIndex: index + 1,
      }));
      if (usable.splitByComma)
        warning(
          issues,
          'ANSWER_SPLIT_BY_COMMA',
          '쉼표로 나뉜 정답을 각각 정답으로 넣었어요.',
          'info',
        );
    }
    const extra = question.inlineExplanation
      ? textFor(question.inlineExplanation, blocks, scanned).trim()
      : '';
    const refs = sortedUnique([
      ...question.stem.refs,
      ...ownMaterials.flatMap((entry) => entry.refs),
      ...question.choices.flatMap((entry) => entry.refs),
      ...(question.task?.optionRefs ?? []),
      ...(question.task?.listRefs ?? []),
      ...(question.inlineExplanation?.refs ?? []),
    ]);
    if (
      refs.some((ref) => {
        const block = blocks.get(ref);
        return block?.kind === 'para' && block.equations;
      })
    )
      warning(issues, 'EQUATION_PRESENT', '원문에 수식이 있습니다.');
    if (
      refs.some((ref) => {
        const block = blocks.get(ref);
        return block?.kind === 'para' && block.hasUnrenderedShapes;
      })
    )
      warning(
        issues,
        'UNRENDERED_SHAPES',
        '표시되지 않은 도형이 있을 수 있습니다.',
      );
    if (scanned)
      warning(
        issues,
        'OCR_TEXT',
        '스캔본에서 읽은 글자를 원본과 대조해 주세요.',
        'info',
      );
    else if (textMismatch(title, question.stem.text))
      warning(issues, 'TEXT_MISMATCH', '원문 발문과 AI 대조 발문이 다릅니다.');
    if (!question.complete || question.confidence < 0.7)
      warning(
        issues,
        'LOW_CONFIDENCE',
        '원문과 문항 경계를 다시 확인해 주세요.',
      );
    if (type === QuestionType.INTERVIEW)
      warning(
        issues,
        'TYPE_NEEDS_CHECK',
        '면접형 답안과 유형을 확인해 주세요.',
      );
    if (usable?.openEnded)
      warning(
        issues,
        'ANSWER_OPEN_ENDED',
        '원문에 명시된 답만 허용합니다. 인정 범위를 확인해 주세요.',
      );
    if (answerStatus === 'PARTIAL_MISSING')
      warning(
        issues,
        'ANSWER_PARTIAL_MISSING',
        '일부 정답표에 이 번호가 없습니다.',
      );
    return {
      sourceNumber: question.number,
      draft: {
        type: conversion?.type ?? type,
        title: convertedTitle ?? title,
        additionalText: prepared.text,
        explanation: extra || null,
        answers,
        photoAssetIds,
      },
      support: reason ? 'UNSUPPORTED' : 'SUPPORTED',
      unsupportedReason: reason,
      issues,
      answerEvidence: evidence,
      answerStatus,
      confidence: Math.max(0, Math.min(1, question.confidence)),
      groupKey: groupData?.stableKey ?? null,
      groupOrder: group
        ? Math.max(1, group.numbers.indexOf(question.number) + 1)
        : null,
      sourceRef: { blockIds: refs },
    };
  });

  return {
    groups: [...groupByKey.values()],
    items,
    answerNumbers: [...byNumber.keys()],
  };
}

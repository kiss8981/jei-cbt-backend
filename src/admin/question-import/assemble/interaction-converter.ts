import { QuestionType } from 'src/common/constants/question-type.enum';
import { ngrams } from '../similarity/minhash';
import type { ConvertOutput, SegmentTask } from '../types/ai-output';
import type { ImportDraftAnswer, ImportIssue } from '../types/import-draft';
import type { BoundingBox } from '../types/document-ir';

export interface ConversionImage {
  role: 'material' | 'option' | 'list';
  assetId: number;
  labels?: string[];
  crop?: BoundingBox;
}

export interface ConversionResult {
  type: QuestionType.MATCHING | QuestionType.MULTIPLE_CHOICE | null;
  answers: ImportDraftAnswer[];
  issues: ImportIssue[];
}

const compact = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const slotMarker = /(?:^|[\s,;])([㉠-㉻ⓐ-ⓩⒶ-Ⓩ])\s*(?:[:：]\s*)?/gu;

export function parseSlotAnswers(raw: string): [string, string][] {
  const markers = [...raw.matchAll(slotMarker)];
  if (!markers.length || raw.slice(0, markers[0].index).trim()) return [];
  return markers.map((match, i) => [
    match[1],
    raw
      .slice(match.index + match[0].length, markers[i + 1]?.index)
      .replace(/[,;\s]+$/u, '')
      .trim(),
  ]);
}

function sameLabels(a: string[], b: string[]) {
  const left = a.map(compact);
  const right = b.map(compact);
  const distinct = new Set(left);
  return (
    a.length === b.length &&
    distinct.size === left.length &&
    new Set(right).size === right.length &&
    right.every((key) => key && distinct.has(key))
  );
}

function matchesText(left: string, right: string) {
  const a = compact(left);
  const b = compact(right);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length < 2 || b.length < 2) return false;
  const x = ngrams(a, 2);
  const y = ngrams(b, 2);
  const shared = [...x].filter((gram) => y.has(gram)).length;
  return (2 * shared) / (x.size + y.size) >= 0.9;
}

const skipped = (message: string): ConversionResult => ({
  type: null,
  answers: [],
  issues: [{ code: 'CONVERT_SKIPPED', severity: 'info', message }],
});
const unmatched = () =>
  skipped('보기에서 읽은 글자를 정답표와 맞춰 보지 못했어요.');
const missingLabels = () =>
  skipped('빈칸 표시를 확인할 수 있는 문제 그림이 없어요.');

function visibleSlots(images: ConversionImage[], markers: string[]) {
  const material = images.filter(({ role }) => role === 'material');
  const observed = material.flatMap(({ labels }) => labels ?? []).map(compact);
  // A successful model decision with the same labels confirms markings printed in a source image.
  return (
    material.length > 0 &&
    (!observed.length ||
      markers.every((marker) => observed.includes(compact(marker))))
  );
}

function converted(
  task: SegmentTask,
  type: NonNullable<ConversionResult['type']>,
  images: ConversionImage[],
  answers: ImportDraftAnswer[],
): ConversionResult {
  const from = task.kind === 'dropdown' ? '펼쳐서 고르는' : '끌어다 놓는';
  const to = type === QuestionType.MATCHING ? '연결형' : '객관식';
  const optionAssetIds = [
    ...new Set(
      images
        .filter(({ role, crop }) => role !== 'material' && !crop)
        .map(({ assetId }) => assetId),
    ),
  ];
  return {
    type,
    answers,
    issues: [
      {
        code: 'TYPE_CONVERTED',
        severity: 'warning',
        message: `원래는 ${from} 문제였어요. ${to}으로 바꿨어요. 원본과 비교해 주세요.`,
        data: { optionAssetIds },
      },
    ],
  };
}

export function convertInteraction(
  task: SegmentTask,
  output: ConvertOutput | null,
  raw: string,
  images: ConversionImage[],
): ConversionResult {
  if (task.kind === 'multi_dropdown' || task.listRefs.length > 1)
    return skipped('고르는 칸이 여러 개라 한 문제로 옮길 수 없어요.');
  if (
    task.kind === 'fill_slots' &&
    (output?.decision === 'split' ||
      (task.slotLabels.length > 0 &&
        task.optionRefs.length > task.slotLabels.length))
  )
    return skipped('보기가 빈칸보다 많아 연결형으로 옮길 수 없어요.');
  if (!raw.trim())
    return skipped('정답표에서 일치하는 정답을 확인하지 못했어요.');
  if (
    !output ||
    output.decision === 'unsupported' ||
    output.decision === 'split'
  )
    return unmatched();
  const photo = (index: number) =>
    Number.isInteger(index) ? images[index - 1] : undefined;
  const optionImage = (option: ConvertOutput['options'][number]) =>
    photo(option.image);

  if (task.kind === 'fill_slots' && output.decision === 'matching') {
    const slots = parseSlotAnswers(raw);
    const keys = slots.map(([label]) => label);
    const labels = task.slotLabels.length ? task.slotLabels : output.slots;
    if (output.options.length > slots.length && slots.length > 0)
      return skipped('보기가 빈칸보다 많아 연결형으로 옮길 수 없어요.');
    if (
      slots.length < 2 ||
      output.options.length !== slots.length ||
      (task.optionRefs.length && task.optionRefs.length !== slots.length) ||
      !sameLabels(labels, keys) ||
      !sameLabels(output.slots, keys)
    )
      return unmatched();
    if (!visibleSlots(images, labels)) return missingLabels();
    if (
      output.options.some((option) => {
        const image = optionImage(option);
        return (
          !option.legible ||
          !image ||
          (image.role !== 'option' &&
            !(image.crop && image.role === 'material'))
        );
      })
    )
      return unmatched();
    const indexes = labels.map((label) => {
      const value =
        slots.find(([slot]) => compact(slot) === compact(label))?.[1] ?? '';
      const found = output.options.flatMap((option, i) =>
        matchesText(option.text, value) ? [i] : [],
      );
      return found.length === 1 ? found[0] : -1;
    });
    if (indexes.includes(-1) || new Set(indexes).size !== labels.length)
      return unmatched();
    const result = converted(
      task,
      QuestionType.MATCHING,
      images,
      labels.map((label, i) => ({
        content: label,
        rightContent: slots.find(
          ([slot]) => compact(slot) === compact(label),
        )![1],
        orderIndex: i + 1,
        isCorrect: true,
      })),
    );
    if (
      output.pairs.length !== labels.length ||
      labels.some(
        (label, i) =>
          !output.pairs.some(
            ({ slot, option }) =>
              compact(slot) === compact(label) && option === indexes[i] + 1,
          ),
      )
    )
      result.issues.push({
        code: 'CONVERT_PAIR_MISMATCH',
        severity: 'warning',
        message:
          'AI가 고른 짝과 정답표가 달라 정답표대로 넣었어요. 확인해 주세요.',
      });
    return result;
  }

  if (
    output.decision !== 'single_choice' ||
    !['fill_one', 'place_one', 'pick_target', 'dropdown'].includes(task.kind) ||
    output.choices.length < 2
  )
    return unmatched();
  if (task.kind === 'place_one') {
    const labels = output.choices.map(({ text }) => text);
    if (
      (task.slotLabels.length > 0 && !sameLabels(task.slotLabels, labels)) ||
      !sameLabels(output.slots, labels) ||
      !visibleSlots(images, labels)
    )
      return missingLabels();
  }
  if (
    task.kind === 'fill_one' &&
    (task.slotLabels.length > 1 ||
      (task.optionRefs.length > 0 &&
        output.choices.length !== task.optionRefs.length))
  )
    return unmatched();

  const role =
    task.kind === 'dropdown'
      ? 'list'
      : task.kind === 'pick_target'
        ? 'material'
        : 'option';
  const seen = new Set<number>();
  const candidates = output.choices.map(({ text, option }) => {
    if (task.kind === 'place_one') return { text, verified: true };
    const entry = option != null ? output.options[option - 1] : null;
    if (!entry || seen.has(option)) return null;
    seen.add(option);
    const image = optionImage(entry);
    if (!image) return null;
    if (
      !entry.legible &&
      (task.kind === 'fill_one' || task.kind === 'dropdown') &&
      image.role === 'option' &&
      !image.crop
    )
      return { text: '', verified: false, assetId: image.assetId };
    if (image.role !== role && !(image.crop && image.role === 'material'))
      return null;
    if (
      entry.legible &&
      compact(entry.text) &&
      compact(entry.text) === compact(text)
    )
      return { text: entry.text, verified: true };
    return null;
  });
  if (
    candidates.some((option) => !option) ||
    (task.kind !== 'place_one' && seen.size !== output.options.length)
  )
    return unmatched();
  const matched = candidates.flatMap((option, index) =>
    option.verified && matchesText(option.text, raw) ? [index] : [],
  );
  if (matched.length !== 1) return unmatched();
  const result = converted(
    task,
    QuestionType.MULTIPLE_CHOICE,
    images,
    candidates.map((option, i) => ({
      content:
        matched[0] === i
          ? raw.trim()
          : option.verified
            ? option.text
            : i < 20
              ? String.fromCodePoint(0x2460 + i)
              : `${i + 1}번`,
      ...(option.assetId ? { assetId: option.assetId } : {}),
      orderIndex: i + 1,
      isCorrect: matched[0] === i,
    })),
  );
  if (task.kind !== 'place_one')
    result.issues.push({
      code: 'OPTION_TEXT_FROM_IMAGE',
      severity: 'warning',
      message: '보기 일부를 그림에서 읽었어요. 원본과 비교해 주세요.',
    });
  return result;
}

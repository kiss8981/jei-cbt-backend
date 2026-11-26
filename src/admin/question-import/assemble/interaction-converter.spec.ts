import { QuestionType } from 'src/common/constants/question-type.enum';
import { convertInteraction, parseSlotAnswers } from './interaction-converter';
import type { ConvertOutput, SegmentTask } from '../types/ai-output';

const base: ConvertOutput = {
  decision: 'matching',
  reason: null,
  options: [],
  slots: [],
  pairs: [],
  choices: [],
  answerIndexes: [],
  parts: [],
  confidence: 0.9,
  notes: null,
};
const task: SegmentTask = {
  kind: 'fill_slots',
  slotLabels: ['㉠', '㉡'],
  optionRefs: ['b2', 'b3'],
  listRefs: [],
};
const images = [
  { role: 'material' as const, assetId: 1, labels: ['㉠', '㉡'] },
  { role: 'option' as const, assetId: 2 },
  { role: 'option' as const, assetId: 3 },
];
const match = {
  ...base,
  slots: ['㉠', '㉡'],
  options: [
    { image: 2, text: '공사, 전화', legible: true },
    { image: 3, text: '목공사', legible: true },
  ],
  pairs: [
    { slot: '㉠', option: 2 },
    { slot: '㉡', option: 1 },
  ],
};
const raw = '㉠: 공사, 전화, ㉡ 목공사';

it('splits slot answers by their markers while retaining commas inside answers', () => {
  expect(parseSlotAnswers(raw)).toEqual([
    ['㉠', '공사, 전화'],
    ['㉡', '목공사'],
  ]);
  expect(parseSlotAnswers('ⓐ 첫 답, ⓑ: 둘째 답')).toEqual([
    ['ⓐ', '첫 답'],
    ['ⓑ', '둘째 답'],
  ]);
});
it('uses the source answer text to correct disagreeing AI pairs', () => {
  expect(convertInteraction(task, match, raw, images)).toMatchObject({
    type: QuestionType.MATCHING,
    answers: [
      { content: '㉠', rightContent: '공사, 전화' },
      { content: '㉡', rightContent: '목공사' },
    ],
    issues: [
      expect.objectContaining({ code: 'TYPE_CONVERTED' }),
      expect.objectContaining({ code: 'CONVERT_PAIR_MISMATCH' }),
    ],
  });
});
it.each(['nonmatching text', 'extra options', 'missing figure'] as const)(
  'leaves a matching candidate unsupported on %s',
  (scenario) => {
    const result =
      scenario === 'extra options'
        ? {
            ...match,
            options: [
              ...match.options,
              { image: 3, text: '기타', legible: true },
            ],
          }
        : match;
    const input =
      scenario === 'nonmatching text' ? '㉠: 다른 값, ㉡: 목공사' : raw;
    expect(
      convertInteraction(
        task,
        result,
        input,
        scenario === 'missing figure' ? images.slice(1) : images,
      ),
    ).toMatchObject({ type: null });
  },
);
it('converts a single choice and retains a single unreadable option as a picture', () => {
  const single: ConvertOutput = {
    ...base,
    decision: 'single_choice',
    options: [
      { image: 2, text: '정답 글', legible: true },
      { image: 3, text: '', legible: false },
    ],
    choices: [
      { text: '정답 글', option: 1 },
      { text: '', option: 2 },
    ],
    answerIndexes: [1],
  };
  expect(
    convertInteraction(
      { ...task, kind: 'fill_one', slotLabels: ['㉠'] },
      single,
      '정답글',
      images,
    ),
  ).toMatchObject({
    type: QuestionType.MULTIPLE_CHOICE,
    answers: [
      { content: '정답글', isCorrect: true },
      { content: '②', assetId: 3, isCorrect: false },
    ],
  });
  expect(
    convertInteraction(
      { ...task, kind: 'fill_one', slotLabels: ['㉠'] },
      single,
      '엉뚱한 값',
      images,
    ),
  ).toMatchObject({ type: null });
});
it('requires the image pass to confirm every placement label', () => {
  const placement: SegmentTask = { ...task, kind: 'place_one' };
  const proposal: ConvertOutput = {
    ...base,
    decision: 'single_choice',
    choices: [
      { text: '㉠', option: null },
      { text: '㉡', option: null },
    ],
  };
  const source = [{ role: 'material' as const, assetId: 1 }];
  expect(convertInteraction(placement, proposal, '㉠', source).type).toBeNull();
  expect(
    convertInteraction(
      placement,
      { ...proposal, slots: ['㉠', '㉡'] },
      '㉠',
      source,
    ).type,
  ).toBe(QuestionType.MULTIPLE_CHOICE);
});

it('keeps multiple dropdowns and surplus options unsupported', () => {
  expect(
    convertInteraction(
      { ...task, kind: 'multi_dropdown' },
      { ...base, decision: 'split' },
      raw,
      images,
    ),
  ).toMatchObject({
    type: null,
    issues: [
      expect.objectContaining({
        code: 'CONVERT_SKIPPED',
        message: expect.stringContaining('고르는 칸이 여러 개'),
      }),
    ],
  });
});

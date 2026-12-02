import { QuestionType } from 'src/common/constants/question-type.enum';
import { validateImportDraft } from './draft.validator';

it('requires correct answers, a unit, and accessible assets before approval', () => {
  const issues = validateImportDraft(
    {
      type: QuestionType.MULTIPLE_CHOICE,
      title: '',
      additionalText: null,
      explanation: null,
      answers: [{ content: '', orderIndex: 1, isCorrect: false, assetId: 9 }],
      photoAssetIds: [],
    },
    {
      answerStatus: 'CONFLICT',
      unitResolved: false,
      hasAsset: () => false,
      blocked: true,
    },
  );
  expect(issues.map(({ code }) => code)).toEqual([
    'TITLE_EMPTY',
    'CHOICES_TOO_FEW',
    'CHOICE_EMPTY',
    'ANSWER_UNCONFIRMED',
    'ANSWER_OUT_OF_RANGE',
    'UNIT_UNRESOLVED',
    'ASSET_MISSING',
    'DUPLICATE_BLOCKED',
  ]);
});

it('reuses existing blank validation for multiple short answers', () => {
  const issues = validateImportDraft(
    {
      type: QuestionType.MULTIPLE_SHORT_ANSWER,
      title: '답 {0} {2}',
      additionalText: null,
      explanation: null,
      answers: [{ content: '가', orderIndex: 0, isCorrect: true }],
      photoAssetIds: [],
    },
    { answerStatus: 'MANUAL', unitResolved: true, hasAsset: () => true },
  );
  expect(issues.map(({ code }) => code)).toContain('BLANK_MISMATCH');
});

it('blocks a source key with an in-range and an out-of-range selection until manual confirmation', () => {
  const draft = {
    type: QuestionType.MULTIPLE_CHOICE as const,
    title: '문항',
    additionalText: null,
    explanation: null,
    photoAssetIds: [],
    answers: ['가', '나', '다', '라'].map((content, i) => ({
      content,
      isCorrect: i === 0,
      orderIndex: i + 1,
    })),
  };
  const state = {
    answerStatus: 'SINGLE' as const,
    unitResolved: true,
    hasAsset: () => true,
    sourceAnswers: ['①, ⑤'],
  };
  expect(
    validateImportDraft(draft, state).map((issue) => issue.code),
  ).toContain('ANSWER_OUT_OF_RANGE');
  expect(
    validateImportDraft(draft, { ...state, answerStatus: 'MANUAL' }),
  ).toEqual([]);
});

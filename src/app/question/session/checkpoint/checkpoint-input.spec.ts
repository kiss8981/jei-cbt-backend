import { QuestionType } from 'src/common/constants/question-type.enum';
import {
  checkpointHash,
  checkpointId,
  checkpointInput,
  validateDraft,
} from './checkpoint-input';

const options = [
  { id: 11, orderIndex: 0, pairingAnswerId: null },
  { id: 12, orderIndex: 1, pairingAnswerId: 11 },
];

describe('checkpoint input', () => {
  it.each([
    [QuestionType.TRUE_FALSE, { answersForTrueFalse: false }],
    [QuestionType.SHORT_ANSWER, { answersForShortAnswer: '  partial ' }],
    [QuestionType.INTERVIEW, { answersForInterview: '' }],
    [QuestionType.MULTIPLE_CHOICE_INPUT, { answersForShortAnswer: '2, ' }],
    [QuestionType.MULTIPLE_CHOICE, { answersForMultipleChoice: [12] }],
    [
      QuestionType.MATCHING,
      { answersForMatching: [{ leftItemId: 11, rightItemId: 12 }] },
    ],
    [
      QuestionType.MULTIPLE_SHORT_ANSWER,
      { answersForMultipleShortAnswer: [{ orderIndex: 0, content: '' }] },
    ],
  ])('keeps an incomplete %s draft without grading', (type, answer) => {
    expect(validateDraft(answer, type as QuestionType, options)).toEqual(
      answer,
    );
    expect(validateDraft(null, type as QuestionType, options)).toBeNull();
  });
  it.each([
    [QuestionType.TRUE_FALSE, { answersForTrueFalse: 'false' }],
    [QuestionType.SHORT_ANSWER, { answersForShortAnswer: '', isCorrect: true }],
    [QuestionType.MULTIPLE_CHOICE, { answersForMultipleChoice: [11, '11'] }],
    [
      QuestionType.MATCHING,
      { answersForMatching: [{ leftItemId: 12, rightItemId: 11 }] },
    ],
    [
      QuestionType.MULTIPLE_SHORT_ANSWER,
      { answersForMultipleShortAnswer: [{ orderIndex: 3, content: 'x' }] },
    ],
  ])('rejects a malformed %s draft', (type, answer) => {
    expect(() =>
      validateDraft(answer, type as QuestionType, options),
    ).toThrow();
  });
  it('retains bigint identifiers and rejects impersonation and duplicate map keys', () => {
    const draft = { questionMapId: '9007199254740993', answer: {} };
    const input = {
      revision: 0,
      currentQuestionMapId: '9007199254740993',
      drafts: [draft],
    };
    expect(checkpointId(input.currentQuestionMapId)).toBe(
      input.currentQuestionMapId,
    );
    expect(() => checkpointId(9007199254740992)).toThrow();
    expect(() => checkpointInput({ ...input, userId: 1 })).toThrow();
    expect(() =>
      checkpointInput({ ...input, drafts: [draft, draft] }),
    ).toThrow();
    expect(checkpointHash({ a: 2, b: 1 })).toBe(checkpointHash({ b: 1, a: 2 }));
  });
});

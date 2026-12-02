import { digest } from 'src/admin/question/question-excel.codec';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { minhash } from './minhash';
import { normalizeText } from './normalize';

interface HashQuestion {
  type: QuestionType;
  title: string;
  additionalText?: string | null;
  passage?: string | null;
  answers: {
    content?: string | null;
    isCorrect: boolean;
    orderIndex?: number;
    rightContent?: string | null;
  }[];
}

export function questionHashes(question: HashQuestion) {
  const { type, answers } = question;
  const normalized = answers.map((answer) => normalizeText(answer.content));
  const stem = [question.passage, question.title, question.additionalText].map(
    normalizeText,
  );
  const hasOptions = [
    QuestionType.MULTIPLE_CHOICE,
    QuestionType.MULTIPLE_CHOICE_INPUT,
    QuestionType.MATCHING,
    QuestionType.COMPLETION,
  ].includes(type);
  const options = hasOptions ? normalized : [];
  const bodyHash = digest([type, ...stem, options]);
  let correct: unknown;
  if (type === QuestionType.MATCHING) {
    correct = answers.map((answer) => normalizeText(answer.rightContent));
  } else if (hasOptions || type === QuestionType.TRUE_FALSE) {
    correct = answers.map((answer) => answer.isCorrect);
  } else if (type === QuestionType.MULTIPLE_SHORT_ANSWER) {
    correct = answers
      .map(
        (answer, index) =>
          [Number(answer.orderIndex), normalized[index]] as const,
      )
      .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
  } else {
    correct = [...new Set(normalized.filter(Boolean))].sort();
  }
  const normText = [...stem, ...options].join('');
  return {
    bodyHash,
    fullHash: digest([bodyHash, correct]),
    normText,
    contentSig: minhash(normText),
  };
}

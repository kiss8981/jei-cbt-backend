import { QuestionType } from 'src/common/constants/question-type.enum';

const final = (word: string) => {
  const last = word.at(-1);
  const code = last?.codePointAt(0) ?? 0;
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  if (last && /[㉠-㉻]/u.test(last)) return true;
  return /^[lmnr]$/iu.test(last?.normalize('NFKC') ?? '');
};
const markers = '[㉠-㉻ⓐ-ⓩⒶ-Ⓩ]';
const positions = new RegExp(
  `골라 (빈칸|${markers}(?:[\\s,·~～–-]+${markers})*)에 (각각 )?끌어다 놓으시오\\.(?=\\s*$)`,
  'u',
);

export function rewriteStem(
  stem: string,
  type: QuestionType.MULTIPLE_CHOICE | QuestionType.MATCHING,
) {
  const matching = type === QuestionType.MATCHING;
  let replaced = stem.replace(
    positions,
    (_match, location: string, each?: string) =>
      matching
        ? `골라 ${location}${final(location) ? '과' : '와'} ${each ?? ''}연결하시오.`
        : '고르시오.',
  );
  if (replaced === stem)
    replaced = stem.replace(
      /골라 (차례대로 )?끌어다 놓으시오\.(?=\s*$)/u,
      (_match, ordered?: string) =>
        matching ? `골라 ${ordered ?? ''}연결하시오.` : '고르시오.',
    );
  if (!matching && replaced === stem)
    replaced = stem.replace(
      /펼쳐지는 선택지 중(?:에서)? 고르시오\.(?=\s*$)/u,
      '고르시오.',
    );
  if (!matching && replaced === stem)
    replaced = stem.replace(
      /([\p{L}\d-]+(?: [\p{L}\d-]+)?)[을를] ((?:‘[^’\r\n]+’의 )?적절한 빈칸)에 끌어다 놓으시오\.(?=\s*$)/u,
      (_match, subject: string, slot: string) =>
        `${subject}${final(subject) ? '이' : '가'} 들어갈 ${slot}을 고르시오.`,
    );
  if (!matching && replaced === stem)
    replaced = stem.replace(
      /([가-힣]+)에 (?:‘[^’\r\n]+’ )?스티커를 끌어다 놓으시오\.?(?=\s*$)/u,
      (_match, subject: string) =>
        `${subject}${final(subject) ? '을' : '를'} 고르시오.`,
    );
  return replaced === stem ? null : replaced;
}

export function reviewStem(stem: string, type: QuestionType) {
  if (
    (type !== QuestionType.MATCHING && type !== QuestionType.MULTIPLE_CHOICE) ||
    !/(?:끌어다 놓으시오|펼쳐지는 선택지)/u.test(stem)
  )
    return null;
  const choice = type === QuestionType.MULTIPLE_CHOICE;
  const ending = choice
    ? /(?:스티커를 끌어다 놓으시오|펼쳐지는 선택지 중(?:에서)? 고르시오|끌어다 놓으시오)(?=\.?\s*$)/u
    : /끌어다 놓으시오(?=\.?\s*$)/u;
  const replacement = choice ? '고르시오' : '연결하시오';
  const title = rewriteStem(stem, type) ?? stem.replace(ending, replacement);
  return { replacement, suggestion: title === stem ? null : title };
}

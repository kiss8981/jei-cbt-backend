import { QuestionType } from 'src/common/constants/question-type.enum';
import { reviewStem, rewriteStem } from './stem-rewrite';

const choice = QuestionType.MULTIPLE_CHOICE;
const matching = QuestionType.MATCHING;
it.each([
  [
    matching,
    '㉠~㉢에 들어갈 적절한 내용을 골라 끌어다 놓으시오.',
    '㉠~㉢에 들어갈 적절한 내용을 골라 연결하시오.',
  ],
  [
    matching,
    '알맞은 내용을 <보기>에서 골라 차례대로 끌어다 놓으시오.',
    '알맞은 내용을 <보기>에서 골라 차례대로 연결하시오.',
  ],
  [
    choice,
    '가장 적절한 것을 펼쳐지는 선택지 중 고르시오.',
    '가장 적절한 것을 고르시오.',
  ],
  [
    choice,
    '다음 그림에 대한 설명을 골라 빈칸에 끌어다 놓으시오.',
    '다음 그림에 대한 설명을 고르시오.',
  ],
  [
    matching,
    '적절한 일정을 골라 ㉠, ㉡에 각각 끌어다 놓으시오.',
    '적절한 일정을 골라 ㉠, ㉡과 각각 연결하시오.',
  ],
  [
    choice,
    'P 사원을 ‘친절 사원 순위’의 적절한 빈칸에 끌어다 놓으시오.',
    'P 사원이 들어갈 ‘친절 사원 순위’의 적절한 빈칸을 고르시오.',
  ],
  [
    matching,
    '단계별로 조치할 방법을 <보기>에서 골라 빈칸에 끌어다 놓으시오.',
    '단계별로 조치할 방법을 <보기>에서 골라 빈칸과 연결하시오.',
  ],
  [
    matching,
    '적절한 내용을 골라 ㉠~㉢에 끌어다 놓으시오.',
    '적절한 내용을 골라 ㉠~㉢과 연결하시오.',
  ],
  [
    matching,
    '적절한 안건을 골라 ㉠~㉢에 끌어다 놓으시오.',
    '적절한 안건을 골라 ㉠~㉢과 연결하시오.',
  ],
  [
    choice,
    '빈칸에 쓸 적절한 단어를 펼쳐지는 선택지 중에서 고르시오.',
    '빈칸에 쓸 적절한 단어를 고르시오.',
  ],
  [
    choice,
    '빈칸에 작성할 내용으로 가장 적절한 것을 펼쳐지는 선택지 중 고르시오.',
    '빈칸에 작성할 내용으로 가장 적절한 것을 고르시오.',
  ],
  [
    matching,
    '적절한 내용을 골라 ⓐ~ⓒ에 각각 끌어다 놓으시오.',
    '적절한 내용을 골라 ⓐ~ⓒ와 각각 연결하시오.',
  ],
  [
    matching,
    '<보기>에서 적절한 내용을 골라 ㉠~㉢에 끌어다 놓으시오.',
    '<보기>에서 적절한 내용을 골라 ㉠~㉢과 연결하시오.',
  ],
  [
    choice,
    '선정할 공기 청정기에 ‘히트 상품’ 스티커를 끌어다 놓으시오.',
    '선정할 공기 청정기를 고르시오.',
  ],
  [
    matching,
    '적절한 상품을 골라 ㉠~㉣에 끌어다 놓으시오.',
    '적절한 상품을 골라 ㉠~㉣과 연결하시오.',
  ],
  [choice, '인터넷 쇼핑 검색 조건을 각각 선택하시오.', null],
  [choice, '적절한 것을 골라 끌어다 놓으시오. 추가 설명', null],
] as const)(
  'rewrites only a matching stem suffix (%s, %s)',
  (type, stem, expected) => {
    expect(rewriteStem(stem, type)).toBe(expected);
  },
);

it('offers a literal correction only at the end of the original sentence', () => {
  expect(reviewStem('보기를 끌어다 놓으시오.', matching)).toEqual({
    replacement: '연결하시오',
    suggestion: '보기를 연결하시오.',
  });
  expect(
    reviewStem('보기를 끌어다 놓으시오. 이어지는 조건도 보세요.', choice),
  ).toEqual({ replacement: '고르시오', suggestion: null });
  expect(reviewStem('적절한 것을 고르시오.', choice)).toBeNull();
});

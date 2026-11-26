import { QuestionType } from 'src/common/constants/question-type.enum';
import { questionHashes } from './hashes';
import { gradeSimilarity, SimilarityCandidate } from './similarity.service';

function candidate(
  title: string,
  unitId = 5,
  correct = true,
  imageSig: string[] | null = [],
): SimilarityCandidate {
  const hash = questionHashes({
    type: QuestionType.MULTIPLE_CHOICE,
    title,
    additionalText: '회사에 도착한 견적을 꼼꼼히 검토하세요.',
    answers: [
      { content: '예정 비용', isCorrect: correct },
      { content: '실제 비용', isCorrect: !correct },
    ],
  });
  return { ...hash, questionId: 3, unitId, imageSig };
}
const title =
  '필요한 물품의 배송에 총 14,100원이 사용되었습니다. 계산이 맞는 것은?';

it('grades exact items only from matching hashes plus known image signatures', () => {
  const source = candidate(title);
  expect(gradeSimilarity(source, candidate(title))?.grade).toBe(
    'SAME_UNIT_EXACT',
  );
  expect(gradeSimilarity(source, candidate(title, 6))?.grade).toBe(
    'OTHER_UNIT_EXACT',
  );
  expect(gradeSimilarity(source, candidate(title, 5, false))?.grade).toBe(
    'ANSWER_MISMATCH',
  );
  expect(
    gradeSimilarity(source, candidate(title, 5, true, null)),
  ).toMatchObject({
    grade: 'NEAR',
    notes: expect.arrayContaining(['이미지 비교 불가: 직접 확인']),
  });
});

it('keeps differing numbers and negation out of the exact grades', () => {
  const source = candidate(title);
  expect(
    gradeSimilarity(source, candidate(title.replace('14,100', '14,600'))),
  ).toMatchObject({
    grade: 'NEAR',
    notes: expect.arrayContaining(['숫자 다름']),
  });
  expect(
    gradeSimilarity(source, candidate(title.replace('맞는', '맞지 않은')))
      ?.notes,
  ).toContain('부정 표현 다름');
});

it('marks the same text and answers with different pictures as near', () => {
  const a = candidate(title, 5, true, ['0000000000000000']);
  const b = candidate(title, 5, true, ['ffffffffffffffff']);
  expect(gradeSimilarity(a, b)).toMatchObject({
    grade: 'NEAR',
    notes: ['이미지 다름'],
  });
});

it('preserves a leading decimal when normalizing a title', () => {
  const first = candidate('3.4 L의 물에서 필요한 수량을 구하세요.');
  const second = candidate('8.4 L의 물에서 필요한 수량을 구하세요.');
  expect(first.bodyHash).not.toBe(second.bodyHash);
});

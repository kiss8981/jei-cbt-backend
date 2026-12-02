import { QuestionType } from 'src/common/constants/question-type.enum';
import {
  matchEvidence,
  parseAnswerValue,
  readTableAnswer,
} from './answer-matcher';
import { IRTable } from '../types/document-ir';

it('checks the number in the actual neighboring cell when a combined answer table skips a number', () => {
  const table: IRTable = {
    kind: 'table',
    id: 'b13',
    section: 13,
    rows: 4,
    cols: 8,
    renderAssetId: null,
    cells: [
      { r: 2, c: 6, rowSpan: 1, colSpan: 1, text: '28.', children: [] },
      { r: 2, c: 7, rowSpan: 1, colSpan: 1, text: '①', children: [] },
    ],
  };
  expect(readTableAnswer(table, { r: 2, c: 7 }, '27')).toBeNull();
  expect(readTableAnswer(table, { r: 2, c: 7 }, '28')).toBe('①');
  const values = [
    {
      source: 'ROUND_TABLE' as const,
      label: '회차 표',
      normalized: '1',
      raw: '①',
      ref: null,
    },
  ];
  expect(matchEvidence(values, ['회차 표', '통합표'])).toBe('PARTIAL_MISSING');
  expect(
    matchEvidence(
      [
        ...values,
        {
          source: 'ANSWER_FILE',
          label: '별도 정답지',
          normalized: '3',
          raw: '③',
          ref: null,
        },
      ],
      [],
    ),
  ).toBe('CONFLICT');
  expect(matchEvidence([], [])).toBe('NONE');
});

it.each([
  ['isit(visit)', 'visit', ['isit'], false],
  ['nvitation(Invitation)', 'Invitation', ['nvitation'], false],
  ['이전, 이사', '이전', ['이사'], true],
  ['1,500', '1,500', ['1500'], false],
  [
    '별세(유사정답: 운명, 서거, 타계, 영면 등)',
    '별세',
    ['운명', '서거', '타계', '영면'],
    false,
  ],
  ['㉠: A, ㉡: B', '㉠: A, ㉡: B', [], false],
  ['㉠ A, ⓑ B', '㉠ A, ⓑ B', [], false],
  ['용량: 1,500mL, 총 수량: 2', '용량: 1,500mL, 총 수량: 2', [], false],
])(
  'parses the short answer %s without splitting compound values',
  (raw, text, alternatives, splitByComma) => {
    expect(parseAnswerValue(raw, QuestionType.SHORT_ANSWER)).toMatchObject({
      text,
      alternatives,
      splitByComma,
    });
  },
);

it('keeps comma separation for multiple-choice indexes', () => {
  expect(
    parseAnswerValue('①, ③', QuestionType.MULTIPLE_CHOICE).indexes,
  ).toEqual([1, 3]);
});

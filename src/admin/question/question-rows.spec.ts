import { QuestionType } from 'src/common/constants/question-type.enum';
import type { Question } from 'src/entities/question.entity';
import { buildQuestionRows, passagePreview } from './question-rows';

const question = (
  id: number,
  groupId: number | null,
  groupOrder: number | null,
): Question =>
  ({
    id,
    title: `문제 ${id}`,
    type: QuestionType.MULTIPLE_CHOICE,
    unitId: 1,
    createdAt: new Date('2026-11-26T00:00:00Z'),
    groupId,
    groupOrder,
    sourceImportJobId: 2,
    sourceLabel: 'a.hwpx / 1회차 문제해결',
    sourceNumber: String(id),
    group: groupId
      ? {
          id: groupId,
          title: '21~24번',
          passage:
            '[21~24번 문항] 서로 연관된 세트 문항입니다.\n팀장 : 회의 자료를 준비해 주세요.',
        }
      : null,
  }) as unknown as Question;

describe('buildQuestionRows', () => {
  it('keeps row order, puts every set member in order and marks matched members', () => {
    const rows = buildQuestionRows(
      [
        { key: 'g6', groupId: 6, questionId: 12 },
        { key: 'q5', groupId: null, questionId: 5 },
      ],
      [
        question(5, null, null),
        question(13, 6, 2),
        question(12, 6, 1),
        question(14, 6, 4),
      ],
      new Set([13]),
      new Map([[1, '문제해결']]),
    );
    expect(rows.map((row) => row.key)).toEqual(['g6', 'q5']);
    expect(rows[0].group).toEqual({
      id: 6,
      title: '21~24번',
      passagePreview: '팀장 : 회의 자료를 준비해 주세요.',
      questionCount: 3,
    });
    expect(
      rows[0].questions.map((item) => [item.id, item.groupOrder, item.matched]),
    ).toEqual([
      [12, 1, false],
      [13, 2, true],
      [14, 4, false],
    ]);
    expect(rows[1]).toMatchObject({
      group: null,
      questions: [{ id: 5, matched: true, unitName: '문제해결' }],
    });
  });

  it('shortens long passages', () => {
    expect(passagePreview('가'.repeat(100))).toBe(`${'가'.repeat(80)}…`);
    expect(passagePreview(null)).toBeNull();
  });
});

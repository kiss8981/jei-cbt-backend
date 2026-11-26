import type { Question } from 'src/entities/question.entity';
import type {
  QuestionListRowAdminDto,
  QuestionListRowQuestionAdminDto,
} from 'src/dtos/admin/question/get-question-list.admin.dto';
import { removeSetHeadings } from '../question-import/assemble/group-passage';

const PREVIEW_LENGTH = 80;

/** 목록에 보일 공통 지문 앞부분(원본 머리말 줄은 뺀다). */
export function passagePreview(passage: string | null | undefined) {
  const text = removeSetHeadings(passage ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!text) return null;
  return text.length > PREVIEW_LENGTH
    ? `${text.slice(0, PREVIEW_LENGTH)}…`
    : text;
}

/**
 * 조회한 줄 순서대로 문제를 묶는다. 세트 줄에는 구성원 전체를 순번대로 담는다.
 */
export function buildQuestionRows(
  rows: { key: string; groupId: number | null; questionId: number }[],
  questions: Question[],
  matchedIds: Set<number>,
  unitNames: Map<number, string>,
): QuestionListRowAdminDto[] {
  const toDto = (question: Question): QuestionListRowQuestionAdminDto => ({
    id: Number(question.id),
    title: question.title,
    type: question.type,
    unitId: Number(question.unitId),
    unitName: unitNames.get(Number(question.unitId)) ?? '',
    createdAt: question.createdAt,
    groupId: question.groupId == null ? null : Number(question.groupId),
    groupOrder: question.groupOrder ?? null,
    sourceImportJobId:
      question.sourceImportJobId == null
        ? null
        : Number(question.sourceImportJobId),
    sourceLabel: question.sourceLabel ?? null,
    sourceNumber: question.sourceNumber ?? null,
    matched: question.groupId == null || matchedIds.has(Number(question.id)),
  });
  return rows.flatMap((row): QuestionListRowAdminDto[] => {
    if (row.groupId == null) {
      const question = questions.find(
        (candidate) => Number(candidate.id) === row.questionId,
      );
      return question
        ? [{ key: row.key, group: null, questions: [toDto(question)] }]
        : [];
    }
    const members = questions
      .filter((candidate) => Number(candidate.groupId) === row.groupId)
      .sort(
        (a, b) =>
          (a.groupOrder ?? Number.MAX_SAFE_INTEGER) -
            (b.groupOrder ?? Number.MAX_SAFE_INTEGER) ||
          Number(a.id) - Number(b.id),
      );
    if (!members.length) return [];
    const group = members[0].group;
    return [
      {
        key: row.key,
        group: {
          id: row.groupId,
          title: group?.title ?? null,
          passagePreview: passagePreview(group?.passage),
          questionCount: members.length,
        },
        questions: members.map(toDto),
      },
    ];
  });
}

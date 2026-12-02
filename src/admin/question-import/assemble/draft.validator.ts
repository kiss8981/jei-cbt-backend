import { parseAnswerValue } from './answer-matcher';
import { validateBlanks } from 'src/admin/question/question-excel.codec';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { AnswerStatus, ImportDraft, ImportIssue } from '../types/import-draft';

interface DraftStatus {
  answerStatus: AnswerStatus;
  unitResolved: boolean;
  hasAsset: (id: number) => boolean;
  groupAssets?: number[];
  blocked?: boolean;
  sourceAnswers?: string[];
}

const errors: Record<string, string> = {
  TITLE_EMPTY: '발문을 입력해 주세요.',
  CHOICES_TOO_FEW: '선다형에는 보기가 두 개 이상 필요합니다.',
  CHOICE_EMPTY: '보기나 정답의 내용을 입력해 주세요.',
  ANSWER_UNCONFIRMED: '정답 근거를 확인하고 정답을 확정해 주세요.',
  ANSWER_OUT_OF_RANGE: '문항 유형에 맞는 정답을 지정해 주세요.',
  BLANK_MISMATCH: '발문의 빈칸 번호와 정답의 순서를 맞춰 주세요.',
  UNIT_UNRESOLVED: '능력단위를 지정해 주세요.',
  ASSET_MISSING: '확인할 수 없는 그림이 있습니다.',
  DUPLICATE_BLOCKED: '같은 능력단위에 동일한 문제가 있습니다.',
};

export const validationCodes = new Set(Object.keys(errors));

export function validateImportDraft(
  draft: ImportDraft,
  state: DraftStatus,
): ImportIssue[] {
  const issues: ImportIssue[] = [];
  const add = (code: string, field?: string) =>
    issues.push({ code, field, severity: 'error', message: errors[code] });
  const type = draft.type;
  const choice =
    type === QuestionType.MULTIPLE_CHOICE ||
    type === QuestionType.MULTIPLE_CHOICE_INPUT;
  if (!draft.title.trim()) add('TITLE_EMPTY', 'title');
  if (choice && draft.answers.length < 2) add('CHOICES_TOO_FEW', 'answers');
  if (
    type !== QuestionType.TRUE_FALSE &&
    draft.answers.some(
      (answer) =>
        !answer.content.trim() ||
        (type === QuestionType.MATCHING && !answer.rightContent?.trim()),
    )
  )
    add('CHOICE_EMPTY', 'answers');
  if (['CONFLICT', 'NONE'].includes(state.answerStatus))
    add('ANSWER_UNCONFIRMED', 'answers');
  const outOfRange =
    choice &&
    state.answerStatus !== 'MANUAL' &&
    state.sourceAnswers?.some((raw) =>
      parseAnswerValue(raw, type).indexes.some(
        (index) => index < 1 || index > draft.answers.length,
      ),
    );
  if (
    outOfRange ||
    (choice && !draft.answers.some((answer) => answer.isCorrect)) ||
    ((type === QuestionType.INTERVIEW || type === QuestionType.TRUE_FALSE) &&
      draft.answers.length !== 1) ||
    ((type === QuestionType.SHORT_ANSWER ||
      type === QuestionType.MULTIPLE_SHORT_ANSWER ||
      type === QuestionType.MATCHING) &&
      !draft.answers.length)
  )
    add('ANSWER_OUT_OF_RANGE', 'answers');
  if (type === QuestionType.MULTIPLE_SHORT_ANSWER) {
    try {
      validateBlanks(
        draft.title,
        draft.answers.map((answer) => answer.orderIndex),
      );
    } catch {
      add('BLANK_MISMATCH', 'answers');
    }
  }
  if (!state.unitResolved) add('UNIT_UNRESOLVED', 'unit');
  const assets = [
    ...draft.photoAssetIds,
    ...(state.groupAssets ?? []),
    ...draft.answers.flatMap((answer) =>
      answer.assetId == null ? [] : [answer.assetId],
    ),
  ];
  if (assets.some((asset) => !state.hasAsset(asset)))
    add('ASSET_MISSING', 'photos');
  if (state.blocked) add('DUPLICATE_BLOCKED');
  return issues;
}

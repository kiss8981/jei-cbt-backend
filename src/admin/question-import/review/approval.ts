import { digest } from 'src/admin/question/question-excel.codec';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { unitFrom } from '../similarity/similarity.service';
import { ImportDraft } from '../types/import-draft';

export function approvalHash(
  item: QuestionImportItem,
  section: QuestionImportSection,
  group?: QuestionImportGroup,
  liveVersion = 1,
) {
  const unit = unitFrom(item, section);
  const draft = item.draft;
  return digest([
    draft.type,
    draft.title,
    draft.explanation,
    draft.additionalText,
    draft.photoAssetIds,
    draft.answers.map((answer) => [
      answer.content,
      answer.isCorrect,
      answer.orderIndex,
      answer.rightContent ?? null,
      answer.assetId ?? null,
    ]),
    unit.id,
    unit.newName,
    item.groupId == null ? null : Number(item.groupId),
    item.groupOrder ?? null,
    group?.version ?? null,
    group ? liveVersion : null,
  ]);
}

export function assertApprovable(
  item: QuestionImportItem,
  section: QuestionImportSection,
) {
  const unit = unitFrom(item, section);
  if (
    item.support !== 'SUPPORTED' ||
    !item.draft ||
    ['CONFLICT', 'NONE'].includes(item.answerStatus) ||
    item.issues.some((issue) => issue.severity === 'error') ||
    (!unit.id && !unit.newName) ||
    item.duplicates.some((match) => match.grade === 'SAME_UNIT_EXACT') ||
    (item.duplicates.some((match) =>
      ['OTHER_UNIT_EXACT', 'ANSWER_MISMATCH', 'NEAR'].includes(match.grade),
    ) &&
      item.duplicateDecision !== 'REGISTER')
  ) {
    throw new CustomHttpException(ErrorCodes.IMPORT_ITEM_NOT_APPROVABLE);
  }
}

export function invalidateApproval(item: QuestionImportItem) {
  if (item.reviewStatus !== 'APPROVED') return;
  item.reviewStatus = 'PENDING';
  item.approvedSnapshotHash = null;
  if (!item.issues.some((issue) => issue.code === 'APPROVAL_RESET'))
    item.issues.push({
      code: 'APPROVAL_RESET',
      severity: 'info',
      message: '내용이 바뀌어 다시 승인해야 합니다.',
    });
}

export function correctAnswers(draft: ImportDraft) {
  return draft.answers
    .filter((answer) => draft.type === 'TRUE_FALSE' || answer.isCorrect)
    .map((answer) => [
      answer.content,
      answer.isCorrect,
      answer.orderIndex,
      answer.rightContent ?? null,
    ]);
}

export function assertReviewedGroupVersion(
  groupId: number | null | undefined,
  liveVersion?: number,
  seenVersion?: number,
) {
  if (
    groupId != null &&
    (liveVersion == null || (seenVersion ?? 1) !== liveVersion)
  )
    throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);
}

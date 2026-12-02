import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionType } from 'src/common/constants/question-type.enum';
import {
  assertReviewedGroupVersion,
  assertApprovable,
  approvalHash,
  invalidateApproval,
} from './approval';

const base = {
  id: 3,
  draft: {
    title: '제목',
    type: QuestionType.TRUE_FALSE,
    answers: [{ content: '', isCorrect: true, orderIndex: 1 }],
    additionalText: null,
    explanation: null,
    photoAssetIds: [],
  },
  support: 'SUPPORTED',
  answerStatus: 'SINGLE',
  duplicateDecision: 'NONE',
  issues: [],
  duplicates: [],
  reviewStatus: 'APPROVED',
} as QuestionImportItem;
const section = { id: 20, unitId: 2 } as QuestionImportSection;
it('blocks unconfirmed answers and mandatory duplicate decisions', () => {
  expect(() =>
    assertApprovable({ ...base, answerStatus: 'CONFLICT' }, section),
  ).toThrow();
  expect(() =>
    assertApprovable(
      { ...base, duplicates: [{ grade: 'NEAR', score: 0.9, notes: [] }] },
      section,
    ),
  ).toThrow();
  expect(() => assertApprovable(base, section)).not.toThrow();
});
it('invalidates approvals after edits and includes unit and group versions in the snapshot', () => {
  const group = { version: 1 } as QuestionImportGroup;
  const item = { ...base };
  expect(approvalHash(item, section, group)).not.toBe(
    approvalHash(item, { ...section, unitId: 4 }, group),
  );
  expect(approvalHash(item, section, group)).not.toBe(
    approvalHash(item, section, { ...group, version: 2 }),
  );
  invalidateApproval(item);
  expect(item).toMatchObject({
    reviewStatus: 'PENDING',
    approvedSnapshotHash: null,
  });
  expect(item.issues.map((issue) => issue.code)).toContain('APPROVAL_RESET');
});

it('requires the reviewer to have seen a modified operational group version', () => {
  expect(() => assertReviewedGroupVersion(10, 2, 1)).toThrow(
    '세트가 다른 곳에서',
  );
  expect(() => assertReviewedGroupVersion(10, 2)).toThrow('세트가 다른 곳에서');
  expect(() => assertReviewedGroupVersion(10, 2, 2)).not.toThrow();
  expect(() => assertReviewedGroupVersion(10, 1)).not.toThrow();
});

import { EntityManager } from 'typeorm';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportSimilarityService } from './similarity.service';

it('unblocks a later draft as soon as its earlier matching draft is excluded', async () => {
  const draft = {
    type: QuestionType.MULTIPLE_CHOICE as const,
    title: '결과를 계산하세요.',
    additionalText: null,
    explanation: null,
    answers: [
      { content: '열', orderIndex: 1, isCorrect: true },
      { content: '스물', orderIndex: 2, isCorrect: false },
    ],
    photoAssetIds: [],
  };
  const first = {
    id: 1,
    jobId: 1,
    sectionId: 1,
    orderIndex: 1,
    draft,
    support: 'SUPPORTED',
    reviewStatus: 'PENDING',
    answerStatus: 'SINGLE',
    issues: [],
    duplicates: [],
    version: 1,
  } as QuestionImportItem;
  const next = {
    ...first,
    id: 2,
    orderIndex: 2,
    issues: [{ code: 'DUPLICATE_BLOCKED', severity: 'error', message: '중복' }],
    duplicates: [{ grade: 'SAME_UNIT_EXACT', itemId: 1, score: 1, notes: [] }],
  } as QuestionImportItem;
  const old = structuredClone(first);
  first.reviewStatus = 'EXCLUDED';
  const section = { id: 1, unitId: 2 } as QuestionImportSection;
  const repo = {
    findBy: async (entity: unknown) =>
      entity === QuestionImportSection ? [section] : [],
    find: async (entity: unknown) =>
      entity === QuestionImportItem ? [first, next] : [],
    save: async (_entity: unknown, row: unknown) => row,
  } as unknown as EntityManager;
  await new QuestionImportSimilarityService().refresh(repo, 1, first, old);
  expect(next.duplicates).toEqual([]);
  expect(next.issues.map((issue) => issue.code)).not.toContain(
    'DUPLICATE_BLOCKED',
  );
});

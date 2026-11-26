import { EntityManager } from 'typeorm';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { AdminQuestionImportReviewService } from './admin.question-import-review.service';
import { AdminQuestionImportService } from './admin.question-import.service';
import { ImportExtractionService } from './extract/import-extraction.service';
import { ImportReviewAssetsService } from './review/import-review-assets.service';
import { QuestionImportSimilarityService } from './similarity/similarity.service';

const draft = {
  title: '테스트 문제',
  type: QuestionType.SHORT_ANSWER as const,
  additionalText: null,
  explanation: null,
  photoAssetIds: [],
  answers: [],
};
const section = Object.assign(new QuestionImportSection(), {
  id: 1,
  jobId: 1,
  label: '테스트',
  unitId: null,
});
function item(
  id: number,
  reviewStatus: QuestionImportItem['reviewStatus'],
  support: QuestionImportItem['support'] = 'SUPPORTED',
) {
  return Object.assign(new QuestionImportItem(), {
    id,
    jobId: 1,
    sectionId: 1,
    groupId: null,
    draft,
    sourceRef: {},
    sourceNumber: String(id),
    titlePreview: draft.title,
    reviewStatus,
    support,
    issues: [],
    duplicates: [],
    confidence: 0.95,
    answerStatus: 'AGREED',
  });
}
const items = [
  item(1, 'PENDING'),
  item(2, 'HELD'),
  item(3, 'PENDING', 'UNSUPPORTED'),
  item(4, 'PENDING'),
  item(5, 'APPROVED'),
  item(6, 'REGISTERED'),
  item(7, 'EXCLUDED'),
];
const service = new AdminQuestionImportReviewService(
  {
    find: async () => items,
    findBy: async () => [section],
    findOneBy: async (_entity: unknown, where: { id: number }) =>
      items.find((entry) => entry.id === where.id),
    findOneByOrFail: async () => section,
  } as unknown as EntityManager,
  {
    getJob: async () => ({
      status: 'REVIEW_READY',
      expiresAt: new Date(Date.now() + 5000),
    }),
  } as unknown as AdminQuestionImportService,
  { read: async () => null } as unknown as ImportExtractionService,
  null,
  null,
);

it('undoes quick answer selection without resolving the previous answer conflict', async () => {
  const original = item(1, 'PENDING');
  Object.assign(original, {
    version: 1,
    edited: false,
    answerStatus: 'CONFLICT',
    answerEvidence: [],
  });
  const manager = {
    transaction: (run: (active: EntityManager) => Promise<void>) =>
      run(manager as unknown as EntityManager),
    findOneBy: async () => original,
    save: async () => original,
    update: async () => undefined,
  } as unknown as EntityManager;
  const review = new AdminQuestionImportReviewService(
    manager,
    {
      getJob: async () => ({
        status: 'REVIEW_READY',
        expiresAt: new Date(Date.now() + 5000),
      }),
    } as unknown as AdminQuestionImportService,
    null,
    {
      refresh: async () => undefined,
    } as unknown as QuestionImportSimilarityService,
    {
      ensureReady: async () => undefined,
    } as unknown as ImportReviewAssetsService,
  );
  jest.spyOn(review, 'detail').mockResolvedValue(null);
  await review.save(1, 1, 7, {
    version: 1,
    draft: {
      ...draft,
      answers: [{ content: '새 답', orderIndex: 1, isCorrect: true }],
    },
    confirmAnswer: true,
  });
  expect(original).toMatchObject({ answerStatus: 'MANUAL', version: 2 });
  await expect(
    review.save(1, 1, 8, { version: 2, draft, undoAnswer: true }),
  ).rejects.toThrow();
  await review.save(1, 1, 7, { version: 2, draft, undoAnswer: true });
  expect(original).toMatchObject({
    draft,
    answerStatus: 'CONFLICT',
    answerEvidence: [],
    edited: false,
    version: 3,
  });
});

it.each([
  ['todo', [1, 4]],
  ['later', [2]],
  ['done', [5, 6]],
  ['skipped', [3, 7]],
])(
  'filters the %s bucket and keeps whole-job counts',
  async (bucket, expected) => {
    const result = await service.list(1, { bucket });
    expect(result.items.map(({ id }) => id)).toEqual(expected);
    expect(result.counts).toMatchObject({
      PENDING: 3,
      clean: 2,
      todo: 2,
      todoClean: 2,
      later: 1,
      waiting: 1,
      registered: 1,
      done: 2,
      skipped: 2,
      supportedTotal: 6,
    });
  },
);

it('navigates the selected bucket in document order without changing legacy navigation', async () => {
  await expect(
    Reflect.apply(service.detail, service, [1, 4, false, 'todo']),
  ).resolves.toMatchObject({
    prevId: 1,
    nextId: null,
    position: { index: 2, total: 2 },
  });
  await expect(service.detail(1, 4)).resolves.toMatchObject({
    prevId: 3,
    nextId: 5,
  });
});

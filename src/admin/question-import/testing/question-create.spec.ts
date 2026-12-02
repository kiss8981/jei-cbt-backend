import { EntityManager } from 'typeorm';
import { AdminQuestionService } from 'src/admin/question/admin.question.service';
import { AdminUploadService } from 'src/admin/upload/admin.upload.service';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { Answer } from 'src/entities/answer.entity';
import { Question } from 'src/entities/question.entity';
import { AnswerRepository } from 'src/repositories/answer.repository';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { QuestionRepository } from 'src/repositories/question.repository';
import { UnitRepository } from 'src/repositories/unit.repository';

it('inserts reordered choices with their correctness and maps the same slots to persisted IDs', async () => {
  const inserted: Partial<Answer>[] = [];
  const manager = {
    findOneOrFail: async () => ({ id: 1 }),
    findOneBy: async (entity: unknown) =>
      entity === Question
        ? {
            id: 1,
            unitId: 1,
            type: QuestionType.MULTIPLE_CHOICE,
            title: '그림을 고르세요.',
          }
        : null,
    find: async () => inserted,
    count: async () => 0,
    upsert: async () => undefined,
  } as unknown as EntityManager;
  const service = new AdminQuestionService(
    {
      create: async (question: Partial<Question>) => ({ ...question, id: 1 }),
    } as QuestionRepository,
    {
      create: async (answer: Partial<Answer>) => {
        inserted.push(answer);
        return { ...answer, id: 20 + inserted.length };
      },
    } as AnswerRepository,
    {} as UnitRepository,
    manager,
    {} as PhotoMapRepository,
    {} as AdminUploadService,
  );
  const choices = [
    { content: '②', isCorrect: false, assetId: 13 },
    { content: '①', isCorrect: true, assetId: 7 },
  ];
  const result = await service.createWithManager(
    {
      unitId: 1,
      title: '그림을 고르세요.',
      type: QuestionType.MULTIPLE_CHOICE,
      answersForMultipleChoice: choices,
    },
    manager,
  );
  expect(inserted).toEqual([
    { questionId: 1, content: '②', isCorrect: false, orderIndex: 1 },
    { questionId: 1, content: '①', isCorrect: true, orderIndex: 2 },
  ]);
  expect(
    result.answerIds.map((answerId, index) => [
      answerId,
      choices[index].assetId,
    ]),
  ).toEqual([
    [21, 13],
    [22, 7],
  ]);
});

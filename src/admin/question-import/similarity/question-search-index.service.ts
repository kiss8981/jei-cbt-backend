import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { Answer } from 'src/entities/answer.entity';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { QuestionGroup } from 'src/entities/question-group.entity';
import { QuestionSearchIndex } from 'src/entities/question-search-index.entity';
import { Question } from 'src/entities/question.entity';
import { Unit } from 'src/entities/unit.entity';
import { questionHashes } from './hashes';

export const QUESTION_INDEX_VERSION = 1;

export async function upsertQuestionSearchIndex(
  manager: EntityManager,
  questionId: number,
  imageSig?: string[] | null,
) {
  const question = await manager.findOneBy(Question, { id: questionId });
  if (!question) return;
  const answers = await manager.find(Answer, {
    where: { questionId },
    order: { id: 'ASC' },
  });
  const indexedAnswers =
    question.type === QuestionType.MATCHING
      ? answers
          .filter((answer) => answer.pairingAnswerId == null)
          .map((answer) => ({
            ...answer,
            rightContent: answers.find(
              (candidate) =>
                String(candidate.pairingAnswerId) === String(answer.id),
            )?.content,
          }))
      : answers;
  const group =
    question.groupId == null
      ? null
      : await manager.findOneBy(QuestionGroup, { id: question.groupId });
  if (imageSig === undefined) {
    const existing = await manager.findOneBy(QuestionSearchIndex, {
      questionId,
    });
    imageSig = existing?.imageSig ?? null;
  }
  if (imageSig === null) {
    const photos = await manager.count(PhotoMap, {
      where: [
        { questionId },
        ...(answers.length
          ? [{ answerId: In(answers.map((answer) => answer.id)) }]
          : []),
        ...(group ? [{ questionGroupId: group.id }] : []),
      ],
    });
    imageSig = photos ? null : [];
  }
  await manager.upsert(
    QuestionSearchIndex,
    {
      questionId,
      unitId: question.unitId,
      ...questionHashes({
        ...question,
        passage: group?.passage,
        answers: indexedAnswers,
      }),
      imageSig,
      indexVersion: QUESTION_INDEX_VERSION,
    },
    ['questionId'],
  );
}

@Injectable()
export class QuestionSearchIndexService {
  private readonly logger = new Logger(QuestionSearchIndexService.name);
  private queued = true;
  private working = false;

  constructor(@InjectEntityManager() private readonly manager: EntityManager) {}

  request() {
    this.queued = true;
    return { queued: true };
  }

  @Cron('*/15 * * * * *')
  async fillBatch() {
    if (!this.queued || this.working) return;
    this.working = true;
    this.queued = false;
    try {
      const batch = await this.manager
        .createQueryBuilder(Question, 'q')
        .leftJoin(QuestionSearchIndex, 'search', 'search.questionId = q.id')
        .where(
          '(search.questionId IS NULL OR search.indexVersion <> :version)',
          { version: QUESTION_INDEX_VERSION },
        )
        .orderBy('q.id', 'ASC')
        .take(500)
        .getMany();
      if (!batch.length) return;
      this.queued = true;
      const unitIds = [
        ...new Set(batch.map((question) => Number(question.unitId))),
      ].sort((a, b) => a - b);
      await this.manager.transaction(async (manager) => {
        await manager.find(Unit, {
          where: { id: In(unitIds) },
          order: { id: 'ASC' },
          lock: { mode: 'pessimistic_write' },
        });
        for (const question of batch)
          await upsertQuestionSearchIndex(manager, question.id);
      });
    } catch {
      this.queued = true;
      this.logger.warn(
        '문제 검색 색인을 채우지 못했습니다. 다음 주기에 다시 시도합니다.',
      );
    } finally {
      this.working = false;
    }
  }
}

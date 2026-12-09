import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QuestionSessionMap } from 'src/entities/question-session-map.entity';
import { EntityManager, Repository } from 'typeorm';

@Injectable()
export class QuestionSessionMapRepository {
  constructor(
    @InjectRepository(QuestionSessionMap)
    private readonly questionSessionMapRepository: Repository<QuestionSessionMap>,
  ) {}
  async create(
    sessionMap: Partial<QuestionSessionMap>,
    entityManager?: EntityManager,
  ) {
    const newSession = this.questionSessionMapRepository.create(sessionMap);
    return entityManager
      ? entityManager.save(newSession)
      : this.questionSessionMapRepository.save(newSession);
  }

  async createMany(
    sessionMaps: Partial<QuestionSessionMap>[],
    entityManager?: EntityManager,
  ) {
    const newSessions = this.questionSessionMapRepository.create(sessionMaps);
    return entityManager
      ? entityManager.save(newSessions)
      : this.questionSessionMapRepository.save(newSessions);
  }

  async countBySessionId(sessionId: number) {
    return this.questionSessionMapRepository.count({
      where: { questionSessionId: sessionId },
    });
  }

  async getAnswerSheetItems(sessionId: number) {
    const rows = await this.questionSessionMapRepository
      .createQueryBuilder('qsm')
      .innerJoin('qsm.question', 'question', 'question.deletedAt IS NULL')
      .select('CAST(qsm.id AS CHAR)', 'questionMapId')
      .addSelect('qsm.answeredAt IS NOT NULL', 'answered')
      .where('qsm.questionSessionId = :sessionId', { sessionId })
      .orderBy('qsm.id', 'ASC')
      .getRawMany<{ questionMapId: string; answered: number | string }>();

    return rows.map(({ questionMapId, answered }) => ({
      questionMapId,
      answered: Number(answered) === 1,
    }));
  }

  async getNextQuestionBySessionId(
    sessionId: number,
    currentQuestionMapId?: number,
  ) {
    const baseQuery = this.questionSessionMapRepository
      .createQueryBuilder('qsm')
      .addSelect('qsm.draftAnswer')
      .innerJoinAndSelect(
        'qsm.question',
        'question',
        'question.deletedAt IS NULL',
      )
      .where('qsm.questionSessionId = :sessionId', { sessionId });

    const totalQuestionCount = await baseQuery.getCount();

    if (currentQuestionMapId) {
      baseQuery.andWhere('qsm.id > :currentQuestionMapId', {
        currentQuestionMapId,
      });
    }

    const remainingCount = await baseQuery.getCount();

    const nextQuestion = await baseQuery
      .orderBy('qsm.id', 'ASC')
      .limit(1)
      .getOne();

    if (nextQuestion) {
      await this.questionSessionMapRepository.update(
        { id: nextQuestion.id },
        { isOpened: true },
      );
    }

    return {
      nextQuestion,
      hasMore: remainingCount > 1,
      nextQuestionCount: remainingCount - 1,
      totalQuestionCount,
    };
  }

  async getPreviousQuestionBySessionId(
    sessionId: number,
    currentQuestionMapId: number,
  ) {
    const baseQuery = this.questionSessionMapRepository
      .createQueryBuilder('qsm')
      .innerJoinAndSelect(
        'qsm.question',
        'question',
        'question.deletedAt IS NULL',
      )
      .where('qsm.questionSessionId = :sessionId', { sessionId });

    const totalQuestionCount = await baseQuery.getCount();

    if (currentQuestionMapId) {
      baseQuery.andWhere('qsm.id < :currentQuestionMapId', {
        currentQuestionMapId,
      });
    }

    const remainingCount = await baseQuery.getCount();
    const previousQuestion = await baseQuery
      .orderBy('qsm.id', 'DESC')
      .limit(1)
      .getOne();

    return {
      previousQuestion,
      hasMore: remainingCount > 1,
      previousQuestionCount: remainingCount - 1,
      totalQuestionCount,
    };
  }

  async getLastOpenedQuestionBySessionId(sessionId: number) {
    const lastOpenedQuestion = await this.questionSessionMapRepository
      .createQueryBuilder('qsm')
      .innerJoinAndSelect(
        'qsm.question',
        'question',
        'question.deletedAt IS NULL',
      )
      .where('qsm.questionSessionId = :sessionId', { sessionId })
      .andWhere('question.deletedAt IS NULL')
      .andWhere('qsm.isOpened = true')
      .orderBy('qsm.id', 'DESC')
      .limit(1)
      .getOne();

    return lastOpenedQuestion;
  }

  async getQuestionIdsBySessionId(sessionId: number) {
    const sessionMaps = await this.questionSessionMapRepository
      .createQueryBuilder('qsm')
      .innerJoin('qsm.question', 'question', 'question.deletedAt IS NULL')
      .where('qsm.questionSessionId = :sessionId', { sessionId })
      .select(['qsm.questionId'])
      .getMany();
    return sessionMaps.map((map) => map.questionId);
  }

  async countPreviousAndNextBySessionId(
    sessionId: number,
    questionMapId: number,
  ) {
    const active = () =>
      this.questionSessionMapRepository
        .createQueryBuilder('qsm')
        .innerJoin('qsm.question', 'question', 'question.deletedAt IS NULL')
        .where('qsm.questionSessionId = :sessionId', { sessionId });
    const [previousQuestionCount, nextQuestionCount, totalQuestionCount] =
      await Promise.all([
        active()
          .andWhere('qsm.id < :questionMapId', { questionMapId })
          .getCount(),
        active()
          .andWhere('qsm.id > :questionMapId', { questionMapId })
          .getCount(),
        active().getCount(),
      ]);

    return {
      previousQuestionCount,
      nextQuestionCount,
      totalQuestionCount,
    };
  }

  async findById(id: number) {
    return this.questionSessionMapRepository.findOne({ where: { id } });
  }

  async updateById(id: number, updateData: Partial<QuestionSessionMap>) {
    return this.questionSessionMapRepository.update({ id }, updateData);
  }

  async findBySessionId(sessionId: number) {
    return this.questionSessionMapRepository.find({
      where: { questionSessionId: sessionId },
    });
  }

  /**
   * 세션별 문제 수·푼 문제 수·맞은 문제 수.
   * 학생 결과 화면(getSessionResult)과 같은 기준이다: 전체 문제 수를 분모로 하고, 안 푼 문제는 맞은 것으로 치지 않는다.
   */
  async getScoresBySessionIds(sessionIds: number[]) {
    if (sessionIds.length === 0) return [];
    const rows = await this.questionSessionMapRepository
      .createQueryBuilder('qsm')
      .select('qsm.questionSessionId', 'sessionId')
      .addSelect('COUNT(*)', 'totalQuestions')
      .addSelect(
        'SUM(CASE WHEN qsm.answeredAt IS NOT NULL THEN 1 ELSE 0 END)',
        'answeredQuestions',
      )
      .addSelect(
        'SUM(CASE WHEN qsm.isCorrect = true THEN 1 ELSE 0 END)',
        'correctAnswers',
      )
      .where('qsm.questionSessionId IN (:...sessionIds)', { sessionIds })
      .groupBy('qsm.questionSessionId')
      .getRawMany<{
        sessionId: string;
        totalQuestions: string;
        answeredQuestions: string;
        correctAnswers: string;
      }>();

    // MySQL은 COUNT/SUM과 bigint를 문자열로 돌려주므로 숫자로 바꾼다.
    return rows.map((row) => ({
      sessionId: Number(row.sessionId),
      totalQuestions: Number(row.totalQuestions),
      answeredQuestions: Number(row.answeredQuestions),
      correctAnswers: Number(row.correctAnswers),
    }));
  }
}

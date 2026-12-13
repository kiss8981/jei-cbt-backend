import { QuestionSession } from 'src/entities/question-session.entity';
import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { QuestionSessionSegment } from 'src/entities/question-session-segment.entity';
import { QuestionSessionRepository } from 'src/repositories/question-session.repository';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { QuestionSessionSegmentRepository } from 'src/repositories/question-session-segment.repository';
import { plainToInstance } from 'class-transformer';
import { GetQuestionSessionElapsedMsAppDto } from 'src/dtos/app/question/get-question-session-elapsed-ms.app.dto';
import { Cron } from '@nestjs/schedule';

@Injectable()
export class AppQuestionSessionSegmentService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly sessionRepository: QuestionSessionRepository,
    private readonly sessionSegmentRepository: QuestionSessionSegmentRepository,
  ) {}

  private legacy<T>(
    userId: number,
    sessionId: number,
    action: (segments: QuestionSessionSegmentRepository) => Promise<T>,
  ) {
    return this.manager.transaction(async (tx) => {
      const session = await tx
        .createQueryBuilder(QuestionSession, 's')
        .addSelect('s.checkpoint')
        .where('s.id = :sessionId AND s.userId = :userId', {
          sessionId,
          userId,
        })
        .setLock('pessimistic_write')
        .getOne();
      if (!session)
        throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_NOT_FOUND);
      if (session.checkpoint)
        throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_CONFLICT);
      return action(
        new QuestionSessionSegmentRepository(
          tx.getRepository(QuestionSessionSegment),
        ),
      );
    });
  }

  start(userId: number, sessionId: number) {
    return this.legacy(userId, sessionId, async (segments) => {
      await segments.stop(sessionId);
      return segments.start(sessionId);
    });
  }

  stop(userId: number, sessionId: number) {
    return this.legacy(userId, sessionId, async (segments) => {
      const stopped = await segments.stop(sessionId);
      if (!stopped)
        throw new CustomHttpException(
          ErrorCodes.QUESTION_SESSION_SEGMENT_NOT_FOUND,
        );
      return stopped;
    });
  }

  async getElapsedMs(userId: number, sessionId: number) {
    const session = await this.sessionRepository.findOneById(sessionId);
    if (!session || session.userId != userId) {
      throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_NOT_FOUND);
    }

    const elapsedMs =
      await this.sessionSegmentRepository.getElapsedMs(sessionId);

    return plainToInstance(
      GetQuestionSessionElapsedMsAppDto,
      {
        elapsedMs,
        sessionId: Number(sessionId),
      },
      {
        excludeExtraneousValues: true,
      },
    );
  }

  pollSession(userId: number, sessionId: number) {
    return this.legacy(userId, sessionId, async (segments) => {
      const open =
        (await segments.findOpenSegmentBySessionId(sessionId)) ??
        (await segments.start(sessionId));
      await segments.updateLastPingAt(open.id, new Date());
      return true;
    });
  }

  @Cron('*/5 * * * * *')
  async closeStaleSessions() {
    // Only close the row that is still open and stale at update time.
    // Legacy intervals were written with the application's local clock.
    await this.manager.query(
      `UPDATE question_session_segment seg
       JOIN question_session s ON s.id = seg.sessionId
       SET seg.endedAt = IF(s.checkpoint IS NULL, ?, NOW(3))
       WHERE seg.endedAt IS NULL AND COALESCE(seg.lastPingAt, seg.startedAt)
         < IF(s.checkpoint IS NULL, ?, NOW(3) - INTERVAL 10 SECOND)`,
      [new Date(), new Date(Date.now() - 10000)],
    );
  }
}

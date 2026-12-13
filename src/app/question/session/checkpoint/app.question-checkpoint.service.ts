import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In } from 'typeorm';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { SessionType } from 'src/common/constants/session-type.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { Answer } from 'src/entities/answer.entity';
import { QuestionSessionMap } from 'src/entities/question-session-map.entity';
import { QuestionSessionSegment } from 'src/entities/question-session-segment.entity';
import { QuestionSession } from 'src/entities/question-session.entity';
import { QuestionSessionSegmentRepository } from 'src/repositories/question-session-segment.repository';
import {
  checkpointHash,
  checkpointId,
  checkpointInput,
  transitionInput,
  validateDraft,
} from './checkpoint-input';
import { AppQuestionService } from '../../app.question.service';
import { Question } from 'src/entities/question.entity';
import { QuestionRepository } from 'src/repositories/question.repository';
import { userAnswerKeyMapping } from 'src/common/constants/question-type.enum';

type Phase = QuestionSession['checkpoint']['phase'];

export function newMockCheckpoint(): QuestionSession['checkpoint'] {
  return {
    phase: 'ready',
    revision: 0,
    requestHash: null,
    currentQuestionMapId: null,
    timeLimitMinutes: null,
  };
}

function notFound(): never {
  throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_NOT_FOUND);
}

function conflict(): never {
  throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_CONFLICT);
}

function validSavedAt(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value
    ? value
    : null;
}

@Injectable()
export class AppQuestionCheckpointService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly questions: AppQuestionService,
  ) {}

  async paused(userId: number) {
    const savedAt = "JSON_UNQUOTE(JSON_EXTRACT(s.checkpoint, '$.savedAt'))";
    const rows = await this.manager
      .createQueryBuilder(QuestionSession, 's')
      .select('CAST(s.id AS CHAR)', 'id')
      .addSelect('s.type', 'type')
      .addSelect(savedAt, 'savedAt')
      .where('s.userId = :userId', { userId: checkpointId(userId) })
      .andWhere(
        "JSON_UNQUOTE(JSON_EXTRACT(s.checkpoint, '$.phase')) = 'paused'",
      )
      .orderBy(savedAt, 'DESC')
      .addOrderBy('s.id', 'DESC')
      .getRawMany<{ id: string; type: SessionType; savedAt: unknown }>();
    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      savedAt: validSavedAt(row.savedAt),
    }));
  }

  private session(
    tx: EntityManager,
    userId: number,
    sessionId: string,
    write: boolean,
  ) {
    return tx
      .createQueryBuilder(QuestionSession, 's')
      .addSelect('s.checkpoint')
      .where('s.id = :sessionId AND s.userId = :userId', {
        sessionId: checkpointId(sessionId),
        userId: checkpointId(userId),
      })
      .setLock(write ? 'pessimistic_write' : 'pessimistic_read')
      .getOne();
  }

  private maps(tx: EntityManager, session: QuestionSession) {
    return tx
      .createQueryBuilder(QuestionSessionMap, 'm')
      .innerJoin('m.question', 'q')
      .where('m.questionSessionId = :sessionId AND m.userId = :userId', {
        sessionId: session.id,
        userId: session.userId,
      })
      .orderBy('m.id', 'ASC');
  }

  private async state(tx: EntityManager, session: QuestionSession) {
    const saved = session.checkpoint;
    const elapsedMs = await new QuestionSessionSegmentRepository(
      tx.getRepository(QuestionSessionSegment),
    ).getElapsedMs(session.id);
    const timeLimitMinutes = saved?.timeLimitMinutes ?? null;
    return {
      revision: saved?.revision ?? 0,
      phase: saved?.phase ?? 'legacy',
      currentQuestionMapId: saved?.currentQuestionMapId ?? null,
      timeLimitMinutes,
      elapsedMs,
      remainingMs:
        timeLimitMinutes === null
          ? null
          : Math.max(0, timeLimitMinutes * 60000 - elapsedMs),
    };
  }

  async read(userId: number, sessionId: string) {
    return this.manager.transaction(async (tx) => {
      const session = await this.session(tx, userId, sessionId, false);
      if (!session) return notFound();
      const rows = await this.maps(tx, session)
        .select([
          'm.id',
          'm.questionId',
          'm.draftAnswer',
          'm.isOpened',
          'm.answeredAt',
        ])
        .getMany();
      const state = await this.state(tx, session);
      if (
        state.currentQuestionMapId &&
        !rows.some((row) => String(row.id) === state.currentQuestionMapId)
      )
        return notFound();
      // ALL issues its maps lazily and old rows have no isOpened marker.
      const legacyCurrent =
        session.type === SessionType.ALL
          ? rows.at(-1)
          : rows.filter((r) => r.isOpened).at(-1);
      return {
        ...state,
        currentQuestionMapId:
          state.currentQuestionMapId ??
          (legacyCurrent ? String(legacyCurrent.id) : null),
        items: rows.map((row) => ({
          questionMapId: String(row.id),
          questionId: String(row.questionId),
          answeredAt: row.answeredAt?.toISOString() ?? null,
          draftAnswer: row.draftAnswer,
        })),
      };
    });
  }

  async question(userId: number, sessionId: string, mapId: string) {
    return this.manager.transaction(async (tx) => {
      const session = await this.session(tx, userId, sessionId, false);
      if (!session) return notFound();
      const maps = await this.maps(tx, session)
        .select(['m.id', 'm.questionId'])
        .getMany();
      const position = maps.findIndex(
        (row) => String(row.id) === checkpointId(mapId),
      );
      if (position < 0) return notFound();
      return this.questionAt(
        tx,
        session,
        maps[position],
        position,
        maps.length,
      );
    });
  }

  async nextAll(userId: number, sessionId: string, after?: number | string) {
    return this.manager.transaction(async (tx) => {
      const session = await this.session(tx, userId, sessionId, true);
      if (!session || session.type !== SessionType.ALL) return notFound();
      if (session.checkpoint && session.checkpoint.phase !== 'running')
        return conflict();
      const maps = await this.maps(tx, session)
        .select(['m.id', 'm.questionId'])
        .getMany();
      const last =
        after == null
          ? -1
          : maps.findIndex((m) => String(m.id) === checkpointId(after));
      if (after != null && last < 0) return notFound();
      let next = maps[last + 1];
      if (!next) {
        const repository = new QuestionRepository(tx.getRepository(Question));
        const chosen =
          await repository.findRandomByUnitIdsAndExcludeQuestionIds(
            session.referenceIds,
            maps.map((m) => m.questionId),
          );
        if (!chosen)
          throw new CustomHttpException(ErrorCodes.QUESTION_NEXT_NOT_FOUND);
        await tx.insert(QuestionSessionMap, {
          userId: session.userId,
          questionId: chosen.id,
          questionSessionId: session.id,
          isOpened: true,
        });
        // MySQL's generated insert result can round bigint IDs. Re-read the
        // issued row under the session lock using its existing question key.
        next = await this.maps(tx, session)
          .select(['m.id', 'm.questionId'])
          .andWhere('m.questionId = :questionId', { questionId: chosen.id })
          .getOneOrFail();
      }
      return this.questionAt(tx, session, next, last + 1, maps.length);
    });
  }

  private async questionAt(
    tx: EntityManager,
    session: QuestionSession,
    map: QuestionSessionMap,
    position: number,
    mappedCount: number,
  ) {
    const row = await this.maps(tx, session)
      .select(['m.id', 'm.userAnswer', 'm.draftAnswer', 'q.id', 'q.type'])
      .andWhere('m.id = :id', { id: map.id })
      .getOne();
    if (!row) return notFound();
    const total =
      session.type === SessionType.ALL
        ? await new QuestionRepository(
            tx.getRepository(Question),
          ).countByUnitIds(session.referenceIds)
        : mappedCount;
    const answer = row.draftAnswer ?? row.userAnswer;
    const key = userAnswerKeyMapping[row.question.type];
    return {
      isLastQuestion: position + 1 >= total,
      previousQuestionCount: position,
      nextQuestionCount: Math.max(0, total - position - 1),
      totalQuestionCount: total,
      questionMapId: map.id,
      question: await this.questions.getQuestionById(map.questionId, map.id),
      userAnswer: answer?.[key] ?? null,
    };
  }

  async pause(userId: number, sessionId: string, body: unknown) {
    const input = checkpointInput(body);
    const hash = checkpointHash({ action: 'pause', ...input });
    return this.manager.transaction(async (tx) => {
      const session = await this.session(tx, userId, sessionId, true);
      if (!session) return notFound();
      if (this.repeated(session, input.revision, hash))
        return this.state(tx, session);
      if (session.checkpoint && session.checkpoint.phase !== 'running')
        return conflict();
      const ids = new Set([
        input.currentQuestionMapId,
        ...input.drafts.map((d) => d.questionMapId),
      ]);
      const maps = await this.maps(tx, session)
        .select(['m.id', 'm.questionId', 'm.answeredAt', 'q.id', 'q.type'])
        .andWhere('m.id IN (:...ids)', { ids: [...ids] })
        .setLock('pessimistic_write')
        .getMany();
      if (maps.length !== ids.size) return notFound();
      const byId = new Map(maps.map((m) => [String(m.id), m]));
      const questionIds = input.drafts.map(
        (d) => byId.get(d.questionMapId).questionId,
      );
      const options = questionIds.length
        ? await tx.find(Answer, {
            where: { questionId: In(questionIds) },
            select: {
              id: true,
              questionId: true,
              pairingAnswerId: true,
              orderIndex: true,
            },
          })
        : [];
      for (const { questionMapId, answer, baseAnsweredAt } of input.drafts) {
        const map = byId.get(questionMapId);
        if ((map.answeredAt?.toISOString() ?? null) !== baseAnsweredAt)
          return conflict();
        const draftAnswer = validateDraft(
          answer,
          map.question.type,
          options.filter(
            (o) => String(o.questionId) === String(map.questionId),
          ),
        );
        await tx.update(QuestionSessionMap, map.id, { draftAnswer });
      }
      await this.closeSegment(tx, session);
      return this.commit(
        tx,
        session,
        'paused',
        hash,
        input.currentQuestionMapId,
        session.checkpoint?.timeLimitMinutes ?? null,
      );
    });
  }

  async transition(
    userId: number,
    sessionId: string,
    action: 'start' | 'resume' | 'finish',
    body: unknown,
  ) {
    const input = transitionInput(body, action);
    const hash = checkpointHash({ action, ...input });
    return this.manager.transaction(async (tx) => {
      const session = await this.session(tx, userId, sessionId, true);
      if (!session) return notFound();
      if (this.repeated(session, input.revision, hash))
        return this.state(tx, session);
      const saved = session.checkpoint;
      if (action === 'finish') {
        if (saved && saved.phase !== 'running') return conflict();
        await this.closeSegment(tx, session);
        return this.commit(
          tx,
          session,
          'finished',
          hash,
          saved?.currentQuestionMapId ?? null,
          saved?.timeLimitMinutes ?? null,
        );
      }
      if (action === 'start') {
        if (session.type !== SessionType.MOCK || saved?.phase !== 'ready')
          return conflict();
        if (!(await this.maps(tx, session).getExists()))
          throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
      } else if (saved?.phase !== 'paused') return conflict();
      // The elapsed query uses MySQL NOW(3). Use the same clock and timezone
      // even when the application host's timezone differs from the database.
      await this.openSegment(tx, session.id);
      return this.commit(
        tx,
        session,
        'running',
        hash,
        saved.currentQuestionMapId,
        action === 'start' ? input.timeLimitMinutes : saved.timeLimitMinutes,
      );
    });
  }

  async poll(userId: number, sessionId: string, body: unknown) {
    const { revision } = transitionInput(body, 'resume');
    return this.manager.transaction(async (tx) => {
      const session = await this.session(tx, userId, sessionId, true);
      if (!session) return notFound();
      if (
        session.checkpoint?.phase !== 'running' ||
        session.checkpoint.revision !== revision
      )
        return conflict();
      const open = await tx
        .createQueryBuilder(QuestionSessionSegment, 'seg')
        .where('seg.sessionId = :id AND seg.endedAt IS NULL', {
          id: session.id,
        })
        .getOne();
      if (open) {
        await tx
          .createQueryBuilder()
          .update(QuestionSessionSegment)
          .set({ lastPingAt: () => 'NOW(3)' })
          .where('id = :id AND endedAt IS NULL', { id: open.id })
          .execute();
      } else {
        const prior = await this.state(tx, session);
        if (prior.remainingMs === 0) return prior;
        await this.openSegment(tx, session.id);
      }
      return this.state(tx, session);
    });
  }

  private openSegment(tx: EntityManager, sessionId: number) {
    return tx
      .createQueryBuilder()
      .insert()
      .into(QuestionSessionSegment)
      .values({
        sessionId,
        startedAt: () => 'NOW(3)',
        lastPingAt: () => 'NOW(3)',
      })
      .execute();
  }

  async finishPracticeIfComplete(tx: EntityManager, session: QuestionSession) {
    const maps = this.maps(tx, session);
    if (await maps.clone().andWhere('m.answeredAt IS NULL').getExists()) return;
    if (session.type === SessionType.ALL) {
      const available = await new QuestionRepository(
        tx.getRepository(Question),
      ).countByUnitIds(session.referenceIds);
      if ((await maps.getCount()) < available) return;
    }
    await this.closeSegment(tx, session);
    await this.commit(tx, session, 'finished', null, null, null);
  }

  private async closeSegment(tx: EntityManager, session: QuestionSession) {
    if (!session.checkpoint) {
      // Its open interval was created by the legacy application-clock writer.
      await new QuestionSessionSegmentRepository(
        tx.getRepository(QuestionSessionSegment),
      ).stop(session.id);
      return;
    }
    await tx
      .createQueryBuilder()
      .update(QuestionSessionSegment)
      .set({ endedAt: () => 'NOW(3)' })
      .where('sessionId = :id AND endedAt IS NULL', { id: session.id })
      .execute();
  }

  // A replay can only acknowledge the most recent identical mutation. An older
  // request may never reapply a checkpoint after another revision has won.
  private repeated(session: QuestionSession, expected: number, hash: string) {
    const revision = session.checkpoint?.revision ?? 0;
    if (revision === expected) return false;
    if (revision === expected + 1 && session.checkpoint.requestHash === hash)
      return true;
    return conflict();
  }

  private async commit(
    tx: EntityManager,
    session: QuestionSession,
    phase: Phase,
    requestHash: string,
    currentQuestionMapId: string | null,
    timeLimitMinutes: number | null,
  ) {
    session.checkpoint = {
      revision: (session.checkpoint?.revision ?? 0) + 1,
      phase,
      requestHash,
      currentQuestionMapId,
      timeLimitMinutes,
      savedAt: new Date().toISOString(),
    };
    await tx.update(QuestionSession, session.id, {
      checkpoint: session.checkpoint,
    });
    return this.state(tx, session);
  }
}

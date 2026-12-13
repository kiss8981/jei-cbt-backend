import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as request from 'supertest';
import { AppAuthService } from 'src/app/auth/app.auth.service';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { ResponseInterceptor } from 'src/common/interceptors/response.interceptor';
import {
  AppQuestionCheckpointController,
  AppPausedSessionsController,
} from './app.question-checkpoint.controller';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { SessionType } from 'src/common/constants/session-type.enum';
import { Answer } from 'src/entities/answer.entity';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { AnswerRepository } from 'src/repositories/answer.repository';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { QuestionRepository } from 'src/repositories/question.repository';
import { Question } from 'src/entities/question.entity';
import { QuestionSessionMap } from 'src/entities/question-session-map.entity';
import { QuestionSessionSegment } from 'src/entities/question-session-segment.entity';
import { QuestionSession } from 'src/entities/question-session.entity';
import { Unit } from 'src/entities/unit.entity';
import { User } from 'src/entities/user.entity';
import {
  AppQuestionCheckpointService,
  newMockCheckpoint,
} from './app.question-checkpoint.service';
import { AppQuestionService } from '../../app.question.service';
import { AppQuestionSessionSegmentService } from '../app.question-session-segmnet.service';
import { QuestionSessionRepository } from 'src/repositories/question-session.repository';
import { QuestionSessionSegmentRepository } from 'src/repositories/question-session-segment.repository';

const port = Number(process.env.CHECKPOINT_TEST_PORT);
(port ? describe : describe.skip)(
  'checkpoint on disposable local MySQL',
  () => {
    jest.setTimeout(60000);
    let db: DataSource;
    let service: AppQuestionCheckpointService;
    let legacyTimer: AppQuestionSessionSegmentService;
    let app: INestApplication;
    const tokens = new JwtService({ secret: 'isolated-checkpoint-test' });
    beforeAll(async () => {
      // Never load application configuration or accept a remote host/database.
      db = await new DataSource({
        type: 'mysql',
        host: '127.0.0.1',
        port,
        database: 'cbt_checkpoint_test',
        username: 'checkpoint_test',
        password: 'checkpoint-local-test',
        entities: [join(__dirname, '../../../../entities/*.entity.ts')],
        synchronize: true,
        dropSchema: true,
      }).initialize();
      service = new AppQuestionCheckpointService(
        db.manager,
        new AppQuestionService(
          new QuestionRepository(db.getRepository(Question)),
          new AnswerRepository(db.getRepository(Answer)),
          new PhotoMapRepository(db.getRepository(PhotoMap)),
        ),
      );
      const module = await Test.createTestingModule({
        controllers: [
          AppQuestionCheckpointController,
          AppPausedSessionsController,
        ],
        providers: [
          AuthGuard,
          { provide: AppQuestionCheckpointService, useValue: service },
          {
            provide: AppAuthService,
            useValue: {
              decodeToken: (token: string) => tokens.verifyAsync(token),
            },
          },
        ],
      }).compile();
      app = module.createNestApplication();
      legacyTimer = new AppQuestionSessionSegmentService(
        db.manager,
        new QuestionSessionRepository(db.getRepository(QuestionSession)),
        new QuestionSessionSegmentRepository(
          db.getRepository(QuestionSessionSegment),
        ),
      );
      app.useGlobalInterceptors(new ResponseInterceptor());
      await app.init();
      await db.manager.insert(
        User,
        [1, 2].map((id) => ({
          id,
          name: 'test',
          phone: 'test-' + id,
          password: 'unused',
        })),
      );
      await db.manager.insert(Unit, { id: 1, name: 'test' });
      await db.manager.insert(
        Question,
        [
          QuestionType.TRUE_FALSE,
          QuestionType.MULTIPLE_CHOICE,
          QuestionType.SHORT_ANSWER,
        ].map((type, index) => ({
          id: index + 1,
          unitId: 1,
          title: 'test',
          type,
        })),
      );
      await db.manager.insert(Answer, {
        id: 9,
        questionId: 2,
        content: 'choice',
      });
    });
    afterAll(async () => {
      if (app) await app.close();
      if (db?.isInitialized) await db.destroy();
    });

    async function storedCheckpoint(id: string) {
      const session = await db.manager
        .createQueryBuilder(QuestionSession, 's')
        .addSelect('s.checkpoint')
        .where('s.id = :id', { id })
        .getOneOrFail();
      return session.checkpoint;
    }

    it('exposes only the authenticated user’s paused attempts through the normal HTTP guard', async () => {
      const [cursor] = await fixture(12, SessionType.UNIT, false);
      const path = '/questions/sessions/12/checkpoint';
      const token = (sub: number) =>
        'Bearer ' + tokens.sign({ sub, type: 'access' });
      const client = request(app.getHttpServer());
      expect((await client.get(path)).body.code).toBe(4001);
      expect(
        (await client.get(path).set('Authorization', token(2))).body.code,
      ).toBe(4300);
      const result = await client
        .put(path)
        .set('Authorization', token(1))
        .send({ revision: 0, currentQuestionMapId: cursor, drafts: [] });
      expect(result.body).toMatchObject({
        code: 200,
        data: { phase: 'paused', revision: 1 },
      });
      const list = '/questions/sessions/checkpoints/paused';
      expect((await client.get(list)).body.code).toBe(4001);
      const { savedAt } = await storedCheckpoint('12');
      expect(savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      const own = await client.get(list).set('Authorization', token(1));
      expect(own.headers['cache-control']).toBe('private, no-store');
      expect(own.body).toMatchObject({ code: 200 });
      expect(own.body.data).toContainEqual({ id: '12', type: 'UNIT', savedAt });
      const other = await client.get(list).set('Authorization', token(2));
      expect(other.body.data).toEqual([]);
      expect(other.headers['cache-control']).toBe('private, no-store');
    });

    it('preserves the existing paused list ID order and validates each saved timestamp', async () => {
      const recent = '2026-12-13T02:03:04.567Z';
      const older = '2026-12-12T15:05:00.123Z';
      const cases = [
        ['9007199254740993', SessionType.MOCK, recent, recent],
        ['100', SessionType.ALL, older, older],
        ['99', SessionType.UNIT, older, older],
        ['101', SessionType.MOCK, undefined, null],
        ['98', SessionType.UNIT, undefined, null],
        ['102', SessionType.ALL, null, null],
        ['103', SessionType.MOCK, 'null', null],
        ['104', SessionType.UNIT, 17, null],
        ['105', SessionType.ALL, { savedAt: older }, null],
        ['106', SessionType.MOCK, '2026-02-30T15:05:00.123Z', null],
        ['107', SessionType.UNIT, '2026-12-13T00:05:00.123+09:00', null],
      ] as const;
      const insert = (
        id: string,
        type: SessionType,
        checkpoint: Record<string, unknown> | null,
        deletedAt: string | null = null,
      ) =>
        db.query(
          'INSERT INTO question_session (id, userId, type, checkpoint, deletedAt) VALUES (?, 2, ?, ?, ?)',
          [
            id,
            type,
            checkpoint == null ? null : JSON.stringify(checkpoint),
            deletedAt,
          ],
        );
      for (const [id, type, savedAt] of cases) {
        await insert(id, type, { phase: 'paused', savedAt });
      }
      await insert(
        '108',
        SessionType.MOCK,
        { phase: 'paused', savedAt: recent },
        '2026-12-13 00:00:00',
      );
      await insert('109', SessionType.MOCK, null);
      await insert('110', SessionType.MOCK, {
        phase: 'ready',
        savedAt: recent,
      });
      await insert('111', SessionType.MOCK, {
        phase: 'running',
        savedAt: recent,
      });
      await insert('112', SessionType.MOCK, {
        phase: 'finished',
        savedAt: recent,
      });

      const previous = await db.manager
        .createQueryBuilder(QuestionSession, 's')
        .select(['s.id', 's.type'])
        .where('s.userId = :userId', { userId: '2' })
        .andWhere(
          "JSON_UNQUOTE(JSON_EXTRACT(s.checkpoint, '$.phase')) = 'paused'",
        )
        .orderBy(
          "JSON_UNQUOTE(JSON_EXTRACT(s.checkpoint, '$.savedAt'))",
          'DESC',
        )
        .addOrderBy('s.id', 'DESC')
        .getMany();
      const actual = await service.paused(2);
      expect(actual.map(({ id }) => id)).toEqual(
        previous.map(({ id }) => String(id)),
      );
      expect(actual).toHaveLength(cases.length);
      for (const [id, type, , savedAt] of cases) {
        expect(actual).toContainEqual({ id, type, savedAt });
      }
      expect(
        actual.filter(({ savedAt }) => savedAt !== null).map(({ id }) => id),
      ).toEqual(['9007199254740993', '100', '99']);
      expect(
        actual
          .filter(({ id }) => id === '101' || id === '98')
          .map(({ id }) => id),
      ).toEqual(['101', '98']);
    });

    async function fixture(
      id: number,
      type = SessionType.MOCK,
      timed = true,
      owner = 1,
    ) {
      await db.manager.insert(QuestionSession, {
        id,
        userId: owner,
        type,
        referenceIds: [1],
        checkpoint: timed ? newMockCheckpoint() : null,
      });
      const ids = [id * 10, id * 10 + 1, id * 10 + 2];
      await db.manager.insert(
        QuestionSessionMap,
        [3, 1, 2].map((questionId, i) => ({
          id: ids[i],
          questionId,
          questionSessionId: id,
          userId: owner,
        })),
      );
      return ids.map(String);
    }
    const start = (id: number, revision = 0, timeLimitMinutes = 30) =>
      service.transition(1, String(id), 'start', {
        revision,
        timeLimitMinutes,
      });

    it('freezes remaining time, preserves generated order/cursor and partial answers, and replays a lost response', async () => {
      const [first, second, third] = await fixture(1);
      const starts = await Promise.all([start(1), start(1)]);
      expect(starts.map((s) => s.revision)).toEqual([1, 1]);
      await db.query(
        'UPDATE question_session_segment SET startedAt=DATE_SUB(NOW(3), INTERVAL 21 SECOND) WHERE sessionId=1',
      );
      const input = {
        revision: 1,
        currentQuestionMapId: first,
        drafts: [
          { questionMapId: second, answer: { answersForTrueFalse: false } },
          { questionMapId: first, answer: { answersForShortAnswer: '' } },
        ],
      };
      const pauses = await Promise.all([
        service.pause(1, '1', input),
        service.pause(1, '1', input),
      ]);
      expect(pauses[0]).toEqual(pauses[1]);
      const pausedCheckpoint = await storedCheckpoint('1');
      expect(await service.paused(1)).toContainEqual({
        id: '1',
        type: 'MOCK',
        savedAt: pausedCheckpoint.savedAt,
      });
      const paused = await service.read(1, '1');
      expect(paused).toMatchObject({
        revision: 2,
        phase: 'paused',
        currentQuestionMapId: first,
        items: [
          {
            questionMapId: first,
            questionId: '3',
            draftAnswer: { answersForShortAnswer: '' },
          },
          {
            questionMapId: second,
            questionId: '1',
            draftAnswer: { answersForTrueFalse: false },
          },
          { questionMapId: third, questionId: '2', draftAnswer: null },
        ],
      });
      expect(paused.remainingMs).toBe(1800000 - paused.elapsedMs);
      expect(paused.elapsedMs).toBeGreaterThanOrEqual(21000);
      expect(await service.question(1, '1', second)).toMatchObject({
        questionMapId: second,
        userAnswer: false,
      });
      await expect(service.poll(1, '1', { revision: 1 })).rejects.toThrow();
      await expect(legacyTimer.pollSession(1, 1)).rejects.toThrow();
      await expect(legacyTimer.start(1, 1)).rejects.toThrow();
      const closed = await db.manager.findOneByOrFail(QuestionSessionSegment, {
        sessionId: 1,
      });
      expect(closed.endedAt).toBeTruthy();
      // Move a closed interval into the past without changing its duration.
      await db.query(
        'UPDATE question_session_segment SET startedAt=startedAt - INTERVAL 1 DAY, endedAt=endedAt - INTERVAL 1 DAY WHERE sessionId=1',
      );
      expect((await service.read(1, '1')).remainingMs).toBe(paused.remainingMs);
      expect(await service.pause(1, '1', input)).toEqual(pauses[0]);
      expect(await storedCheckpoint('1')).toEqual(pausedCheckpoint);
      expect(
        (await service.paused(1)).find(({ id }) => id === '1')?.savedAt,
      ).toBe(pausedCheckpoint.savedAt);
      await service.transition(1, '1', 'resume', { revision: 2 });
      await expect(service.pause(1, '1', input)).rejects.toThrow();
      expect((await service.paused(1)).some(({ id }) => id === '1')).toBe(
        false,
      );
      await expect(start(1, 3, 100)).rejects.toThrow();
      const finished = await service.transition(1, '1', 'finish', {
        revision: 3,
      });
      expect(finished.phase).toBe('finished');
      await expect(
        service.transition(1, '1', 'resume', { revision: 4 }),
      ).rejects.toThrow();
      expect(
        await db.manager.countBy(QuestionSessionSegment, { sessionId: 1 }),
      ).toBe(2);
      const map = await db.manager.findOneByOrFail(QuestionSessionMap, {
        id: Number(second),
      });
      expect([map.userAnswer, map.answeredAt, map.isCorrect]).toEqual([
        null,
        null,
        false,
      ]);
    });

    it('lists the winning save during a conflict and the next save after resuming', async () => {
      const id = '14';
      const [first, second] = await fixture(Number(id));
      await start(Number(id));
      const input = { revision: 1, currentQuestionMapId: first, drafts: [] };
      const attempts = await Promise.allSettled([
        service.pause(1, id, input),
        service.pause(1, id, { ...input, currentQuestionMapId: second }),
      ]);
      expect(attempts.filter(({ status }) => status === 'rejected')).toEqual([
        expect.objectContaining({
          reason: expect.objectContaining({
            response: expect.objectContaining({ code: 4303 }),
          }),
        }),
      ]);
      const listed = async () =>
        (await service.paused(1)).find((row) => row.id === id);
      const firstSave = await storedCheckpoint(id);
      expect(firstSave.revision).toBe(2);
      expect(await listed()).toEqual({
        id,
        type: 'MOCK',
        savedAt: firstSave.savedAt,
      });

      await service.transition(1, id, 'resume', { revision: 2 });
      const running = await storedCheckpoint(id);
      await service.poll(1, id, { revision: 3 });
      expect(await storedCheckpoint(id)).toEqual(running);
      expect(await listed()).toBeUndefined();
      await service.pause(1, id, { ...input, revision: 3 });
      const secondSave = await storedCheckpoint(id);
      expect(secondSave.revision).toBe(4);
      expect(await listed()).toEqual({
        id,
        type: 'MOCK',
        savedAt: secondSave.savedAt,
      });
    });

    it('rejects foreign sessions/maps, mismatched answer types or option IDs, rolling back prior draft writes', async () => {
      const [a, b, c] = await fixture(2);
      const [other] = await fixture(3, SessionType.UNIT, false, 2);
      const [sameOwnerDifferentSession] = await fixture(
        9,
        SessionType.UNIT,
        false,
      );
      await start(2);
      const beforePausing = await storedCheckpoint('2');
      await expect(service.read(2, '2')).rejects.toThrow();
      await expect(
        service.pause(2, '2', {
          revision: 1,
          currentQuestionMapId: a,
          drafts: [],
        }),
      ).rejects.toThrow();
      for (const [cursor, mapId, answer] of [
        [other, c, { answersForMultipleChoice: [] }],
        [a, other, null],
        [a, sameOwnerDifferentSession, null],
        [a, b, { answersForInterview: 'no' }],
        [a, c, { answersForMultipleChoice: [999] }],
      ]) {
        await expect(
          service.pause(1, '2', {
            revision: 1,
            currentQuestionMapId: cursor,
            drafts: [
              { questionMapId: a, answer: { answersForShortAnswer: 'draft' } },
              { questionMapId: mapId, answer },
            ],
          }),
        ).rejects.toThrow();
      }
      expect(
        (await service.read(1, '2')).items.every(
          (row) => row.draftAnswer === null,
        ),
      ).toBe(true);
      expect((await service.read(1, '2')).revision).toBe(1);
      await db.manager.update(QuestionSessionMap, Number(a), {
        answeredAt: new Date(),
        userAnswer: { answersForShortAnswer: 'submitted' },
      });
      await expect(
        service.pause(1, '2', {
          revision: 1,
          currentQuestionMapId: a,
          drafts: [
            { questionMapId: a, answer: { answersForShortAnswer: 'too late' } },
          ],
        }),
      ).rejects.toThrow();
      expect(await storedCheckpoint('2')).toEqual(beforePausing);
    });

    it('retains existing elapsed-only attempts and the issued order of ALL without drawing or opening any question', async () => {
      const ids = await fixture(4, SessionType.ALL, false);
      const legacy = await service.read(1, '4');
      expect(legacy).toMatchObject({
        phase: 'legacy',
        revision: 0,
        currentQuestionMapId: ids[2],
        remainingMs: null,
      });
      const earlier = await service.pause(1, '4', {
        revision: 0,
        currentQuestionMapId: ids[0],
        drafts: [],
      });
      expect(earlier).toMatchObject({
        currentQuestionMapId: ids[0],
        remainingMs: null,
      });
      const restored = await service.read(1, '4');
      expect(restored.items.map((row) => row.questionMapId)).toEqual(ids);
      expect(
        await db.manager.countBy(QuestionSessionMap, {
          questionSessionId: 4,
          isOpened: true,
        }),
      ).toBe(0);
      await service.transition(1, '4', 'resume', { revision: 1 });
      const next = await Promise.all([
        service.nextAll(1, '4', ids[0]),
        service.nextAll(1, '4', ids[0]),
      ]);
      expect(next.map((q) => String(q.questionMapId))).toEqual([
        ids[1],
        ids[1],
      ]);
      expect(
        await db.manager.countBy(QuestionSessionMap, { questionSessionId: 4 }),
      ).toBe(3);
      await fixture(5, SessionType.MOCK, false);
      await expect(start(5)).rejects.toThrow();
    });

    it('restores matching choices in the original display order and keeps a partial pair by ID', async () => {
      await db.manager.insert(Question, {
        id: 99,
        unitId: 1,
        title: 'pairs',
        type: QuestionType.MATCHING,
      });
      await db.manager.insert(
        Answer,
        [1, 2, 3].flatMap((i) => [
          { id: 100 + i, questionId: 99, content: 'left' + i },
          {
            id: 200 + i,
            questionId: 99,
            content: 'right' + i,
            pairingAnswerId: 100 + i,
          },
        ]),
      );
      await db.manager.insert(QuestionSession, {
        id: 13,
        userId: 1,
        type: SessionType.UNIT,
      });
      await db.manager.insert(QuestionSessionMap, {
        id: 130,
        userId: 1,
        questionSessionId: 13,
        questionId: 99,
      });
      const first = await service.question(1, '13', '130');
      const pair = { leftItemId: 101, rightItemId: 203 };
      await service.pause(1, '13', {
        revision: 0,
        currentQuestionMapId: '130',
        drafts: [
          { questionMapId: '130', answer: { answersForMatching: [pair] } },
        ],
      });
      const restored = await service.question(1, '13', '130');
      expect(restored.question).toEqual(first.question);
      expect(restored.userAnswer).toEqual([pair]);
    });

    it('issues and reopens a newly drawn ALL map beyond JavaScript integer precision', async () => {
      await db.manager.insert(QuestionSession, {
        id: 11,
        userId: 1,
        type: SessionType.ALL,
        referenceIds: [1],
      });
      await db.query(
        'ALTER TABLE question_session_map AUTO_INCREMENT = 9007199254740993',
      );
      const issued = await service.nextAll(1, '11');
      expect(String(issued.questionMapId)).toBe('9007199254740993');
      const repeated = await service.nextAll(1, '11');
      expect(String(repeated.questionMapId)).toBe(String(issued.questionMapId));
      expect(
        (await service.question(1, '11', String(issued.questionMapId))).question
          .id,
      ).toEqual(issued.question.id);
    });

    it('rejects invalid limits, keeps a chosen limit immutable and reports expiry without submitting', async () => {
      await fixture(6);
      for (const value of [0, -1, 1.2, '30', 1e15, null]) {
        await expect(
          service.transition(1, '6', 'start', {
            revision: 0,
            timeLimitMinutes: value,
          }),
        ).rejects.toThrow();
      }
      await start(6, 0, 1);
      await expect(start(6, 0, 2)).rejects.toThrow();
      await db.query(
        'UPDATE question_session_segment SET startedAt=DATE_SUB(NOW(3), INTERVAL 70 SECOND) WHERE sessionId=6',
      );
      expect(await service.read(1, '6')).toMatchObject({
        remainingMs: 0,
        phase: 'running',
        timeLimitMinutes: 1,
      });
    });
  },
);

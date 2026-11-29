import { SessionType } from 'src/common/constants/session-type.enum';
import { AdminQuestionSessionService } from './admin.question-session.service';

describe('AdminQuestionSessionService', () => {
  const createdAt = new Date('2026-11-29T00:00:00Z');
  const build = (
    sessions: { id: number; type: SessionType; userId: number }[],
    scores: {
      sessionId: number;
      totalQuestions: number;
      answeredQuestions: number;
      correctAnswers: number;
    }[],
  ) => {
    const getScoresBySessionIds = jest.fn().mockResolvedValue(scores);
    const service = new AdminQuestionSessionService(
      {
        findAndCount: jest
          .fn()
          .mockResolvedValue([
            sessions.map((session) => ({ ...session, createdAt })),
            sessions.length,
          ]),
      } as never,
      {
        findByIds: jest.fn().mockResolvedValue([{ id: 1, name: '홍길동' }]),
      } as never,
      {
        getElapsedMsByIds: jest.fn().mockResolvedValue([]),
        getElapsedMsByUserIds: jest.fn().mockResolvedValue([]),
      } as never,
      { getScoresBySessionIds } as never,
    );
    return { service, getScoresBySessionIds };
  };

  it('모의고사 기록에만 문제 수와 맞은 수를 붙인다', async () => {
    const { service, getScoresBySessionIds } = build(
      [
        { id: 11, type: SessionType.MOCK, userId: 1 },
        { id: 12, type: SessionType.UNIT, userId: 1 },
        { id: 13, type: SessionType.ALL, userId: 1 },
      ],
      [
        {
          sessionId: 11,
          totalQuestions: 20,
          answeredQuestions: 18,
          correctAnswers: 17,
        },
      ],
    );

    const result = await service.getAll(1, 10, {} as never);

    // 점수 조회는 모의고사 세션만 대상으로 한다.
    expect(getScoresBySessionIds).toHaveBeenCalledWith([11]);
    expect(result.items[0]).toMatchObject({
      sessionId: 11,
      totalQuestions: 20,
      answeredQuestions: 18,
      correctAnswers: 17,
    });
    for (const item of result.items.slice(1)) {
      expect(item).toMatchObject({
        totalQuestions: null,
        answeredQuestions: null,
        correctAnswers: null,
      });
    }
  });

  it('문제 기록이 없는 모의고사는 점수를 비워 둔다', async () => {
    const { service } = build(
      [{ id: 21, type: SessionType.MOCK, userId: 1 }],
      [],
    );

    const result = await service.getAll(1, 10, {} as never);

    expect(result.items[0]).toMatchObject({
      sessionId: 21,
      totalQuestions: null,
      correctAnswers: null,
    });
  });
});

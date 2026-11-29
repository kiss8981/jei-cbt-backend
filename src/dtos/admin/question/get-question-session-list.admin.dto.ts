import { Expose } from 'class-transformer';
import { SessionType } from 'src/common/constants/session-type.enum';

export class GetQuestionSessionListAdminDto {
  @Expose()
  sessionId: number;

  @Expose()
  sessionType: SessionType;

  @Expose()
  createdAt: Date;

  @Expose()
  elapsedMs: number;

  @Expose()
  elapsedMs7d: number;

  @Expose()
  elapsedMs30d: number;

  @Expose()
  elapsedMsToday: number;

  @Expose()
  elapsedMsTotal: number;

  /** 모의고사일 때만 값이 있다(그 밖의 학습은 null). 전체 문제 수. */
  @Expose()
  totalQuestions: number | null;

  /** 모의고사일 때만 값이 있다. 답을 낸 문제 수. */
  @Expose()
  answeredQuestions: number | null;

  /** 모의고사일 때만 값이 있다. 맞은 문제 수. */
  @Expose()
  correctAnswers: number | null;

  @Expose()
  userId: number;

  @Expose()
  userName: string;
}

import { Column, Entity, JoinColumn, ManyToOne, OneToMany } from 'typeorm';
import { BaseEntity } from './base.entity';
import { User } from './user.entity';
import { SessionType } from 'src/common/constants/session-type.enum';
import { QuestionSessionMap } from './question-session-map.entity';

@Entity()
export class QuestionSession extends BaseEntity {
  @OneToMany(() => User, (user) => user.questionSessions)
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column()
  userId: number;

  @Column({
    enum: SessionType,
    type: 'enum',
  })
  type: SessionType;

  @OneToMany(() => QuestionSessionMap, (qsm) => qsm.questionSession)
  questionSessionMaps: QuestionSessionMap[];

  @Column({ nullable: true, comment: '세션과 연관된 참조 ID (예: unit ID)' })
  referenceId: number;

  @Column({
    type: 'json',
    nullable: true,
    comment: '세션과 연관된 참조 ID 목록 (예: 여러 unit ID들)',
  })
  referenceIds: number[];

  @Column({ type: 'json', nullable: true, select: false })
  checkpoint: {
    currentQuestionMapId: string | null;
    revision: number;
    requestHash: string | null;
    phase: 'ready' | 'running' | 'paused' | 'finished';
    timeLimitMinutes: number | null;
    savedAt?: string;
  } | null;
}

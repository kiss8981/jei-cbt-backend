import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from './base.entity';
import { Question } from './question.entity';
import { Answer } from './answer.entity';
import { QuestionGroup } from './question-group.entity';

@Entity()
export class PhotoMap extends BaseEntity {
  @Column({ type: 'varchar', length: 255, unique: true })
  key: string;

  @Column({ type: 'text', nullable: true })
  originalName: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  mimeType: string;

  @Column({ type: 'int', nullable: true })
  size: number;

  @Column({ type: 'int', nullable: true })
  orderIndex: number;

  @ManyToOne(() => Question, (question) => question.photoMaps, {
    nullable: true,
  })
  @JoinColumn({ name: 'questionId' })
  question: Question;

  @Column('bigint', { nullable: true })
  questionId: number | null;

  @Index('ix_photo_map_answer')
  @Column('bigint', { nullable: true })
  answerId: number | null;

  @ManyToOne(() => Answer, { nullable: true })
  @JoinColumn({ name: 'answerId' })
  answer: Answer | null;

  @Index('ix_photo_map_group')
  @Column('bigint', { nullable: true })
  questionGroupId: number | null;

  @ManyToOne(() => QuestionGroup, (group) => group.photoMaps, {
    nullable: true,
  })
  @JoinColumn({ name: 'questionGroupId' })
  questionGroup: QuestionGroup | null;
}

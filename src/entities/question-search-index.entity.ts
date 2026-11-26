import {
  Column,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Question } from './question.entity';

@Entity()
@Index('ix_question_search_unit_full', ['unitId', 'fullHash'])
@Index('ix_question_search_body', ['bodyHash'])
export class QuestionSearchIndex {
  @PrimaryColumn('bigint')
  questionId: number;

  @OneToOne(() => Question, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'questionId' })
  question: Question;

  @Column('bigint')
  unitId: number;

  @Column('char', { length: 64 })
  bodyHash: string;

  @Column('char', { length: 64 })
  fullHash: string;

  @Column('text')
  normText: string;

  @Column('json')
  contentSig: number[];

  @Column('json', { nullable: true })
  imageSig: string[] | null;

  @Column('int')
  indexVersion: number;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt: Date;
}

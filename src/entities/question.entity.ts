import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
} from 'typeorm';
import { BaseEntity } from './base.entity';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { Answer } from './answer.entity';
import { Unit } from './unit.entity';
import { QuestionSessionMap } from './question-session-map.entity';
import { PhotoMap } from './photo-map.entity';
import { QuestionGroup } from './question-group.entity';
import { QuestionWrong } from './question-wrong.entity';

@Entity()
@Index('ix_question_group_order', ['groupId', 'groupOrder'])
export class Question extends BaseEntity {
  @Column({
    type: 'enum',
    enum: QuestionType,
    nullable: false,
    comment: '문제 유형 (진위형, 선다형, 연결형 등)',
  })
  type: QuestionType;

  @Column('text', { nullable: false, comment: '문제 제목 또는 내용' })
  title: string;

  @Column('text', { nullable: true, comment: '문제 해설' })
  explanation: string;

  @Column({ type: 'text', nullable: true, comment: '문제에 대한 추가 정보' })
  additionalText: string;

  // Question <-> Answer (1:N 관계)
  @OneToMany(() => Answer, (answer) => answer.question)
  answers: Answer[];

  @ManyToOne(() => Unit, (unit) => unit.questions, { nullable: false })
  @JoinColumn({ name: 'unitId' })
  unit: Unit;

  @Column()
  unitId: number;

  @Column('bigint', { nullable: true })
  groupId: number | null;

  @ManyToOne(() => QuestionGroup, (group) => group.questions, {
    nullable: true,
  })
  @JoinColumn({ name: 'groupId' })
  group: QuestionGroup | null;

  @Column('int', { nullable: true })
  groupOrder: number | null;

  @Index('ix_question_source_job')
  @Column('bigint', { nullable: true })
  sourceImportJobId: number | null;

  @Column('varchar', { length: 255, nullable: true })
  sourceLabel: string | null;

  @Column('varchar', { length: 20, nullable: true })
  sourceNumber: string | null;

  @OneToMany(() => QuestionSessionMap, (qsm) => qsm.question)
  questionSessionMaps: QuestionSessionMap[];

  @OneToMany(() => PhotoMap, (photoMap) => photoMap.question)
  photoMaps: PhotoMap[];

  @OneToMany(() => QuestionWrong, (questionWrong) => questionWrong.question)
  questionWrongs: QuestionWrong[];
}

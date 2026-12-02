import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
} from 'typeorm';
import { BaseEntity } from './base.entity';
import { PhotoMap } from './photo-map.entity';
import { Question } from './question.entity';
import { Unit } from './unit.entity';

@Entity()
export class QuestionGroup extends BaseEntity {
  @Index('ix_question_group_unit')
  @Column('bigint')
  unitId: number;

  @ManyToOne(() => Unit, { nullable: false })
  @JoinColumn({ name: 'unitId' })
  unit: Unit;

  @Column('varchar', { length: 255, nullable: true })
  title: string | null;

  @Column('text', { nullable: true })
  passage: string | null;

  @Column('int', { default: 1 })
  version: number;

  @Column('bigint', { nullable: true })
  sourceImportJobId: number | null;

  @OneToMany(() => Question, (question) => question.group)
  questions: Question[];

  @OneToMany(() => PhotoMap, (photo) => photo.questionGroup)
  photoMaps: PhotoMap[];
}

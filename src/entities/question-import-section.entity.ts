import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import {
  SectionKindValues,
  SectionKind,
} from 'src/admin/question-import/types/import-draft';
@Entity()
@Index('ix_question_import_section_1', ['jobId'])
export class QuestionImportSection extends BaseEntity {
  @Column('bigint')
  jobId: number;

  @Column('int')
  orderIndex: number;

  @Column('enum', { enum: SectionKindValues })
  kind: SectionKind;

  @Column('varchar', { length: 255 })
  label: string;

  @Column('varchar', { nullable: true, length: 100 })
  round: string | null;

  @Column('varchar', { nullable: true, length: 100 })
  subject: string | null;

  @Column('json')
  sourceRange: { startRef: string; endRef: string };

  @Column('varchar', { nullable: true, length: 255 })
  suggestedUnitName: string | null;

  @Column('bigint', { nullable: true })
  suggestedUnitId: number | null;

  @Column('bigint', { nullable: true })
  unitId: number | null;

  @Column('varchar', { nullable: true, length: 255 })
  newUnitName: string | null;

  @Column('bigint', { nullable: true })
  linkedQuestionSectionId: number | null;

  @Column('int', { nullable: true })
  expectedCount: number | null;

  @Column('int', { nullable: true })
  itemCount: number | null;
}

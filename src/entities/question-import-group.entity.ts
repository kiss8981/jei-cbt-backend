import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { ImportSourceRef } from 'src/admin/question-import/types/import-draft';
@Entity()
@Index('uq_question_import_group_1', ['jobId', 'stableKey'], { unique: true })
export class QuestionImportGroup extends BaseEntity {
  @Column('bigint')
  jobId: number;

  @Column('bigint')
  sectionId: number;

  @Column('varchar', { length: 100 })
  stableKey: string;

  @Column('varchar', { nullable: true, length: 255 })
  title: string | null;

  @Column('text', { nullable: true })
  passage: string | null;

  @Column('json')
  assetIds: number[];

  @Column('json')
  sourceRef: ImportSourceRef;

  @Column('int', { default: 1 })
  version: number;

  @Column('bigint', { nullable: true })
  createdGroupId: number | null;
}

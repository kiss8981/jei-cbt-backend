import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
@Entity()
@Index('uq_question_import_commit_1', ['jobId', 'requestKey'], { unique: true })
export class QuestionImportCommit extends BaseEntity {
  @Column('bigint')
  jobId: number;

  @Column('varchar', { length: 64 })
  requestKey: string;

  @Column('char', { length: 64 })
  requestHash: string;

  @Column('json')
  itemRefs: { itemId: number; version: number }[];

  @Column('bigint')
  adminId: number;

  @Column('json')
  result: {
    questionIds: number[];
    groupIds: number[];
    unitIds: number[];
    count: number;
    skippedItemIds: number[];
    remaining?: { approved: number; held: number; pending: number };
  };
}

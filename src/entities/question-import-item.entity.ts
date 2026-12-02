import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import {
  SupportValues,
  Support,
  UnsupportedReasonValues,
  UnsupportedReason,
  ReviewStatusValues,
  ReviewStatus,
  ImportDraft,
  ImportIssue,
  AnswerEvidence,
  AnswerStatusValues,
  AnswerStatus,
  ImportSourceRef,
  ImportDuplicate,
  DuplicateDecisionValues,
  DuplicateDecision,
} from 'src/admin/question-import/types/import-draft';
@Entity()
@Index('ix_question_import_item_1', ['jobId', 'sectionId', 'orderIndex'])
@Index('ix_question_import_item_2', ['jobId', 'reviewStatus'])
@Index('ix_question_import_item_3', ['jobId', 'groupId'])
export class QuestionImportItem extends BaseEntity {
  @Column('bigint')
  jobId: number;

  @Column('bigint')
  sectionId: number;

  @Column('bigint', { nullable: true })
  groupId: number | null;

  @Column('int')
  orderIndex: number;

  @Column('int', { nullable: true })
  groupOrder: number | null;

  @Column('varchar', { length: 20 })
  sourceNumber: string;

  @Column('varchar', { length: 255 })
  titlePreview: string;

  @Column('enum', { enum: SupportValues })
  support: Support;

  @Column('enum', { nullable: true, enum: UnsupportedReasonValues })
  unsupportedReason: UnsupportedReason | null;

  @Column('enum', { enum: ReviewStatusValues, default: 'PENDING' })
  reviewStatus: ReviewStatus;

  @Column('bigint', { nullable: true })
  unitId: number | null;

  @Column('varchar', { nullable: true, length: 255 })
  newUnitName: string | null;

  @Column('json', { nullable: true })
  draft: ImportDraft | null;

  @Column('json', { nullable: true })
  aiDraft: ImportDraft | null;

  @Column('json')
  issues: ImportIssue[];

  @Column('json', { nullable: true })
  answerEvidence: AnswerEvidence[] | null;

  @Column('enum', { enum: AnswerStatusValues })
  answerStatus: AnswerStatus;

  @Column('decimal', { nullable: true, precision: 3, scale: 2 })
  confidence: number | null;

  @Column('json', { nullable: true })
  metadata: { subArea: string; standard: string } | null;

  @Column('json')
  sourceRef: ImportSourceRef;

  @Column('text', { nullable: true })
  normText: string | null;

  @Column('json', { nullable: true })
  contentSig: number[] | null;

  @Column('char', { length: 64 })
  bodyHash: string;

  @Column('char', { length: 64 })
  fullHash: string;

  @Column('json')
  duplicates: ImportDuplicate[];

  @Column('enum', { enum: DuplicateDecisionValues, default: 'NONE' })
  duplicateDecision: DuplicateDecision;

  @Column('boolean', { default: false })
  edited: boolean;

  @Column('int', { default: 1 })
  version: number;

  @Column('char', { nullable: true, length: 64 })
  approvedSnapshotHash: string | null;

  @Column('bigint', { nullable: true })
  decidedBy: number | null;

  @Column('datetime', { nullable: true })
  decidedAt: Date | null;

  @Column('datetime', { nullable: true })
  firstOpenedAt: Date | null;

  @Column('bigint', { nullable: true })
  commitId: number | null;

  @Column('bigint', { nullable: true })
  createdQuestionId: number | null;
}

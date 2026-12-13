import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import {
  FileTypeValues,
  FileType,
  JobStatusValues,
  JobStatus,
  ImportProgress,
} from 'src/admin/question-import/types/import-draft';
@Entity()
@Index('ix_question_import_job_1', ['adminId', 'createdAt'])
@Index('ix_question_import_job_2', ['status', 'createdAt'])
@Index('ix_question_import_job_3', ['fileSha256'])
@Index('ix_question_import_job_4', ['expiresAt'])
export class QuestionImportJob extends BaseEntity {
  @Column('datetime', { precision: 6, nullable: true })
  historyHiddenAt: Date | null;

  @Column('bigint')
  adminId: number;

  @Column('varchar', { length: 255 })
  originalName: string;

  @Column('enum', { enum: FileTypeValues })
  fileType: FileType;

  @Column('varchar', { length: 255 })
  fileKey: string;

  @Column('int')
  fileSize: number;

  @Column('char', { nullable: true, length: 64 })
  fileSha256: string | null;

  @Column('varchar', { nullable: true, length: 255 })
  answerFileName: string | null;

  @Column('enum', { nullable: true, enum: FileTypeValues })
  answerFileType: FileType | null;

  @Column('varchar', { nullable: true, length: 255 })
  answerFileKey: string | null;

  @Column('int', { nullable: true })
  answerFileSize: number | null;

  @Column('char', { nullable: true, length: 64 })
  answerFileSha256: string | null;

  @Column('enum', { enum: JobStatusValues, default: 'CREATED' })
  status: JobStatus;

  @Column('varchar', { nullable: true, length: 30 })
  stage: string | null;

  @Column('json', { nullable: true })
  progress: ImportProgress | null;

  @Column('bigint', { nullable: true })
  defaultUnitId: number | null;

  @Column('json', { nullable: true })
  stats: Record<string, unknown> | null;

  @Column('varchar', { nullable: true, length: 50 })
  errorCode: string | null;

  @Column('text', { nullable: true })
  errorMessage: string | null;

  @Column('int', { default: 0 })
  attempt: number;

  @Column('varchar', { nullable: true, length: 64 })
  lockedBy: string | null;

  @Column('datetime', { nullable: true })
  heartbeatAt: Date | null;

  @Column('datetime', { nullable: true })
  resumeAfter: Date | null;

  @Column('varchar', { nullable: true, length: 100 })
  aiModel: string | null;

  @Column('varchar', { nullable: true, length: 100 })
  cliVersion: string | null;

  @Column('varchar', { length: 50, default: '2026-11-v1' })
  pipelineVersion: string;

  @Column('json', { nullable: true })
  aiUsage: {
    calls: number;
    durationMs: number;
    inputTokens?: number;
    outputTokens?: number;
  } | null;

  @Column('datetime')
  lastActivityAt: Date;

  @Column('datetime')
  expiresAt: Date;

  @Column('bigint', { nullable: true })
  lastReviewedItemId: number | null;

  @Column('datetime', { nullable: true })
  startedAt: Date | null;

  @Column('datetime', { nullable: true })
  analyzedAt: Date | null;

  @Column('datetime', { nullable: true })
  completedAt: Date | null;
}

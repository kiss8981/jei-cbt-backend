import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import {
  AiStageValues,
  AiStage,
  ChunkStatusValues,
  ChunkStatus,
} from 'src/admin/question-import/types/import-draft';
@Entity()
@Index('uq_question_import_chunk_1', ['jobId', 'stage', 'chunkIndex'], {
  unique: true,
})
export class QuestionImportChunk extends BaseEntity {
  @Column('bigint')
  jobId: number;

  @Column('enum', { enum: AiStageValues })
  stage: AiStage;

  @Column('int')
  chunkIndex: number;

  @Column('char', { length: 64 })
  inputHash: string;

  @Column('enum', { enum: ChunkStatusValues, default: 'PENDING' })
  status: ChunkStatus;

  @Column('int', { default: 0 })
  attempt: number;

  @Column('int', { default: 0 })
  durationMs: number;

  @Column('json', { nullable: true })
  output: Record<string, unknown> | null;

  @Column('text', { nullable: true })
  error: string | null;
}

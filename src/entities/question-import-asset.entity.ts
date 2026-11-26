import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import {
  AssetKindValues,
  AssetKind,
} from 'src/admin/question-import/types/import-draft';
@Entity()
@Index('ix_question_import_asset_1', ['jobId', 'sha256'])
@Index('uq_question_import_asset_2', ['key'], { unique: true })
export class QuestionImportAsset extends BaseEntity {
  @Column('bigint')
  jobId: number;

  @Column('enum', { enum: AssetKindValues })
  kind: AssetKind;

  @Column('varchar', { length: 255 })
  key: string;

  @Column('varchar', { length: 50 })
  mimeType: string;

  @Column('int', { nullable: true })
  width: number | null;

  @Column('int', { nullable: true })
  height: number | null;

  @Column('int')
  size: number;

  @Column('char', { nullable: true, length: 64 })
  sha256: string | null;

  @Column('char', { nullable: true, length: 16 })
  dhash: string | null;

  @Column('json')
  sourceRef: Record<string, unknown>;
}

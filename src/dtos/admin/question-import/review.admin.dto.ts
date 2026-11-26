import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { QuestionType } from 'src/common/constants/question-type.enum';
import {
  DuplicateDecision,
  ImportDraft,
  ImportDraftAnswer,
} from 'src/admin/question-import/types/import-draft';

export const importReviewBuckets = [
  'todo',
  'later',
  'done',
  'skipped',
] as const;
export type ImportReviewBucket = (typeof importReviewBuckets)[number];

export class ImportReviewBucketQuery {
  @IsOptional()
  @IsIn(importReviewBuckets)
  bucket?: ImportReviewBucket;
}

class DraftAnswerDto implements ImportDraftAnswer {
  @IsString() @MaxLength(10000) content: string;
  @IsBoolean() isCorrect: boolean;
  @IsInt() @Min(0) orderIndex: number;
  @IsOptional() @IsString() @MaxLength(10000) rightContent?: string;
  @IsOptional() @IsInt() @Min(1) assetId?: number | null;
}
export class ImportDraftDto implements ImportDraft {
  @IsIn(
    Object.values(QuestionType).filter(
      (type) => type !== QuestionType.COMPLETION,
    ),
  )
  type: Exclude<QuestionType, QuestionType.COMPLETION>;
  @IsString() @MaxLength(16000) title: string;
  @IsOptional() @IsString() @MaxLength(16000) additionalText: string | null;
  @IsOptional() @IsString() @MaxLength(16000) explanation: string | null;
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => DraftAnswerDto)
  answers: DraftAnswerDto[];
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(1, { each: true })
  photoAssetIds: number[];
}
export class ImportVersionDto {
  @IsInt() @Min(1) version: number;
}
export class AssignImportUnitDto {
  @IsOptional() @IsInt() @Min(1) unitId?: number | null;
  @IsOptional() @IsString() @MaxLength(255) newUnitName?: string | null;
}
export class UpdateImportItemDto extends AssignImportUnitDto {
  @IsInt() @Min(1) version: number;
  @IsDefined()
  @ValidateNested()
  @Type(() => ImportDraftDto)
  draft: ImportDraftDto;
  @IsOptional() @IsBoolean() confirmAnswer?: boolean;
  @IsOptional() @IsBoolean() undoAnswer?: boolean;
}
export class ReviewImportItemDto extends ImportVersionDto {
  @IsIn(['APPROVE', 'HOLD', 'EXCLUDE', 'RESET']) action:
    | 'APPROVE'
    | 'HOLD'
    | 'EXCLUDE'
    | 'RESET';
  @IsOptional()
  @IsIn(['NONE', 'REGISTER', 'SKIP'])
  duplicateDecision?: DuplicateDecision;

  @IsOptional() @IsInt() @Min(1) liveGroupVersion?: number;
}
export class BulkReviewImportDto {
  @IsIn(['APPROVE', 'HOLD', 'EXCLUDE', 'RESET'])
  action: ReviewImportItemDto['action'];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  @Min(1, { each: true })
  itemIds?: number[];
  @IsOptional() @IsIn(['CLEAN']) filter?: 'CLEAN';
}
export class UpdateImportGroupDto extends ImportVersionDto {
  @IsOptional() @IsString() @MaxLength(255) title?: string | null;
  @IsOptional() @IsString() @MaxLength(16000) passage?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(1, { each: true })
  assetIds?: number[];
}
export class ImportAssetUploadDto {
  @IsString() @Length(1, 255) fileName: string;
  @IsIn(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff'])
  mimeType: string;
  @IsInt() @Min(1) size: number;
}

import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
  IsIn,
  IsDefined,
} from 'class-validator';
import {
  JobStatus,
  JobStatusValues,
} from 'src/admin/question-import/types/import-draft';

export class ImportUploadFileDto {
  @IsString()
  @Length(1, 255)
  fileName: string;

  @IsInt()
  @Min(1)
  fileSize: number;

  @IsString()
  @MaxLength(100)
  mimeType: string;

  @IsOptional()
  @Matches(/^[a-f\d]{64}$/i)
  sha256?: string;
}

export class CreateQuestionImportDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => ImportUploadFileDto)
  questionFile: ImportUploadFileDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ImportUploadFileDto)
  answerFile?: ImportUploadFileDto | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  defaultUnitId?: number;
}

export class QuestionImportListQuery {
  @IsOptional()
  @Matches(/^\d{1,7}$/)
  page?: string;

  @IsOptional()
  @Matches(/^\d{1,3}$/)
  limit?: string;

  @IsOptional()
  @IsIn(JobStatusValues)
  status?: JobStatus;

  @IsOptional()
  @IsIn(['true', 'false'])
  mine?: string;
}

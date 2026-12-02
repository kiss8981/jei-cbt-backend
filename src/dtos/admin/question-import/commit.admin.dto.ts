import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';

class ImportCommitItemDto {
  @IsInt() @Min(1) itemId: number;
  @IsInt() @Min(1) version: number;
}
export class CommitQuestionImportDto {
  @IsString() @Matches(/^[a-zA-Z0-9_-]{16,64}$/) requestKey: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ImportCommitItemDto)
  items: ImportCommitItemDto[];
  @IsOptional() @IsBoolean() acknowledgeWarnings?: boolean;
}

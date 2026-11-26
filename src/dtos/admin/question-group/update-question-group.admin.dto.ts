import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { UpdatePhotoMappingAdminDto } from '../upload/update-photo-mapping.admin.dto';

export class UpdateQuestionGroupAdminDto {
  @IsInt()
  @Min(1)
  version: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(16000)
  passage?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdatePhotoMappingAdminDto)
  photos?: UpdatePhotoMappingAdminDto[] | null;
}

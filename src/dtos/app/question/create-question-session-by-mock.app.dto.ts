import { IsArray, IsBoolean, IsEnum, IsNumber, IsOptional, ValidateIf } from 'class-validator';

export enum QuestionSessionByMockTypeEnum {
  UNIT = 'UNIT',
}

export class CreateQuestionSessionByMockAppDto {
  @IsOptional()
  @IsBoolean()
  timedStart?: boolean;

  @IsEnum(QuestionSessionByMockTypeEnum)
  type: QuestionSessionByMockTypeEnum;

  @IsArray()
  @IsNumber({}, { each: true })
  @ValidateIf((o) => o.type === QuestionSessionByMockTypeEnum.UNIT)
  unitIds: number[];

  @IsNumber()
  count: number;
}

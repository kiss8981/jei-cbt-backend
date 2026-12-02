import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class UpdateQuestionAdminDto {
  // @IsEnum(QuestionType, { message: '유효하지 않은 문제 유형입니다.' })
  // @IsNotEmpty({ message: '문제 유형은 필수입니다.' })
  // type: QuestionType; // 문제 유형 (enum)

  @IsNotEmpty({ message: '문제 제목/내용은 필수입니다.' })
  @IsString()
  title: string;
  // 네덜란드의 수도는 {0}이고, 프랑스의 수도는 {1}이다.
  // (빈칸형 문제의 경우 {0}, {1}과 같이 표시)
  // 면접형 문제의 경우 질문 내용
  // 진위형, 선다형, 연결형, 단답형 문제의 경우 문제 내용
  // (길이 제한 없음)

  @IsOptional()
  @IsString()
  explanation?: string; // 문제 해설

  @IsOptional()
  @IsString()
  additionalText?: string; // 문제에 대한 추가 정보 (문제 하단 표시)

  @IsOptional()
  answersForCorrectAnswerForTrueFalse?: boolean; // 진위형 정답

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateQuestionMultipleChoiceAdminDto)
  answersForMultipleChoice?: UpdateQuestionMultipleChoiceAdminDto[]; // 선다형 보기 목록

  @IsOptional()
  answersForMatching?: UpdateQuestionMatchingAdminDto[]; // 연결형 보기 목록

  @IsOptional()
  answersForShortAnswers?: UpdateQuestionSortAnswerAdminDto[]; // 단답형 정답 목록

  // @ValidateIf((o: EditQuestionAdminDto) => o.type == QuestionType.COMPLETION)
  // @ValidateNested({ each: true })
  // @Type(() => CreateQuestionCompletionAdminDto)
  // answersForCompletion?: CreateQuestionCompletionAdminDto[];

  @IsOptional()
  answersForMultipleShortAnswer?: UpdateQuestionMultipleShortAnswerAdminDto[];

  @IsOptional()
  answersForInterview?: string; // 면접형 정답

  @IsOptional()
  @IsNumber()
  groupId?: number | null;

  @IsOptional()
  @IsNumber()
  groupOrder?: number | null;
}

export class UpdateQuestionSortAnswerAdminDto {
  @IsNumber({}, { message: '정답 ID는 숫자여야 합니다.' })
  @IsOptional()
  id: number | null; // 정답 ID (기존 정답인 경우에만 필요, 새로 추가하는 정답은 null)

  @IsNotEmpty({ message: '정답 내용은 필수입니다.' })
  @IsString()
  content: string; // 정답 내용
}

export class UpdateQuestionMultipleShortAnswerAdminDto {
  @IsNumber({}, { message: '정답 ID는 숫자여야 합니다.' })
  @IsOptional()
  id: number | null; // 정답 ID (기존 정답인 경우에만 필요, 새로 추가하는 정답은 null)

  @IsNotEmpty({ message: '정답 내용은 필수입니다.' })
  @IsString()
  content: string; // 정답 내용

  @IsNumber()
  @IsOptional()
  orderIndex: number; // 빈칸 순서 (0부터 시작)
}

export class CreateQuestionCompletionAdminDto {
  @IsNotEmpty({ message: '보기 내용은 필수입니다.' })
  @IsString()
  content: string; // 보기 내용

  @IsBoolean({ message: '정답 여부는 true 또는 false여야 합니다.' })
  @IsNotEmpty({ message: '보기의 정답 여부는 필수입니다.' })
  isCorrect: boolean; // 정답 여부
}

export class UpdateQuestionMatchingAdminDto {
  @IsNumber()
  @IsOptional()
  leftItemId: number | null; // 왼쪽 항목 ID (기존 항목인 경우에만 필요, 새로 추가하는 항목은 null)

  @IsNumber()
  @IsOptional()
  pairingItemId: number | null; // 짝지어진 오른쪽 항목 ID (기존 항목인 경우에만 필요, 새로 추가하는 항목은 null)

  @IsString()
  @IsNotEmpty({ message: '연결형 문제의 왼쪽 항목은 필수입니다.' })
  leftItem: string; // 연결형 왼쪽 항목

  @IsString()
  @IsNotEmpty({ message: '연결형 문제의 오른쪽 항목은 필수입니다.' })
  rightItem: string; // 연결형 오른쪽 항목
}

export class UpdateQuestionMultipleChoiceAdminDto {
  @IsNumber()
  @IsOptional()
  id: number | null; // 보기 ID (기존 보기인 경우에만 필요, 새로 추가하는 보기는 null)

  @IsNotEmpty({ message: '보기 내용은 필수입니다.' })
  @IsString()
  content: string; // 보기 내용

  @IsBoolean({ message: '정답 여부는 true 또는 false여야 합니다.' })
  @IsNotEmpty({ message: '보기의 정답 여부는 필수입니다.' })
  isCorrect: boolean; // 정답 여부 // 여러 개 정답 가능

  @IsOptional()
  @IsString()
  imageKey?: string | null;
}

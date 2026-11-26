import { Expose } from 'class-transformer';
import { QuestionType } from 'src/common/constants/question-type.enum';

export class GetQuestionListAdminDto {
  @Expose()
  id: number;

  @Expose()
  type: QuestionType;

  @Expose()
  title: string;

  @Expose()
  unitId: number;

  @Expose()
  unitName: string;

  @Expose()
  createdAt: Date;

  @Expose()
  groupId: number | null;

  @Expose()
  sourceImportJobId: number | null;

  @Expose()
  sourceLabel: string | null;

  @Expose()
  sourceNumber: string | null;
}

/** 줄 단위 목록(view=rows)의 문제. 필터 조건에 맞은 문제는 matched가 true. */
export interface QuestionListRowQuestionAdminDto
  extends GetQuestionListAdminDto {
  groupOrder: number | null;
  matched: boolean;
}

/** 줄 단위 목록의 한 줄. 세트에 속하지 않은 문제 하나 또는 세트 하나. */
export interface QuestionListRowAdminDto {
  key: string;
  group: {
    id: number;
    title: string | null;
    passagePreview: string | null;
    questionCount: number;
  } | null;
  questions: QuestionListRowQuestionAdminDto[];
}

export interface QuestionListRowsAdminDto {
  items: QuestionListRowAdminDto[];
  /** 줄 수(페이지 계산용) */
  totalCount: number;
  perPage: number;
  pageNum: number;
  /** 줄에 담긴 문제 수(세트는 구성원 전체) */
  totalQuestions: number;
  totalGroups: number;
}

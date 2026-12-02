import { QuestionType } from 'src/common/constants/question-type.enum';

export interface ImportDraftAnswer {
  content: string;
  isCorrect: boolean;
  orderIndex: number;
  rightContent?: string;
  assetId?: number | null;
}
export interface ImportDraft {
  type: Exclude<QuestionType, QuestionType.COMPLETION>;
  title: string;
  additionalText: string | null;
  explanation: string | null;
  answers: ImportDraftAnswer[];
  photoAssetIds: number[];
}
export interface ImportIssue {
  code: string;
  severity: 'error' | 'warning' | 'info';
  field?: string;
  message: string;
  data?: Record<string, unknown>;
}
export interface ImportSourceRef {
  blockIds?: string[];
  pages?: { page: number; bbox: number[] }[];
}
export interface AnswerEvidence {
  source:
    | 'SECTION_TABLE'
    | 'ROUND_TABLE'
    | 'COMBINED_TABLE'
    | 'ANSWER_FILE'
    | 'INLINE'
    | 'MANUAL';
  label: string;
  raw: string;
  normalized: string;
  ref:
    | { blockId: string; cell?: { r: number; c: number } }
    | { page: number; bbox: number[] }
    | null;
  confirmedBy?: number;
  confirmedAt?: string;
  note?: string;
  undo?: {
    draftHash: string;
    version: number;
    status: AnswerStatus;
    edited: boolean;
  };
}
export type DuplicateGrade =
  | 'SAME_UNIT_EXACT'
  | 'OTHER_UNIT_EXACT'
  | 'ANSWER_MISMATCH'
  | 'NEAR'
  | 'HINT';
export interface ImportDuplicate {
  grade: DuplicateGrade;
  questionId?: number;
  itemId?: number;
  score: number;
  notes: string[];
}
export interface ImportProgress {
  stage: string;
  done: number;
  total: number;
  message: string;
}

export const FileTypeValues = ['HWPX', 'PDF'] as const;
export type FileType = (typeof FileTypeValues)[number];

export const JobStatusValues = [
  'CREATED',
  'QUEUED',
  'EXTRACTING',
  'ANALYZING',
  'MATCHING',
  'REVIEW_READY',
  'COMPLETED',
  'FAILED',
  'WAITING_AI',
  'CANCELED',
  'EXPIRED',
] as const;
export type JobStatus = (typeof JobStatusValues)[number];

export const SectionKindValues = [
  'QUESTIONS',
  'ANSWER_KEY',
  'ITEM_METADATA',
  'LISTENING_SCRIPT',
  'EXPLANATIONS',
  'COVER',
  'TOC',
  'OTHER',
] as const;
export type SectionKind = (typeof SectionKindValues)[number];

export const SupportValues = ['SUPPORTED', 'UNSUPPORTED'] as const;
export type Support = (typeof SupportValues)[number];

export const UnsupportedReasonValues = [
  'LISTENING_AUDIO',
  'LISTENING_VIDEO',
  'DRAG_DROP',
  'COMBO_BOX',
  'COMPOSITE_ANSWER',
  'DEPENDS_ON_PREVIOUS',
  'NO_CONTENT',
  'OTHER',
] as const;
export type UnsupportedReason = (typeof UnsupportedReasonValues)[number];

export const ReviewStatusValues = [
  'PENDING',
  'APPROVED',
  'HELD',
  'EXCLUDED',
  'REGISTERED',
] as const;
export type ReviewStatus = (typeof ReviewStatusValues)[number];

export const AnswerStatusValues = [
  'AGREED',
  'SINGLE',
  'PARTIAL_MISSING',
  'CONFLICT',
  'NONE',
  'MANUAL',
] as const;
export type AnswerStatus = (typeof AnswerStatusValues)[number];

export const DuplicateDecisionValues = ['NONE', 'REGISTER', 'SKIP'] as const;
export type DuplicateDecision = (typeof DuplicateDecisionValues)[number];

export const AssetKindValues = [
  'SOURCE_QUESTION',
  'SOURCE_ANSWER',
  'EMBEDDED',
  'TABLE_RENDER',
  'PAGE_RENDER',
  'CROP',
  'MANUAL',
] as const;
export type AssetKind = (typeof AssetKindValues)[number];

export const AiStageValues = ['OUTLINE', 'SEGMENT', 'ANSWERS'] as const;
export type AiStage = (typeof AiStageValues)[number];

export const ChunkStatusValues = ['PENDING', 'DONE', 'FAILED'] as const;
export type ChunkStatus = (typeof ChunkStatusValues)[number];

import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { JobStatus } from '../types/import-draft';

export const ANALYZE_IMPORT_JOB = Symbol('ANALYZE_IMPORT_JOB');

export interface ImportStageContext {
  signal: AbortSignal;
  lease: string;
  progress(
    status: Extract<JobStatus, 'EXTRACTING' | 'ANALYZING' | 'MATCHING'>,
    stage: string,
    done: number,
    total: number,
    message: string,
  ): Promise<void>;
  update(fields: Partial<QuestionImportJob>): Promise<void>;
}
export type AnalyzeImportJob = (
  job: QuestionImportJob,
  context: ImportStageContext,
) => Promise<void>;

export class ImportAiWait extends Error {
  constructor(readonly kind: 'AUTH' | 'QUOTA') {
    super(kind);
  }
}

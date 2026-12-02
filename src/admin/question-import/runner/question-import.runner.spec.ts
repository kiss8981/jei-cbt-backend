import { QuestionImportRunner } from './question-import.runner';
import { QuestionImportJobRepository } from 'src/repositories/question-import-job.repository';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { AnalyzeImportJob, ImportStageContext } from './import-stage-context';

describe('import cron', () => {
  const job = { id: 7, status: 'QUEUED', attempt: 0 } as QuestionImportJob;

  it('claims an uploaded job and moves it to review after the fake pipeline finishes', async () => {
    let status = job.status;
    const jobs = {
      recoverStale: async () => undefined,
      claim: async () => {
        if (status !== 'QUEUED') return null;
        status = 'EXTRACTING';
        return job;
      },
      updateLease: async (
        _id: number,
        _lease: string,
        fields: Partial<QuestionImportJob>,
      ) => {
        if (fields.status) status = fields.status;
        return true;
      },
    } as unknown as QuestionImportJobRepository;
    const stages = jest.fn(
      async (_job: QuestionImportJob, context: ImportStageContext) => {
        await context.progress('MATCHING', 'MATCH', 1, 1, '분석 완료');
      },
    ) satisfies AnalyzeImportJob;
    const runner = new QuestionImportRunner(jobs, stages);
    await runner.tick();
    await runner.waitForIdle();

    expect(stages).toHaveBeenCalledTimes(1);
    expect(status).toBe('REVIEW_READY');
  });
  it('aborts a claimed job promptly when cancellation is requested', async () => {
    let claimed = false;
    let started: (signal: AbortSignal) => void;
    const entered = new Promise<AbortSignal>((resolve) => {
      started = resolve;
    });
    const updates: Partial<QuestionImportJob>[] = [];
    const jobs = {
      recoverStale: async () => undefined,
      claim: async () => {
        if (claimed) return null;
        claimed = true;
        return job;
      },
      updateLease: async (
        _id: number,
        _lease: string,
        fields: Partial<QuestionImportJob>,
      ) => {
        updates.push(fields);
        return true;
      },
    } as unknown as QuestionImportJobRepository;
    const runner = new QuestionImportRunner(jobs, async (_job, context) => {
      await new Promise<void>((resolve) => {
        context.signal.addEventListener('abort', () => resolve(), {
          once: true,
        });
        started(context.signal);
      });
    });
    await runner.poll(1);
    const signal = await entered;
    runner.cancel(Number(job.id));
    await runner.waitForIdle();
    expect(signal.aborted).toBe(true);
    expect(updates.some((fields) => fields.status === 'REVIEW_READY')).toBe(
      false,
    );
  });
});

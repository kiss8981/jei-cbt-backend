import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from '@nestjs/common';
import { CodexError } from 'src/external/codex/codex.cli.adapter';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportJobRepository } from 'src/repositories/question-import-job.repository';
import { questionImportConfig } from '../question-import.config';
import {
  ANALYZE_IMPORT_JOB,
  AnalyzeImportJob,
  ImportAiWait,
} from './import-stage-context';

@Injectable()
export class QuestionImportRunner implements OnApplicationShutdown {
  private readonly logger = new Logger(QuestionImportRunner.name);
  private readonly active = new Map<
    string,
    { task: Promise<void>; abort: AbortController; jobId: number }
  >();
  private polling = false;

  constructor(
    private readonly jobs: QuestionImportJobRepository,
    @Inject(ANALYZE_IMPORT_JOB) private readonly analyze: AnalyzeImportJob,
  ) {}

  @Cron('*/5 * * * * *')
  async tick() {
    await this.poll(questionImportConfig().concurrency);
  }

  async poll(limit: number) {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.jobs.recoverStale(new Date());
      while (this.active.size < limit) {
        const lease = randomUUID();
        const job = await this.jobs.claim(lease, new Date());
        if (!job) break;
        const abort = new AbortController();
        const task = this.run(job, lease, abort)
          .catch(() =>
            this.logger.warn(
              `가져오기 작업 ${job.id} 상태를 저장하지 못했습니다.`,
            ),
          )
          .finally(() => this.active.delete(lease));
        this.active.set(lease, { task, abort, jobId: Number(job.id) });
      }
    } finally {
      this.polling = false;
    }
  }

  async waitForIdle() {
    await Promise.all([...this.active.values()].map(({ task }) => task));
  }

  cancel(jobId: number) {
    for (const running of this.active.values())
      if (running.jobId === jobId) running.abort.abort();
  }

  onApplicationShutdown() {
    for (const running of this.active.values()) running.abort.abort();
  }

  private async run(
    job: QuestionImportJob,
    lease: string,
    abort: AbortController,
  ) {
    const update = async (fields: Partial<QuestionImportJob>) => {
      abort.signal.throwIfAborted();
      if (!(await this.jobs.updateLease(job.id, lease, fields))) {
        abort.abort();
        abort.signal.throwIfAborted();
      }
    };
    const heartbeat = setInterval(() => {
      void update({ heartbeatAt: new Date() }).catch(() => abort.abort());
    }, 15_000);
    heartbeat.unref();
    try {
      await update({
        stage: 'EXTRACT',
        progress: {
          stage: 'EXTRACT',
          done: 0,
          total: 1,
          message: '원문을 읽는 중입니다.',
        },
      });
      await this.analyze(job, {
        signal: abort.signal,
        lease,
        update,
        progress: (status, stage, done, total, message) =>
          update({
            status,
            stage,
            progress: { stage, done, total, message },
            heartbeatAt: new Date(),
          }),
      });
      await update({
        status: 'REVIEW_READY',
        analyzedAt: new Date(),
        stage: null,
        lockedBy: null,
        progress: {
          stage: 'DONE',
          done: 1,
          total: 1,
          message: '검토할 수 있습니다.',
        },
      });
    } catch (error) {
      if (abort.signal.aborted) return;
      const waiting = error instanceof ImportAiWait;
      const auth = waiting && error.kind === 'AUTH';
      const quota = waiting && error.kind === 'QUOTA';
      const overLimit =
        quota &&
        job.startedAt &&
        Date.now() - new Date(job.startedAt).getTime() >= 86_400_000;
      const errorCode = auth
        ? 'IMPORT_AI_AUTH_REQUIRED'
        : quota
          ? 'IMPORT_AI_QUOTA'
          : 'IMPORT_AI_UNAVAILABLE';
      const errorMessage =
        error instanceof CustomHttpException
          ? error.getResponse()['message']
          : overLimit
            ? 'AI 사용량 대기가 하루를 넘었습니다. 다시 시도해 주세요.'
            : error instanceof CodexError && error.kind === 'INVALID_OUTPUT'
              ? 'AI 응답이 문항 형식 또는 원문 참조 검사를 통과하지 못했습니다. 분석을 다시 시도해 주세요.'
              : error instanceof CodexError && error.kind === 'TIMEOUT'
                ? 'AI 분석 응답 시간이 초과되었습니다. 다시 시도해 주세요.'
                : ErrorCodes[errorCode].message;
      await this.jobs.updateLease(job.id, lease, {
        status: waiting && !overLimit ? 'WAITING_AI' : 'FAILED',
        errorCode,
        errorMessage,
        lockedBy: null,
        attempt: job.attempt + 1,
        resumeAfter:
          quota && !overLimit
            ? new Date(
                Date.now() + Math.min(360, 15 * 2 ** job.attempt) * 60_000,
              )
            : null,
      });
    } finally {
      clearInterval(heartbeat);
    }
  }
}

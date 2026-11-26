import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import {
  EntityManager,
  In,
  LessThan,
  LessThanOrEqual,
  MoreThan,
  IsNull,
} from 'typeorm';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';

export const runningImportStatuses = [
  'EXTRACTING',
  'ANALYZING',
  'MATCHING',
] as const;

@Injectable()
export class QuestionImportJobRepository {
  constructor(@InjectEntityManager() private readonly manager: EntityManager) {}

  async claim(lease: string, now: Date, manager = this.manager) {
    const candidate = await manager.findOne(QuestionImportJob, {
      where: [
        { status: 'QUEUED', expiresAt: MoreThan(now) },
        {
          status: 'WAITING_AI',
          resumeAfter: LessThanOrEqual(now),
          expiresAt: MoreThan(now),
        },
      ],
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    if (!candidate) return null;
    const updated = await manager.update(
      QuestionImportJob,
      {
        id: candidate.id,
        status: candidate.status,
        resumeAfter:
          candidate.resumeAfter == null ? IsNull() : candidate.resumeAfter,
      },
      {
        status: 'EXTRACTING',
        lockedBy: lease,
        heartbeatAt: now,
        startedAt: candidate.startedAt ?? now,
        resumeAfter: null,
        errorCode: null,
        errorMessage: null,
      },
    );
    return updated.affected === 1 ? candidate : null;
  }

  async updateLease(
    id: number,
    lease: string,
    update: Partial<QuestionImportJob>,
    manager = this.manager,
  ) {
    const result = await manager.update(
      QuestionImportJob,
      {
        id,
        lockedBy: lease,
        status: In([...runningImportStatuses]),
      },
      update as Parameters<EntityManager['update']>[2],
    );
    return result.affected === 1;
  }

  async recoverStale(now: Date, manager = this.manager) {
    const stale = {
      status: In([...runningImportStatuses]),
      heartbeatAt: LessThan(new Date(now.getTime() - 120_000)),
    };
    await manager.update(
      QuestionImportJob,
      { ...stale, attempt: MoreThan(2) },
      {
        status: 'FAILED',
        lockedBy: null,
        heartbeatAt: null,
        errorCode: 'IMPORT_INVALID_STATE',
        errorMessage:
          '분석이 여러 번 중단됐습니다. 잠시 후 다시 시도해 주세요.',
      },
    );
    await manager.update(
      QuestionImportJob,
      { ...stale, attempt: LessThanOrEqual(2) },
      {
        status: 'QUEUED',
        lockedBy: null,
        heartbeatAt: null,
        attempt: () => 'attempt + 1',
      },
    );
  }
}

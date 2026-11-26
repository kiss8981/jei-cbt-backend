import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, LessThanOrEqual } from 'typeorm';
import { readdir, rm, stat } from 'fs/promises';
import { isAbsolute, relative, resolve } from 'path';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { QuestionImportChunk } from 'src/entities/question-import-chunk.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { questionImportConfig } from '../question-import.config';

const oneDay = 86_400_000;

@Injectable()
export class QuestionImportCleanup {
  private readonly logger = new Logger(QuestionImportCleanup.name);

  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly storage: AwsS3ApiAdapter,
  ) {}

  @Cron('0 0 4 * * *', { waitForCompletion: true })
  async cleanup() {
    const config = questionImportConfig();
    const now = new Date();
    const jobs = await this.manager.find(QuestionImportJob, {
      where: [
        { expiresAt: LessThanOrEqual(now) },
        {
          status: 'CREATED',
          createdAt: LessThanOrEqual(new Date(now.getTime() - oneDay)),
        },
        { stage: In(['PURGE', 'PURGE_CREATED']) },
      ],
      order: { id: 'ASC' },
    });
    for (const job of jobs) {
      try {
        await this.expire(Number(job.id), now);
      } catch {
        this.logger.warn(
          `만료 작업 ${job.id} 정리를 다음 주기에 다시 시도합니다.`,
        );
      }
    }
    await Promise.allSettled([
      this.sweepOrphanImages(now),
      this.sweepWorkDirs(config.workDir, now),
    ]).then((results) => {
      if (results.some((result) => result.status === 'rejected'))
        this.logger.warn('가져오기 임시 파일 일부를 정리하지 못했습니다.');
    });
  }

  async expire(jobId: number, now: Date) {
    const job = await this.manager.transaction(async (manager) => {
      const job = await manager.findOne(QuestionImportJob, {
        where: { id: jobId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !job ||
        (!job.stage?.startsWith('PURGE') &&
          job.expiresAt > now &&
          !(
            job.status === 'CREATED' &&
            job.createdAt.getTime() <= now.getTime() - oneDay
          ))
      )
        return null;
      if (job.status === 'EXPIRED' && !job.stage?.startsWith('PURGE'))
        return null;
      const abandoned =
        job.status === 'CREATED' || job.stage === 'PURGE_CREATED';
      await manager.update(QuestionImportJob, jobId, {
        status: 'EXPIRED',
        stage: abandoned ? 'PURGE_CREATED' : 'PURGE',
        lockedBy: null,
        heartbeatAt: null,
        resumeAfter: null,
      });
      return { abandoned };
    });
    if (!job) return;
    await this.storage.deletePrefix(`imports/${jobId}/`);
    await this.manager.transaction(async (manager) => {
      await manager.update(
        QuestionImportItem,
        { jobId },
        {
          draft: null,
          aiDraft: null,
          answerEvidence: null,
          normText: null,
          contentSig: null,
          issues: [],
          duplicates: [],
          approvedSnapshotHash: null,
          metadata: null,
          sourceRef: {},
        },
      );
      await manager.update(
        QuestionImportGroup,
        { jobId },
        { passage: null, assetIds: [], sourceRef: {} },
      );
      await manager.update(
        QuestionImportChunk,
        { jobId },
        { output: null, error: null },
      );
      await manager.delete(QuestionImportAsset, { jobId });
      if (job.abandoned) await manager.softDelete(QuestionImportJob, jobId);
      else await manager.update(QuestionImportJob, jobId, { stage: null });
    });
  }

  private async sweepOrphanImages(now: Date) {
    const old = (await this.storage.listPrefix('question/imported/')).filter(
      (object) =>
        object.lastModified != null &&
        object.lastModified.getTime() < now.getTime() - oneDay,
    );
    for (let offset = 0; offset < old.length; offset += 500) {
      const keys = old.slice(offset, offset + 500).map((object) => object.key);
      const mapped = new Set(
        (
          await this.manager.find(PhotoMap, {
            where: { key: In(keys) },
            select: ['key'],
          })
        ).map((row) => row.key),
      );
      for (const key of keys)
        if (!mapped.has(key)) await this.storage.deleteObject(key);
    }
  }

  private async sweepWorkDirs(directory: string, now: Date) {
    const root = resolve(directory);
    const entries = await readdir(root, { withFileTypes: true }).catch(
      (error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      },
    );
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^job-\d+-[a-zA-Z0-9]+$/.test(entry.name))
        continue;
      const path = resolve(root, entry.name);
      const child = relative(root, path);
      if (!child || isAbsolute(child) || child.startsWith('..')) continue;
      if ((await stat(path)).mtimeMs < now.getTime() - oneDay)
        await rm(path, { force: true, recursive: true });
    }
  }
}

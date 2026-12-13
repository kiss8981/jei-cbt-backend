import { Injectable, Optional } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, In, IsNull } from 'typeorm';
import { extname, basename } from 'path';
import { QuestionImportChunk } from 'src/entities/question-import-chunk.entity';
import { QuestionImportGroup } from 'src/entities/question-import-group.entity';
import { QuestionImportItem } from 'src/entities/question-import-item.entity';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { QuestionImportSection } from 'src/entities/question-import-section.entity';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { QuestionImportCommit } from 'src/entities/question-import-commit.entity';
import { AdminUser } from 'src/entities/admin-user.entity';
import { Unit } from 'src/entities/unit.entity';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { QuestionImportRunner } from './runner/question-import.runner';
import { runningImportStatuses } from 'src/repositories/question-import-job.repository';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import {
  CreateQuestionImportDto,
  ImportUploadFileDto,
  QuestionImportListQuery,
} from 'src/dtos/admin/question-import/question-import.admin.dto';
import {
  activity,
  importMagic,
  importMime,
  questionImportConfig,
} from './question-import.config';
import { FileType, JobStatus } from './types/import-draft';

@Injectable()
export class AdminQuestionImportService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly storage: AwsS3ApiAdapter,
    @Optional() private readonly runner?: QuestionImportRunner,
  ) {}

  private file(file: ImportUploadFileDto) {
    if (!file) throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    const extension = extname(file.fileName).toLowerCase();
    if (extension === '.hwp')
      throw new CustomHttpException(ErrorCodes.IMPORT_HWP_NOT_SUPPORTED);
    if (extension !== '.hwpx' && extension !== '.pdf')
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    if (!Number.isSafeInteger(file.fileSize) || file.fileSize < 1)
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    if (file.fileSize > questionImportConfig().maxBytes)
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
    return {
      type: (extension === '.hwpx' ? 'HWPX' : 'PDF') as FileType,
      extension,
      name: basename(file.fileName.replace(/\\/g, '/')),
      size: file.fileSize,
      sha: file.sha256?.toLowerCase() ?? null,
    };
  }

  async create(adminId: number, dto: CreateQuestionImportDto) {
    const question = this.file(dto.questionFile);
    const answer = dto.answerFile ? this.file(dto.answerFile) : null;
    if (
      dto.defaultUnitId &&
      !(await this.manager.existsBy(Unit, { id: dto.defaultUnitId }))
    )
      throw new CustomHttpException(ErrorCodes.UNIT_NOT_FOUND);
    const duplicate =
      question.sha &&
      (await this.manager.findOne(QuestionImportJob, {
        where: { fileSha256: question.sha },
        order: { id: 'DESC' },
      }));
    return this.manager.transaction(async (manager) => {
      const job = await manager.save(QuestionImportJob, {
        adminId,
        originalName: question.name,
        fileType: question.type,
        fileKey: '',
        fileSize: question.size,
        fileSha256: question.sha,
        answerFileName: answer?.name ?? null,
        answerFileType: answer?.type ?? null,
        answerFileSize: answer?.size ?? null,
        answerFileSha256: answer?.sha ?? null,
        defaultUnitId: dto.defaultUnitId ?? null,
        status: 'CREATED',
        ...activity(),
      });
      const key = `imports/${job.id}/source-question${question.extension}`;
      const answerKey =
        answer && `imports/${job.id}/source-answer${answer.extension}`;
      const upload = async (key: string, type: FileType) => {
        const contentType = importMime(type);
        const url = await this.storage.getUploadPresignedUrl(
          key,
          contentType,
          900,
          'private',
        );
        return { url, key, contentType };
      };
      const questionUpload = await upload(key, question.type);
      const answerUpload = answerKey && (await upload(answerKey, answer.type));
      await manager.update(QuestionImportJob, job.id, {
        fileKey: key,
        answerFileKey: answerKey,
      });
      return {
        jobId: Number(job.id),
        questionUpload,
        answerUpload,
        duplicateOfJobId: duplicate ? Number(duplicate.id) : null,
        expiresAt: job.expiresAt,
      };
    });
  }

  async start(id: number) {
    const snapshot = await this.getJob(id);
    if (snapshot.status !== 'CREATED') {
      if (
        snapshot.status === 'QUEUED' ||
        runningImportStatuses.some((state) => state === snapshot.status)
      )
        return this.describe(snapshot);
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    }
    const verify = async (key: string, type: FileType, size: number) => {
      const actual = await this.storage.getObjectSize(key);
      if (actual !== size || actual > questionImportConfig().maxBytes)
        throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
      if (!importMagic(type, await this.storage.getObjectRange(key, 0, 7)))
        throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    };
    await verify(snapshot.fileKey, snapshot.fileType, snapshot.fileSize);
    if (snapshot.answerFileKey)
      await verify(
        snapshot.answerFileKey,
        snapshot.answerFileType,
        snapshot.answerFileSize,
      );

    const query = this.manager.connection.createQueryRunner();
    await query.connect();
    let locked = false;
    try {
      const [lock] = await query.query(
        "SELECT GET_LOCK(CONCAT(LEFT(DATABASE(), 40), ':question_import_queue'), 5) AS acquired",
      );
      locked = Number(lock.acquired) === 1;
      if (!locked)
        throw new CustomHttpException(ErrorCodes.IMPORT_TOO_MANY_JOBS);
      await query.startTransaction();
      const manager = query.manager;
      const job = await this.getJob(id, manager, true);
      if (job.status === 'CREATED') {
        const count = await manager.count(QuestionImportJob, {
          where: { status: In(['QUEUED', ...runningImportStatuses]) },
        });
        if (count >= 5)
          throw new CustomHttpException(ErrorCodes.IMPORT_TOO_MANY_JOBS);
        const assets = [
          {
            jobId: job.id,
            kind: 'SOURCE_QUESTION' as const,
            key: job.fileKey,
            mimeType: importMime(job.fileType),
            size: job.fileSize,
            sha256: job.fileSha256,
            sourceRef: {},
          },
        ];
        if (job.answerFileKey) {
          await manager.insert(QuestionImportAsset, {
            jobId: job.id,
            kind: 'SOURCE_ANSWER',
            key: job.answerFileKey,
            mimeType: importMime(job.answerFileType),
            size: job.answerFileSize,
            sha256: job.answerFileSha256,
            sourceRef: {},
          });
        }
        await manager.insert(QuestionImportAsset, assets);
        await manager.update(QuestionImportJob, id, { status: 'QUEUED' });
      } else if (
        job.status !== 'QUEUED' &&
        !runningImportStatuses.some((state) => state === job.status)
      ) {
        throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
      }
      await query.commitTransaction();
    } catch (error) {
      if (query.isTransactionActive) await query.rollbackTransaction();
      throw error;
    } finally {
      try {
        if (locked)
          await query.query(
            "SELECT RELEASE_LOCK(CONCAT(LEFT(DATABASE(), 40), ':question_import_queue'))",
          );
      } finally {
        await query.release();
      }
    }
    return this.detail(id);
  }

  async list(adminId: number, query: QuestionImportListQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(query.limit) || 25));
    const [jobs, totalCount] = await this.manager.findAndCount(
      QuestionImportJob,
      {
        where: {
          historyHiddenAt: IsNull(),
          ...(query.mine === 'true' ? { adminId } : {}),
          ...(query.status ? { status: query.status } : {}),
        },
        skip: (page - 1) * limit,
        take: limit,
        order: { id: 'DESC' },
      },
    );
    const ids = [...new Set(jobs.map((job) => job.adminId))];
    const admins = ids.length
      ? await this.manager.find(AdminUser, {
          where: { id: In(ids) },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(
      admins.map((admin) => [String(admin.id), admin.name]),
    );
    return {
      totalCount,
      pageNum: page,
      perPage: limit,
      items: jobs.map((job) => ({
        ...this.describe(job),
        uploader: names.get(String(job.adminId)) ?? null,
      })),
    };
  }

  async getJob(id: number, manager = this.manager, lock = false) {
    const job = await manager.findOne(QuestionImportJob, {
      where: { id },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!job) throw new CustomHttpException(ErrorCodes.IMPORT_JOB_NOT_FOUND);
    return job;
  }

  async detail(id: number) {
    const job = await this.getJob(id);
    const sections = await this.manager.find(QuestionImportSection, {
      where: { jobId: id },
      order: { orderIndex: 'ASC' },
    });
    const commits = await this.manager.find(QuestionImportCommit, {
      where: { jobId: id },
      order: { id: 'ASC' },
    });
    const groups =
      job.status === 'REVIEW_READY'
        ? await this.manager.findBy(QuestionImportGroup, { jobId: id })
        : [];
    const groupMembers = groups.length
      ? await this.manager.find(QuestionImportItem, {
          where: { jobId: id, groupId: In(groups.map((group) => group.id)) },
          select: [
            'id',
            'groupId',
            'groupOrder',
            'sourceNumber',
            'reviewStatus',
          ],
          order: { groupOrder: 'ASC', id: 'ASC' },
        })
      : [];
    return {
      ...this.describe(job),
      sections,
      groups: groups.map((group) => ({
        ...group,
        members: groupMembers.filter(
          (item) => String(item.groupId) === String(group.id),
        ),
      })),
      commits,
      reconciliation: job.stats?.reconciliation ?? [],
    };
  }

  async transition(id: number, action: 'cancel' | 'retry' | 'complete') {
    const transitions: Record<
      typeof action,
      { from: JobStatus[]; to: JobStatus }
    > = {
      cancel: {
        from: ['CREATED', 'QUEUED', ...runningImportStatuses, 'WAITING_AI'],
        to: 'CANCELED',
      },
      retry: { from: ['FAILED', 'WAITING_AI'], to: 'QUEUED' },
      complete: { from: ['REVIEW_READY'], to: 'COMPLETED' },
    };
    const { from, to } = transitions[action];
    const current = await this.getJob(id);
    if (current.status === to) return this.detail(id);
    if (current.expiresAt <= new Date() || !from.includes(current.status))
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const updated = await this.manager.update(
      QuestionImportJob,
      { id, status: current.status },
      {
        status: to,
        lockedBy: null,
        heartbeatAt: null,
        resumeAfter: null,
        ...(action === 'retry'
          ? { errorCode: null, errorMessage: null, attempt: 0, startedAt: null }
          : {}),
        ...(action === 'complete'
          ? { completedAt: new Date(), ...activity() }
          : {}),
      },
    );
    if (updated.affected !== 1)
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    if (action === 'cancel') this.runner?.cancel(id);
    return this.detail(id);
  }

  async hideHistory(id: number) {
    await this.manager.transaction(async (manager) => {
      const job = await this.getJob(id, manager, true);
      if (job.historyHiddenAt) return;
      if (
        ['QUEUED', 'WAITING_AI', ...runningImportStatuses].includes(job.status)
      )
        throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
      await manager.update(QuestionImportJob, id, {
        historyHiddenAt: new Date(),
      });
    });
    return {};
  }

  async delete(id: number) {
    await this.manager.transaction(async (manager) => {
      const job = await this.getJob(id, manager, true);
      if (
        ['QUEUED', ...runningImportStatuses].some(
          (state) => state === job.status,
        ) ||
        (await manager.existsBy(QuestionImportCommit, { jobId: id }))
      )
        throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
      await this.storage.deletePrefix(`imports/${id}/`);
      await manager.delete(QuestionImportItem, { jobId: id });
      await manager.delete(QuestionImportChunk, { jobId: id });
      await manager.delete(QuestionImportGroup, { jobId: id });
      await manager.delete(QuestionImportSection, { jobId: id });
      await manager.delete(QuestionImportAsset, { jobId: id });
      await manager.softDelete(QuestionImportJob, id);
    });
    return {};
  }

  async assetUrl(id: number, assetId: number) {
    const job = await this.getJob(id);
    if (job.status === 'EXPIRED' || job.expiresAt <= new Date())
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const asset = await this.manager.findOneBy(QuestionImportAsset, {
      id: assetId,
      jobId: id,
    });
    if (!asset || !asset.key.startsWith(`imports/${id}/`))
      throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
    const ttl = Math.min(
      900,
      Math.floor((new Date(job.expiresAt).getTime() - Date.now()) / 1000),
    );
    if (ttl < 1) throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const url = await this.storage.getDownloadPresignedUrl(asset.key, ttl);
    return { url, expiresAt: new Date(Date.now() + ttl * 1000) };
  }

  private describe(job: QuestionImportJob) {
    return {
      id: Number(job.id),
      adminId: Number(job.adminId),
      originalName: job.originalName,
      answerFileName: job.answerFileName,
      fileType: job.fileType,
      status: job.status,
      stage: job.stage,
      progress: job.progress,
      defaultUnitId: job.defaultUnitId,
      stats: job.stats,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      resumeAfter: job.resumeAfter,
      expiresAt: job.expiresAt,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      lastReviewedItemId: job.lastReviewedItemId,
    };
  }
}

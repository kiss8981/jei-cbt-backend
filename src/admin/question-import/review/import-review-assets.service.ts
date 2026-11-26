import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { ImportAssetUploadDto } from 'src/dtos/admin/question-import/review.admin.dto';
import { AdminQuestionImportService } from '../admin.question-import.service';
import { normalizeImportImage } from '../extract/image.util';

const maxImageBytes = 10 * 1024 ** 2;
export const imageExtensions = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/tiff': 'tif',
};

@Injectable()
export class ImportReviewAssetsService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly jobs: AdminQuestionImportService,
    private readonly storage: AwsS3ApiAdapter,
  ) {}

  async list(jobId: number) {
    const job = await this.jobs.getJob(jobId);
    if (job.status !== 'REVIEW_READY')
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const rows = await this.manager.find(QuestionImportAsset, {
      where: { jobId },
      order: { id: 'ASC' },
    });
    return rows
      .filter(
        (asset) => !asset.kind.startsWith('SOURCE_') && Boolean(asset.sha256),
      )
      .map(({ id, kind, width, height }) => ({
        id: Number(id),
        kind,
        width,
        height,
      }));
  }

  async presign(jobId: number, dto: ImportAssetUploadDto) {
    const job = await this.jobs.getJob(jobId);
    if (job.status !== 'REVIEW_READY' || job.expiresAt <= new Date())
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    if (dto.size > maxImageBytes)
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
    const extension = imageExtensions[dto.mimeType];
    if (!extension)
      throw new CustomHttpException(ErrorCodes.S3_UNSUPPORTED_FILE_TYPE);
    const key = `imports/${jobId}/uploads/${randomUUID()}.${extension}`;
    const uploadUrl = await this.storage.getUploadPresignedUrl(
      key,
      dto.mimeType,
      900,
      'private',
    );
    const asset = await this.manager.save(QuestionImportAsset, {
      jobId,
      kind: 'MANUAL',
      key,
      mimeType: dto.mimeType,
      size: dto.size,
      sha256: null,
      sourceRef: { originalName: dto.fileName },
    });
    return { assetId: Number(asset.id), uploadUrl, key };
  }

  async ensureReady(jobId: number, ids: number[], manager: EntityManager) {
    for (const id of new Set(ids)) {
      const asset = await manager.findOneBy(QuestionImportAsset, { jobId, id });
      if (
        !asset ||
        asset.kind.startsWith('SOURCE_') ||
        asset.kind === 'PAGE_RENDER'
      )
        throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
      if (asset.kind !== 'MANUAL' || asset.sha256) continue;
      const raw = await this.storage.getObjectBuffer(asset.key, maxImageBytes);
      if (raw.length !== asset.size)
        throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
      const normalized = await normalizeImportImage(raw).catch(() => {
        throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
      });
      const key = `imports/${jobId}/assets/manual-${asset.id}.${imageExtensions[normalized.mimeType]}`;
      await this.storage.putObject(
        key,
        normalized.buffer,
        normalized.mimeType,
        'private',
      );
      await manager.update(QuestionImportAsset, asset.id, {
        key,
        mimeType: normalized.mimeType,
        size: normalized.buffer.length,
        width: normalized.width,
        height: normalized.height,
        sha256: normalized.sha256,
        dhash: normalized.dhash,
      });
    }
  }
}

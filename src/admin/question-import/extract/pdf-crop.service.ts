import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { digest } from 'src/admin/question/question-excel.codec';
import { QuestionImportAsset } from 'src/entities/question-import-asset.entity';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { QuestionImportJob } from 'src/entities/question-import-job.entity';
import { BoundingBox } from '../types/document-ir';
import { cropOnWorker } from './extraction-worker.client';
import { validImportBox } from './image.util';

@Injectable()
export class PdfCropService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly storage: AwsS3ApiAdapter,
  ) {}

  async manual(
    jobId: number,
    data: { pageAssetId: number; bbox: BoundingBox },
  ) {
    if (
      !Number.isSafeInteger(data?.pageAssetId) ||
      data.pageAssetId < 1 ||
      !validImportBox(data?.bbox)
    )
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    const job = await this.manager.findOneBy(QuestionImportJob, { id: jobId });
    if (!job) throw new CustomHttpException(ErrorCodes.IMPORT_JOB_NOT_FOUND);
    if (job.status !== 'REVIEW_READY' || job.expiresAt <= new Date())
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const asset = await this.crop(
      jobId,
      data.pageAssetId,
      data.bbox,
      undefined,
      false,
    );
    const seconds = Math.floor(
      Math.min(900, (job.expiresAt.getTime() - Date.now()) / 1000),
    );
    if (seconds < 1)
      throw new CustomHttpException(ErrorCodes.IMPORT_INVALID_STATE);
    const url = await this.storage.getDownloadPresignedUrl(asset.key, seconds);
    const expiresAt = new Date(Date.now() + seconds * 1000);
    return {
      id: Number(asset.id),
      kind: asset.kind,
      width: asset.width,
      height: asset.height,
      url,
      expiresAt,
    };
  }

  async crop(
    jobId: number,
    pageAssetId: number,
    box: BoundingBox,
    signal?: AbortSignal,
    snap = true,
  ) {
    if (!validImportBox(box))
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    const page = await this.manager.findOneBy(QuestionImportAsset, {
      jobId,
      id: pageAssetId,
      kind: 'PAGE_RENDER',
    });
    if (!page) throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
    const key = `imports/${jobId}/assets/crop-${digest([page.id, page.sha256, box, snap])}.png`;
    const cached = await this.manager.findOneBy(QuestionImportAsset, {
      jobId,
      key,
    });
    if (cached) return cached;
    const bytes = await this.storage.getObjectBuffer(
      page.key,
      20 * 1024 ** 2,
      signal,
    );
    const result = await cropOnWorker(bytes, box, snap, signal);
    signal?.throwIfAborted();
    await this.storage.putObject(
      key,
      result.buffer,
      result.mimeType,
      'private',
    );
    await this.manager.upsert(
      QuestionImportAsset,
      {
        jobId,
        key,
        kind: 'CROP',
        mimeType: result.mimeType,
        size: result.buffer.length,
        width: result.width,
        height: result.height,
        sha256: result.sha256,
        dhash: result.dhash,
        sourceRef: {
          page: page.sourceRef.page,
          bbox: box,
          pageAssetId,
          role: page.sourceRef.role,
        },
      },
      ['key'],
    );
    return this.manager.findOneByOrFail(QuestionImportAsset, { jobId, key });
  }
}

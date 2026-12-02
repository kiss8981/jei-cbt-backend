import { Injectable, Logger } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager, IsNull } from 'typeorm';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { Question } from 'src/entities/question.entity';
import { Unit } from 'src/entities/unit.entity';
import { upsertQuestionSearchIndex } from '../question-import/similarity/question-search-index.service';
import * as path from 'path';
import * as mime from 'mime-types';
import { randomUUID } from 'crypto';
import { plainToInstance } from 'class-transformer';
import { AwsS3ApiAdapter } from 'src/external/aws-s3/aws-s3.api.adapter';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { GetS3PresignedUrlAdminDto } from 'src/dtos/admin/upload/get-presigend-urls.admin.dto';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { PhotoMappingTypeEnum } from 'src/common/constants/photo-mapping-type.enum';
import { UpdatePhotoMappingAdminDto } from 'src/dtos/admin/upload/update-photo-mapping.admin.dto';
import {
  CreateS3PresignedUrlFileAdminDto,
  CreateS3PresignedUrlsAdminDto,
} from 'src/dtos/admin/upload/create-presigend-urls.admin.dto';
import { UploadPurpose } from 'src/common/constants/upload-purpose.enum';
import { NoticeAssetRepository } from 'src/repositories/notice-asset.repository';
import {
  NoticeAssetKind,
  NoticeAssetStatus,
} from 'src/common/constants/notice-asset.enum';

type PhotoTarget =
  | { questionId: number }
  | { answerId: number }
  | { questionGroupId: number };

export interface PhotoChanges {
  copied: string[];
  obsolete: string[];
}

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 10;
const QUESTION_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.bmp',
  '.webp',
  '.heic',
  '.heif',
]);
const NOTICE_MIME_BY_EXTENSION: Record<string, string[]> = {
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
  '.png': ['image/png'],
  '.gif': ['image/gif'],
  '.bmp': ['image/bmp'],
  '.webp': ['image/webp'],
  '.heic': ['image/heic', 'image/heif'],
  '.heif': ['image/heic', 'image/heif'],
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  '.ppt': ['application/vnd.ms-powerpoint'],
  '.pptx': [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  '.hwp': [
    'application/x-hwp',
    'application/haansofthwp',
    'application/vnd.hancom.hwp',
  ],
  '.hwpx': ['application/vnd.hancom.hwpx', 'application/zip'],
  '.txt': ['text/plain'],
  '.csv': ['text/csv', 'application/csv', 'text/plain'],
  '.zip': ['application/zip', 'application/x-zip-compressed'],
};

@Injectable()
export class AdminUploadService {
  private readonly logger = new Logger(AdminUploadService.name);

  constructor(
    private readonly awsS3ApiAdapter: AwsS3ApiAdapter,
    private readonly photoMapRepository: PhotoMapRepository,
    private readonly noticeAssetRepository: NoticeAssetRepository,
    @InjectEntityManager() private readonly manager?: EntityManager,
  ) {}

  async getPresignedUrls(
    body: CreateS3PresignedUrlsAdminDto,
    adminUserId: number,
  ) {
    if (!body.files.length || body.files.length > MAX_FILES_PER_REQUEST) {
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    }

    const results: GetS3PresignedUrlAdminDto[] = [];
    for (const file of body.files) {
      this.validateFile(body.purpose, file);
      const extension = path.extname(file.fileName).toLowerCase();
      const key =
        body.purpose === UploadPurpose.QUESTION
          ? `tmp/${randomUUID()}${extension}`
          : `notices/uploads/${randomUUID()}${extension}`;
      const uploadUrl = await this.awsS3ApiAdapter.getUploadPresignedUrl(
        key,
        file.mimeType,
      );

      let uploadId: number | null;
      if (body.purpose === UploadPurpose.QUESTION) {
        const photo = await this.photoMapRepository.create({
          originalName: file.fileName,
          key,
          mimeType: file.mimeType,
          size: file.size,
        });
        uploadId = photo.id;
      } else {
        const asset = await this.noticeAssetRepository.create({
          originalName: file.fileName,
          key,
          mimeType: file.mimeType,
          size: file.size,
          kind: file.mimeType.startsWith('image/')
            ? NoticeAssetKind.IMAGE
            : NoticeAssetKind.FILE,
          status: NoticeAssetStatus.TEMP,
          adminUserId,
        });
        uploadId = asset.id;
      }

      results.push({
        uploadId,
        fileName: file.fileName,
        uploadUrl,
        key,
        publicUrl: this.awsS3ApiAdapter.getPublicUrl(key),
        mimeType: file.mimeType,
        size: file.size,
      });
    }

    return results.map((item) =>
      plainToInstance(GetS3PresignedUrlAdminDto, item, {
        excludeExtraneousValues: true,
      }),
    );
  }

  private validateFile(
    purpose: UploadPurpose,
    file: CreateS3PresignedUrlFileAdminDto,
  ) {
    if (file.size > MAX_FILE_SIZE) {
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);
    }
    const extension = path.extname(file.fileName).toLowerCase();
    if (!extension || !mime.lookup(file.fileName)) {
      throw new CustomHttpException(ErrorCodes.S3_UNSUPPORTED_FILE_TYPE);
    }
    if (purpose === UploadPurpose.QUESTION) {
      if (
        !QUESTION_EXTENSIONS.has(extension) ||
        !file.mimeType.startsWith('image/')
      ) {
        throw new CustomHttpException(ErrorCodes.S3_UNSUPPORTED_FILE_TYPE);
      }
      return;
    }
    if (
      !NOTICE_MIME_BY_EXTENSION[extension]?.includes(
        file.mimeType.toLowerCase(),
      )
    ) {
      throw new CustomHttpException(ErrorCodes.S3_UNSUPPORTED_FILE_TYPE);
    }
  }

  async photoMappingMany(
    mappingType: PhotoMappingTypeEnum,
    mappingItemId: number,
    photos: UpdatePhotoMappingAdminDto[],
  ) {
    if (mappingType !== PhotoMappingTypeEnum.QUESTION)
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);

    const changes: PhotoChanges = { copied: [], obsolete: [] };
    try {
      await this.manager.transaction(async (manager) => {
        const question = await manager.findOneBy(Question, {
          id: mappingItemId,
        });
        if (!question)
          throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
        await manager.findOneOrFail(Unit, {
          where: { id: question.unitId },
          lock: { mode: 'pessimistic_write' },
        });
        const current = await manager.findOne(Question, {
          where: { id: mappingItemId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!current)
          throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
        await this.applyPhotoMappings(
          manager,
          { questionId: mappingItemId },
          photos,
          changes,
        );
        await upsertQuestionSearchIndex(manager, mappingItemId, null);
      });
    } catch (error) {
      await this.cleanPhotoObjects(changes.copied);
      throw error;
    }
    await this.cleanPhotoObjects(changes.obsolete);
  }

  async applyPhotoMappings(
    manager: EntityManager,
    target: PhotoTarget,
    photos: UpdatePhotoMappingAdminDto[],
    changes: PhotoChanges,
  ) {
    const prefix =
      'questionId' in target
        ? `question/${target.questionId}`
        : 'answerId' in target
          ? `question/answer/${target.answerId}`
          : `question/group/${target.questionGroupId}`;
    if (new Set(photos.map((photo) => photo.key)).size !== photos.length)
      throw new CustomHttpException(ErrorCodes.VALIDATION_FAILED);

    for (const photo of photos) {
      if (photo.key.startsWith('tmp/') && !photo.delete) {
        const pending = await manager.findOne(PhotoMap, {
          where: {
            key: photo.key,
            questionId: IsNull(),
            answerId: IsNull(),
            questionGroupId: IsNull(),
          },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pending || !(await this.awsS3ApiAdapter.objectExists(photo.key)))
          throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
        const newKey = `${prefix}/${randomUUID()}${path.extname(pending.key)}`;
        await this.awsS3ApiAdapter.copyObject(photo.key, newKey);
        changes.copied.push(newKey);
        await manager.update(PhotoMap, pending.id, {
          ...target,
          key: newKey,
          orderIndex: photo.orderIndex,
        });
        changes.obsolete.push(photo.key);
      } else {
        const current = await manager.findOneBy(PhotoMap, {
          ...target,
          key: photo.key,
        });
        if (!current)
          throw new CustomHttpException(ErrorCodes.S3_FILE_GET_ERROR);
        if (photo.delete) {
          await manager.softDelete(PhotoMap, current.id);
          changes.obsolete.push(current.key);
        } else
          await manager.update(PhotoMap, current.id, {
            orderIndex: photo.orderIndex,
          });
      }
    }
  }

  async removeMappings(
    manager: EntityManager,
    target: PhotoTarget,
    changes: PhotoChanges,
  ) {
    const photos = await manager.findBy(PhotoMap, target);
    if (!photos.length) return;
    await manager.softDelete(
      PhotoMap,
      photos.map((photo) => photo.id),
    );
    changes.obsolete.push(...photos.map((photo) => photo.key));
  }

  async cleanPhotoObjects(keys: string[]) {
    for (const key of keys) {
      try {
        await this.awsS3ApiAdapter.deleteObject(key);
      } catch {
        this.logger.warn(
          '연결이 해제된 문제 사진을 저장소에서 정리하지 못했습니다.',
        );
      }
    }
  }
}

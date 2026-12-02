import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import {
  AdminUploadService,
  PhotoChanges,
} from '../upload/admin.upload.service';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { QuestionGroup } from 'src/entities/question-group.entity';
import { Question } from 'src/entities/question.entity';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { Unit } from 'src/entities/unit.entity';
import { UpdateQuestionGroupAdminDto } from 'src/dtos/admin/question-group/update-question-group.admin.dto';
import { upsertQuestionSearchIndex } from '../question-import/similarity/question-search-index.service';

@Injectable()
export class AdminQuestionGroupService {
  constructor(
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly uploads: AdminUploadService,
  ) {}

  async getById(id: number, manager = this.manager) {
    const group = await manager.findOneBy(QuestionGroup, { id });
    if (!group) throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
    const photos = await manager.find(PhotoMap, {
      where: { questionGroupId: id },
      order: { orderIndex: 'ASC', id: 'ASC' },
    });
    const questions = await manager.find(Question, {
      where: { groupId: id },
      order: { groupOrder: 'ASC', id: 'ASC' },
    });
    return {
      ...group,
      photos: photos.map(({ id, key, originalName, orderIndex }) => ({
        id,
        key,
        originalFileName: originalName,
        orderIndex,
      })),
      questions: questions.map(({ id, title, groupOrder }) => ({
        id,
        title,
        groupOrder,
      })),
    };
  }

  async update(id: number, dto: UpdateQuestionGroupAdminDto) {
    const photos: PhotoChanges = { copied: [], obsolete: [] };
    try {
      await this.manager.transaction(async (manager) => {
        const original = await manager.findOneBy(QuestionGroup, { id });
        if (!original)
          throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
        await manager.findOneOrFail(Unit, {
          where: { id: original.unitId },
          lock: { mode: 'pessimistic_write' },
        });
        const group = await manager.findOne(QuestionGroup, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!group || group.version !== dto.version)
          throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);

        const target = { questionGroupId: id };
        if (dto.photos === null)
          await this.uploads.removeMappings(manager, target, photos);
        else if (dto.photos)
          await this.uploads.applyPhotoMappings(
            manager,
            target,
            dto.photos,
            photos,
          );
        await manager.update(QuestionGroup, id, {
          version: group.version + 1,
          title: dto.title,
          passage: dto.passage,
        });
        const questions = await manager.findBy(Question, { groupId: id });
        for (const question of questions)
          await upsertQuestionSearchIndex(
            manager,
            question.id,
            dto.photos === undefined ? undefined : null,
          );
      });
    } catch (error) {
      await this.uploads.cleanPhotoObjects(photos.copied);
      throw error;
    }
    await this.uploads.cleanPhotoObjects(photos.obsolete);
    return this.getById(id);
  }
}

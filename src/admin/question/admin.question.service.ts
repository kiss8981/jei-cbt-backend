import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { CreateQuestionAdminDto } from 'src/dtos/admin/question/create-question.admin.dto';
import {
  UpdateQuestionAdminDto,
  UpdateQuestionMatchingAdminDto,
  UpdateQuestionMultipleChoiceAdminDto,
  UpdateQuestionMultipleShortAnswerAdminDto,
  UpdateQuestionSortAnswerAdminDto,
} from 'src/dtos/admin/question/update-question.admin.dto';
import { GetQuestionListQueryAdminDto } from 'src/dtos/admin/question/get-question-list-query.admin.dto';
import {
  GetQuestionListAdminDto,
  QuestionListRowsAdminDto,
} from 'src/dtos/admin/question/get-question-list.admin.dto';
import { buildQuestionRows } from './question-rows';
import {
  GetCompletionQuestionAdminDto,
  GetInterviewQuestionAdminDto,
  GetMatchingQuestionAdminDto,
  GetMultipleChoiceQuestionAdminDto,
  GetMultipleShortAnswerQuestionAdminDto,
  GetShortAnswerQuestionAdminDto,
  GetTrueFalseQuestionAdminDto,
} from 'src/dtos/admin/question/get-question.admin.dto';
import { GetPhotoMappingAdminDto } from 'src/dtos/admin/upload/get-photo-mapping.admin.dto';
import { createPaginationDto } from 'src/dtos/common/pagination.dto';
import { Answer } from 'src/entities/answer.entity';
import { Unit } from 'src/entities/unit.entity';
import { Question } from 'src/entities/question.entity';
import { AnswerRepository } from 'src/repositories/answer.repository';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { QuestionRepository } from 'src/repositories/question.repository';
import { UnitRepository } from 'src/repositories/unit.repository';
import { EntityManager, In } from 'typeorm';
import {
  AdminUploadService,
  PhotoChanges,
} from '../upload/admin.upload.service';
import { QuestionGroup } from 'src/entities/question-group.entity';
import { QuestionSearchIndex } from 'src/entities/question-search-index.entity';
import { upsertQuestionSearchIndex } from '../question-import/similarity/question-search-index.service';

type CreateQuestionExtras = Pick<
  Partial<Question>,
  | 'groupId'
  | 'groupOrder'
  | 'sourceImportJobId'
  | 'sourceLabel'
  | 'sourceNumber'
>;
@Injectable()
export class AdminQuestionService {
  constructor(
    private readonly questionRepository: QuestionRepository,
    private readonly answerRepository: AnswerRepository,
    private readonly unitRepository: UnitRepository,
    @InjectEntityManager()
    private readonly entityManager: EntityManager,
    private readonly photoMapRepository: PhotoMapRepository,
    private readonly adminUploadService: AdminUploadService,
  ) {}

  async getAll(
    page: number,
    limit: number,
    query: GetQuestionListQueryAdminDto,
  ) {
    const { keyword, unitIds, questionTypes, sourceImportJobId } = query;

    const [questions, total] = await this.questionRepository.findAndCount(
      page,
      limit,
      {
        keyword,
        unitIds,
        questionTypes,
        sourceImportJobId,
      },
    );

    if (questions.length === 0) {
      return plainToInstance(
        createPaginationDto(GetQuestionListAdminDto),
        {
          totalCount: 0,
          perPage: limit,
          pageNum: page,
          items: [],
        },
        {
          excludeExtraneousValues: true,
          enableImplicitConversion: true,
        },
      );
    }

    const units = await this.unitRepository.findByIds(
      Array.from(new Set(questions.map((q) => q.unitId))),
    );

    return plainToInstance(
      createPaginationDto(GetQuestionListAdminDto),
      {
        items: questions.map((question) => {
          const unit = units.find((u) => u.id == question.unitId);
          return plainToInstance(
            GetQuestionListAdminDto,
            {
              id: question.id,
              title: question.title,
              type: question.type,
              explanation: question.explanation,
              additionalText: question.additionalText,
              unitId: question.unitId,
              unitName: unit.name,
              createdAt: question.createdAt,
              groupId: question.groupId,
              sourceImportJobId: question.sourceImportJobId,
              sourceLabel: question.sourceLabel,
              sourceNumber: question.sourceNumber,
            },
            { excludeExtraneousValues: true },
          );
        }),
        totalCount: Number(total),
        perPage: Number(limit),
        pageNum: Number(page),
      },
      {
        excludeExtraneousValues: true,
      },
    );
  }
  /** 세트를 한 줄로 세는 목록. 기존 getAll 응답 형식은 그대로 둔다. */
  async getRows(
    page: number,
    limit: number,
    query: GetQuestionListQueryAdminDto,
  ): Promise<QuestionListRowsAdminDto> {
    const pageNum = Math.max(1, Number(page) || 1);
    const perPage = Math.max(1, Number(limit) || 40);
    const { keyword, unitIds, questionTypes, sourceImportJobId } = query;
    const result = await this.questionRepository.findRowsAndCount(
      pageNum,
      perPage,
      { keyword, unitIds, questionTypes, sourceImportJobId },
    );
    const unitIdList = [
      ...new Set(result.questions.map((question) => Number(question.unitId))),
    ];
    const units = unitIdList.length
      ? await this.unitRepository.findByIds(unitIdList)
      : [];
    return {
      items: buildQuestionRows(
        result.rows,
        result.questions,
        result.matchedIds,
        new Map(units.map((unit) => [Number(unit.id), unit.name])),
      ),
      totalCount: result.totalCount,
      perPage,
      pageNum,
      totalQuestions: result.totalQuestions,
      totalGroups: result.totalGroups,
    };
  }

  private async updateQuestionByTrueFalseAnswer(
    questionId: number,
    dto: boolean,
    manager: EntityManager,
  ) {
    const existingAnswers = await this.answerRepository.findByQuestionId(
      questionId,
      manager,
    );

    if (existingAnswers.length === 0) {
      throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
    }

    await this.answerRepository.updateById(
      existingAnswers[0].id,
      {
        isCorrect: dto,
      },
      manager,
    );
  }

  private async updateQuestionByInterviewAnswer(
    questionId: number,
    dto: string,
    manager: EntityManager,
  ) {
    const existingAnswers = await this.answerRepository.findByQuestionId(
      questionId,
      manager,
    );

    if (existingAnswers.length === 0) {
      throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
    }

    await this.answerRepository.updateById(
      existingAnswers[0].id,
      {
        content: dto,
      },
      manager,
    );
  }

  private async updateQuestionByMultipleShortAnswer(
    questionId: number,
    dtos: UpdateQuestionMultipleShortAnswerAdminDto[],
    manager: EntityManager,
  ) {
    if (
      !Array.isArray(dtos) ||
      !dtos.length ||
      dtos.some(
        (dto) =>
          typeof dto?.content !== 'string' ||
          !dto.content.trim() ||
          !Number.isSafeInteger(dto.orderIndex) ||
          dto.orderIndex < 0,
      )
    ) {
      throw new BadRequestException(
        '복수 단답형은 각 항목의 정답 내용과 0 이상의 빈칸 번호를 입력해야 합니다. 불필요한 빈 항목은 제거하세요.',
      );
    }
    const existingAnswers = await this.answerRepository.findByQuestionId(
      questionId,
      manager,
    );

    const incomingIds = dtos
      .filter((dto) => dto.id != null)
      .map((dto) => Number(dto.id));
    if (
      new Set(incomingIds).size !== incomingIds.length ||
      incomingIds.some(
        (id) => !existingAnswers.some((answer) => Number(answer.id) === id),
      )
    ) {
      throw new BadRequestException(
        '해당 문제의 유효한 정답 ID를 사용하세요. 다시 불러온 뒤 저장하세요.',
      );
    }
    const answersToDelete = existingAnswers.filter(
      (answer) => !incomingIds.includes(Number(answer.id)),
    );

    if (answersToDelete.length > 0) {
      await this.answerRepository.deleteByIds(
        answersToDelete.map((a) => a.id),
        manager,
      );
    }

    for (const dto of dtos) {
      if (!dto.id) {
        await this.answerRepository.create(
          {
            content: dto.content,
            isCorrect: true,
            orderIndex: dto.orderIndex,
            questionId: questionId,
          },
          manager,
        );
      } else {
        await this.answerRepository.updateById(
          dto.id,
          {
            content: dto.content,
            orderIndex: dto.orderIndex,
          },
          manager,
        );
      }
    }
  }

  private async updateQuestionByMultipleChoiceAnswer(
    questionId: number,
    dtos: UpdateQuestionMultipleChoiceAdminDto[],
    manager: EntityManager,
    changes: PhotoChanges,
  ) {
    const existingAnswers = await this.answerRepository.findByQuestionId(
      questionId,
      manager,
    );

    const ids = dtos.flatMap((dto) => (dto.id == null ? [] : [String(dto.id)]));
    const existingIds = new Set(
      existingAnswers.map((answer) => String(answer.id)),
    );
    if (
      new Set(ids).size !== ids.length ||
      ids.some((id) => !existingIds.has(id))
    ) {
      throw new BadRequestException('해당 문제의 유효한 보기 ID를 사용하세요.');
    }
    const deleted = existingAnswers.filter(
      (answer) => !ids.includes(String(answer.id)),
    );
    for (const answer of deleted)
      await this.adminUploadService.removeMappings(
        manager,
        { answerId: answer.id },
        changes,
      );
    if (deleted.length)
      await this.answerRepository.deleteByIds(
        deleted.map((answer) => answer.id),
        manager,
      );

    for (const dto of dtos) {
      const fields = { content: dto.content, isCorrect: dto.isCorrect };
      const answerId =
        dto.id ??
        (await this.answerRepository.create({ ...fields, questionId }, manager))
          .id;
      if (dto.id != null)
        await this.answerRepository.updateById(answerId, fields, manager);
      if (dto.imageKey !== undefined) {
        const target = { answerId };
        if (dto.imageKey === null || dto.imageKey.startsWith('tmp/'))
          await this.adminUploadService.removeMappings(
            manager,
            target,
            changes,
          );
        if (dto.imageKey)
          await this.adminUploadService.applyPhotoMappings(
            manager,
            target,
            [{ key: dto.imageKey, orderIndex: 1, delete: false }],
            changes,
          );
      }
    }
    return deleted.length > 0 || dtos.some((dto) => dto.imageKey !== undefined);
  }

  private async updateQuestionByMatchingAnswer(
    questionId: number,
    dtos: UpdateQuestionMatchingAdminDto[],
    manager: EntityManager,
  ) {
    const existingAnswers = await this.answerRepository.findByQuestionId(
      questionId,
      manager,
    );

    const incomingIds = dtos
      .flatMap((dto) => [dto.leftItemId, dto.pairingItemId])
      .filter((id) => id !== null);

    const answersToDelete = existingAnswers.filter(
      (answer) => !incomingIds.includes(Number(answer.id)),
    );

    if (answersToDelete.length > 0) {
      await this.answerRepository.deleteByIds(
        answersToDelete.map((a) => a.id),
        manager,
      );
    }

    for (const dto of dtos) {
      // CASE A: 새로운 항목 추가 (ID가 없는 경우)
      if (!dto.leftItemId && !dto.pairingItemId) {
        // 왼쪽 항목 생성
        const leftItem = await this.answerRepository.create(
          {
            content: dto.leftItem,
            questionId: questionId,
          },
          manager,
        );

        await this.answerRepository.create(
          {
            content: dto.rightItem,
            questionId: questionId,
            pairingAnswerId: leftItem.id, // 짝꿍 ID 연결
          },
          manager,
        );
      } else {
        await this.answerRepository.updateById(
          dto.leftItemId,
          {
            content: dto.leftItem,
          },
          manager,
        );

        await this.answerRepository.updateById(
          dto.pairingItemId,
          {
            content: dto.rightItem,
          },
          manager,
        );
      }
    }
  }

  private async updateQuestionBySortAnswer(
    questionId: number,
    updateQuestionSortAnswerAdminDto: UpdateQuestionSortAnswerAdminDto[],
    manager: EntityManager,
  ) {
    const existingAnswers = await this.answerRepository.findByQuestionId(
      questionId,
      manager,
    );

    if (
      !updateQuestionSortAnswerAdminDto.length ||
      updateQuestionSortAnswerAdminDto.some(
        (answer) =>
          typeof answer.content !== 'string' || !answer.content.trim(),
      )
    ) {
      throw new BadRequestException('단답형 정답을 하나 이상 입력하세요.');
    }
    const ids = updateQuestionSortAnswerAdminDto
      .filter((answer) => answer.id != null)
      .map((answer) => String(answer.id));
    if (
      new Set(ids).size !== ids.length ||
      ids.some(
        (id) => !existingAnswers.some((answer) => String(answer.id) === id),
      )
    ) {
      throw new BadRequestException(
        '해당 문제의 유효한 정답 ID를 사용하세요. 다시 불러온 뒤 저장하세요.',
      );
    }

    const deletedAnswers = existingAnswers.filter(
      (ea) =>
        !updateQuestionSortAnswerAdminDto.find(
          (uqa) => uqa.id && uqa.id == ea.id,
        ),
    );
    const updatedAnswers = updateQuestionSortAnswerAdminDto.filter(
      (uqa) => uqa.id && existingAnswers.find((ea) => ea.id == uqa.id),
    );
    const createdAnswers = updateQuestionSortAnswerAdminDto.filter(
      (uqa) => !uqa.id,
    );

    if (deletedAnswers.length > 0) {
      await this.answerRepository.deleteByIds(
        deletedAnswers.map((da) => da.id),
        manager,
      );
    }

    for await (const updatedAnswer of updatedAnswers) {
      await this.answerRepository.updateById(
        updatedAnswer.id,
        {
          content: updatedAnswer.content,
          isCorrect: true,
        },
        manager,
      );
    }

    if (createdAnswers.length > 0) {
      await this.answerRepository.createMany(
        createdAnswers.map((ca) => ({
          questionId: questionId,
          content: ca.content,
          isCorrect: true,
        })),
        manager,
      );
    }
  }

  async create(dto: CreateQuestionAdminDto) {
    const { question } = await this.entityManager.transaction((manager) =>
      this.createWithManager(dto, manager),
    );
    return {
      questionId: question.id,
      message: '문제가 성공적으로 생성되었습니다.',
    };
  }

  async createWithManager(
    dto: CreateQuestionAdminDto,
    manager: EntityManager,
    extras?: CreateQuestionExtras,
  ) {
    await manager.findOneOrFail(Unit, {
      where: { id: dto.unitId },
      lock: { mode: 'pessimistic_write' },
    });
    await this.validateGroup(
      manager,
      dto.unitId,
      extras?.groupId,
      extras?.groupOrder,
    );
    const question = await this.questionRepository.create(
      {
        title: dto.title,
        type: dto.type,
        explanation: dto.explanation,
        additionalText: dto.additionalText,
        unitId: dto.unitId,
        ...extras,
      },
      manager,
    );

    switch (dto.type) {
      case QuestionType.TRUE_FALSE:
        const answer = await this.createTrueFalseQuestion(
          question,
          dto,
          manager,
        );
        question.answers = [answer];
        break;
      case QuestionType.MULTIPLE_CHOICE:
      case QuestionType.MULTIPLE_CHOICE_INPUT:
        const answers = await this.createMultipleChoiceQuestion(
          question,
          dto,
          manager,
        );
        question.answers = answers;
        break;
      case QuestionType.MATCHING:
        const matchingAnswers = await this.createMatchingQuestion(
          question,
          dto,
          manager,
        );
        question.answers = matchingAnswers;
        break;
      case QuestionType.SHORT_ANSWER:
        const shortAnswers = await this.createShortAnswerQuestion(
          question,
          dto,
          manager,
        );
        question.answers = shortAnswers;
        break;
      case QuestionType.COMPLETION:
        const completionAnswers = await this.createCompletionQuestion(
          question,
          dto,
          manager,
        );
        question.answers = completionAnswers;
        break;
      case QuestionType.MULTIPLE_SHORT_ANSWER:
        const multipleShortAnswers =
          await this.createMultipleShortAnswerQuestion(question, dto, manager);
        question.answers = multipleShortAnswers;
        break;

      case QuestionType.INTERVIEW:
        const interviewAnswer = await this.createInterviewQuestion(
          question,
          dto,
          manager,
        );
        question.answers = [interviewAnswer];
        break;
      default:
        break;
    }

    await upsertQuestionSearchIndex(manager, question.id);
    return {
      question,
      answerIds: (question.answers ?? [])
        .filter((answer) => answer.pairingAnswerId == null)
        .map((answer) => Number(answer.id)),
    };
  }

  private async validateGroup(
    manager: EntityManager,
    unitId: number,
    groupId?: number | null,
    groupOrder?: number | null,
    questionId?: number,
  ) {
    if (groupId == null && groupOrder == null) return;
    if (
      !Number.isSafeInteger(Number(groupId)) ||
      !Number.isSafeInteger(Number(groupOrder)) ||
      groupId < 1 ||
      groupOrder < 1 ||
      groupId == null ||
      groupOrder == null
    )
      throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);
    const group = await manager.findOne(QuestionGroup, {
      where: { id: groupId },
      lock: { mode: 'pessimistic_write' },
    });
    const member = await manager.findOneBy(Question, { groupId, groupOrder });
    if (
      !group ||
      Number(group.unitId) !== Number(unitId) ||
      (member && Number(member.id) !== Number(questionId))
    )
      throw new CustomHttpException(ErrorCodes.IMPORT_GROUP_CONFLICT);
  }

  private async removeEmptyGroup(
    manager: EntityManager,
    groupId: number | null,
    changes: PhotoChanges,
  ) {
    if (groupId == null || (await manager.existsBy(Question, { groupId })))
      return;
    await manager.softDelete(QuestionGroup, groupId);
    await this.adminUploadService.removeMappings(
      manager,
      { questionGroupId: groupId },
      changes,
    );
  }

  async deleteMany(questionIds: number[]) {
    if (
      !Array.isArray(questionIds) ||
      !questionIds.length ||
      questionIds.length > 500 ||
      questionIds.some((id) => !Number.isSafeInteger(id) || id <= 0)
    ) {
      throw new BadRequestException(
        '삭제할 문제를 1개 이상, 최대 500개 선택하세요.',
      );
    }
    const ids = [...new Set(questionIds)].sort((a, b) => a - b);
    const changes: PhotoChanges = { copied: [], obsolete: [] };
    const result = await this.entityManager.transaction(async (manager) => {
      const original = await manager.find(Question, {
        where: { id: In(ids) },
        withDeleted: true,
      });
      if (original.length !== ids.length)
        throw new NotFoundException(
          '선택한 문제 중 존재하지 않는 문제가 있습니다. 목록을 새로고침하세요.',
        );
      const unitIds = [
        ...new Set(original.map((question) => Number(question.unitId))),
      ].sort((a, b) => a - b);
      await manager.find(Unit, {
        where: { id: In(unitIds) },
        withDeleted: true,
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const current = await manager.find(Question, {
        where: { id: In(ids) },
        withDeleted: true,
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const active = current.filter((question) => !question.deletedAt);
      if (active.length)
        await manager.softDelete(
          Question,
          active.map((question) => question.id),
        );
      if (active.length) {
        const activeIds = active.map((question) => question.id);
        await manager.delete(QuestionSearchIndex, {
          questionId: In(activeIds),
        });
        const answers = await manager.findBy(Answer, {
          questionId: In(activeIds),
        });
        for (const answer of answers)
          await this.adminUploadService.removeMappings(
            manager,
            { answerId: answer.id },
            changes,
          );
        for (const groupId of new Set(
          active.map((question) => question.groupId),
        ))
          await this.removeEmptyGroup(manager, groupId, changes);
      }
      return {
        deletedCount: active.length,
        alreadyDeletedCount: current.length - active.length,
      };
    });
    if (changes.obsolete.length)
      await this.adminUploadService.cleanPhotoObjects(changes.obsolete);
    return result;
  }

  async update(id: number, dto: UpdateQuestionAdminDto) {
    const changes: PhotoChanges = { copied: [], obsolete: [] };
    try {
      await this.entityManager.transaction(async (manager) => {
        const question = await manager.findOne(Question, { where: { id } });
        if (!question)
          throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
        await manager.findOneOrFail(Unit, {
          where: { id: question.unitId },
          lock: { mode: 'pessimistic_write' },
        });
        await this.updateWithManager(id, dto, manager, changes);
      });
    } catch (error) {
      if (changes.copied.length)
        await this.adminUploadService.cleanPhotoObjects(changes.copied);
      throw error;
    }
    if (changes.obsolete.length)
      await this.adminUploadService.cleanPhotoObjects(changes.obsolete);
    return this.getById(id);
  }

  private async updateWithManager(
    id: number,
    dto: UpdateQuestionAdminDto,
    manager: EntityManager,
    changes: PhotoChanges,
  ) {
    const question = await manager.findOne(Question, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!question) throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);

    const groupId = dto.groupId === undefined ? question.groupId : dto.groupId;
    const groupOrder =
      groupId === null
        ? null
        : dto.groupOrder === undefined
          ? question.groupOrder
          : dto.groupOrder;
    const groupChanged = String(groupId) !== String(question.groupId);
    if (dto.groupId !== undefined || dto.groupOrder !== undefined)
      await this.validateGroup(
        manager,
        question.unitId,
        groupId,
        groupOrder,
        id,
      );
    let imageChanged = groupChanged;
    await this.questionRepository.update(
      id,
      {
        title: dto.title,
        explanation: dto.explanation,
        additionalText: dto.additionalText,
        groupId,
        groupOrder,
      },
      manager,
    );
    if (groupChanged)
      await this.removeEmptyGroup(manager, question.groupId, changes);

    switch (question.type) {
      case QuestionType.SHORT_ANSWER:
        await this.updateQuestionBySortAnswer(
          id,
          dto.answersForShortAnswers || [],
          manager,
        );
        break;
      case QuestionType.MATCHING:
        await this.updateQuestionByMatchingAnswer(
          id,
          dto.answersForMatching || [],
          manager,
        );
        break;
      case QuestionType.TRUE_FALSE:
        await this.updateQuestionByTrueFalseAnswer(
          id,
          dto.answersForCorrectAnswerForTrueFalse,
          manager,
        );
        break;
      case QuestionType.MULTIPLE_CHOICE:
      case QuestionType.MULTIPLE_CHOICE_INPUT:
        if (dto.answersForMultipleChoice !== undefined) {
          const choicesChanged =
            await this.updateQuestionByMultipleChoiceAnswer(
              id,
              dto.answersForMultipleChoice,
              manager,
              changes,
            );
          imageChanged ||= choicesChanged;
        }
        break;
      case QuestionType.MULTIPLE_SHORT_ANSWER:
        await this.updateQuestionByMultipleShortAnswer(
          id,
          dto.answersForMultipleShortAnswer || [],
          manager,
        );
        break;
      case QuestionType.INTERVIEW:
        await this.updateQuestionByInterviewAnswer(
          id,
          dto.answersForInterview,
          manager,
        );
        break;
      default:
        break;
    }
    await upsertQuestionSearchIndex(
      manager,
      id,
      imageChanged ? null : undefined,
    );
  }

  async getById(id: number) {
    const question = await this.questionRepository.findById(id);
    if (!question) throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
    const answers = await this.answerRepository.findByQuestionId(id);

    const photos = await this.photoMapRepository.findByQuestionId(id);
    const photoDto = photos.map((photo) =>
      plainToInstance(
        GetPhotoMappingAdminDto,
        {
          id: photo.id,
          key: photo.key,
          orderIndex: photo.orderIndex,
          originalFileName: photo.originalName,
        },
        { excludeExtraneousValues: true },
      ),
    );

    const group = question.group;
    const source = {
      groupOrder: question.groupOrder,
      sourceImportJobId: question.sourceImportJobId,
      sourceLabel: question.sourceLabel,
      sourceNumber: question.sourceNumber,
      group: group
        ? {
            id: group.id,
            title: group.title,
            passage: group.passage,
            version: group.version,
            photos: (group.photoMaps ?? []).map(
              ({ id, key, originalName, orderIndex }) => ({
                id,
                key,
                originalFileName: originalName,
                orderIndex,
              }),
            ),
          }
        : null,
    };

    switch (question.type) {
      case QuestionType.TRUE_FALSE:
        return plainToInstance(
          GetTrueFalseQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            type: question.type,
            question: question.title,
            correctAnswer: answers[0].isCorrect,
            photos: photoDto,
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.MULTIPLE_CHOICE:
      case QuestionType.MULTIPLE_CHOICE_INPUT: {
        const photos = await this.photoMapRepository.findByAnswerIds(
          answers.map((answer) => answer.id),
        );
        const photoByAnswer = new Map(
          photos.map(({ answerId, id, key, originalName, orderIndex }) => [
            String(answerId),
            { id, key, orderIndex, originalFileName: originalName },
          ]),
        );
        return plainToInstance(
          GetMultipleChoiceQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            isMultipleAnswer: answers.filter((a) => a.isCorrect).length > 1,
            type: question.type,
            question: question.title,
            choices: answers.map((answer) => ({
              id: answer.id,
              content: answer.content,
              isCorrect: answer.isCorrect,
              image: photoByAnswer.get(String(answer.id)) ?? null,
            })),
            photos: photoDto,
          },
          { excludeExtraneousValues: true },
        );
      }
      case QuestionType.MATCHING:
        return plainToInstance(
          GetMatchingQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            type: question.type,
            items: answers
              .filter((answer) => !answer.pairingAnswerId)
              .map((leftItem) => {
                const rightItem = answers.find(
                  (answer) => answer.pairingAnswerId == leftItem.id,
                );
                return {
                  leftItem: {
                    id: leftItem.id,
                    content: leftItem.content,
                  },
                  rightItem: rightItem
                    ? {
                        id: rightItem.id,
                        content: rightItem.content,
                      }
                    : null,
                };
              }),
            photos: photoDto,
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.SHORT_ANSWER:
        return plainToInstance(
          GetShortAnswerQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            type: question.type,
            question: question.title,
            photos: photoDto,
            correctAnswers: answers.map((answer) => {
              return {
                id: Number(answer.id),
                content: answer.content,
              };
            }),
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.COMPLETION:
        return plainToInstance(
          GetCompletionQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            type: question.type,
            question: question.title,
            photos: photoDto,
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.MULTIPLE_SHORT_ANSWER:
        return plainToInstance(
          GetMultipleShortAnswerQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            type: question.type,
            question: question.title,
            photos: photoDto,
            correctAnswers: answers.map((answer) => ({
              id: Number(answer.id),
              content: answer.content,
              orderIndex: Number(answer.orderIndex),
            })),
          },
          { excludeExtraneousValues: true },
        );

      case QuestionType.INTERVIEW:
        return plainToInstance(
          GetInterviewQuestionAdminDto,
          {
            ...source,
            id: question.id,
            title: question.title,
            explanation: question.explanation,
            additionalText: question.additionalText,
            unitId: question.unitId,
            unitName: question.unit.name,
            createdAt: question.createdAt,
            type: question.type,
            question: question.title,
            answer: answers[0].content,
            photos: photoDto,
          },
          { excludeExtraneousValues: true },
        );
      default:
        break;
    }
  }

  private async createTrueFalseQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    return this.answerRepository.create(
      {
        isCorrect: dto.answersForCorrectAnswerForTrueFalse,
        questionId: question.id,
      },
      entityManager,
    );
  }

  private async createMultipleChoiceQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    const answers: Answer[] = [];
    for (const [index, answerDto] of dto.answersForMultipleChoice.entries()) {
      const answer = await this.answerRepository.create(
        {
          content: answerDto.content,
          isCorrect: answerDto.isCorrect,
          orderIndex: index + 1,
          questionId: question.id,
        },
        entityManager,
      );
      answers.push(answer);
    }
    return answers;
  }

  private async createMatchingQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    const answers: Answer[] = [];
    for (const answerDto of dto.answersForMatching) {
      const leftItem = await this.answerRepository.create(
        {
          content: answerDto.leftItem,
          questionId: question.id,
        },
        entityManager,
      );
      const rightItem = await this.answerRepository.create(
        {
          content: answerDto.rightItem,
          questionId: question.id,
          pairingAnswerId: leftItem.id,
        },
        entityManager,
      );
      answers.push(leftItem, rightItem);
    }
    return answers;
  }

  private async createShortAnswerQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    const answers: Answer[] = [];
    for (const shortAnswer of dto.answersForShortAnswer) {
      const answer = await this.answerRepository.create(
        {
          content: shortAnswer,
          isCorrect: true,
          questionId: question.id,
        },
        entityManager,
      );
      answers.push(answer);
    }
    return answers;
  }

  private async createCompletionQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    const answers: Answer[] = [];
    for (const answerDto of dto.answersForCompletion) {
      const answer = await this.answerRepository.create(
        {
          content: answerDto.content,
          isCorrect: answerDto.isCorrect,
          questionId: question.id,
        },
        entityManager,
      );
      answers.push(answer);
    }
    return answers;
  }

  private async createMultipleShortAnswerQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    const answers: Answer[] = [];
    for (const answerDto of dto.answersForMultipleShortAnswer) {
      const answer = await this.answerRepository.create(
        {
          content: answerDto.content,
          isCorrect: true,
          orderIndex: answerDto.orderIndex,
          questionId: question.id,
        },
        entityManager,
      );
      answers.push(answer);
    }
    return answers;
  }

  private async createInterviewQuestion(
    question: Question,
    dto: CreateQuestionAdminDto,
    entityManager: EntityManager,
  ) {
    return this.answerRepository.create(
      {
        content: dto.answersForInterview,
        isCorrect: true,
        questionId: question.id,
      },
      entityManager,
    );
  }
}

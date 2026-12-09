import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import {
  GetCompletionQuestionAppDto,
  GetInterviewQuestionAppDto,
  GetMatchingQuestionAppDto,
  GetMultipleChoiceQuestionAppDto,
  GetMultipleShortAnswerQuestionAppDto,
  GetQuestionPhotoAppDto,
  GetShortAnswerQuestionAppDto,
  GetTrueFalseQuestionAppDto,
} from 'src/dtos/app/question/get-question.app.dto';
import { AnswerRepository } from 'src/repositories/answer.repository';
import { PhotoMapRepository } from 'src/repositories/photo-map-repository';
import { Question } from 'src/entities/question.entity';
import { PhotoMap } from 'src/entities/photo-map.entity';
import { QuestionRepository } from 'src/repositories/question.repository';

@Injectable()
export class AppQuestionService {
  constructor(
    private readonly questionRepository: QuestionRepository,
    private readonly answerRepository: AnswerRepository,
    private readonly photoMapRepository: PhotoMapRepository,
  ) {}

  async getQuestionById(questionId: number, sessionMapId?: number) {
    return this.questionResponseMapper(questionId, sessionMapId);
  }

  async resultMedia(question: Question) {
    const group = this.mapGroup(question.group);
    if (
      ![
        QuestionType.MULTIPLE_CHOICE,
        QuestionType.MULTIPLE_CHOICE_INPUT,
      ].includes(question.type)
    )
      return { group };
    const answers = await this.answerRepository.findByQuestionId(question.id);
    const media = await this.choicePhotos(answers.map((answer) => answer.id));
    const choices = answers.flatMap((answer) => {
      const image = media.get(String(answer.id));
      return image ? [{ id: answer.id, option: answer.content, image }] : [];
    });
    return { group, choices };
  }

  private async choicePhotos(answerIds: number[]) {
    const photos = await this.photoMapRepository.findByAnswerIds(answerIds);
    return new Map(
      photos.map((photo) => [
        String(photo.answerId),
        this.mapPhotos([photo])[0],
      ]),
    );
  }

  private mapGroup(group: Question['group']) {
    if (!group) return null;
    return {
      id: group.id,
      title: group.title,
      passage: group.passage,
      photos: this.mapPhotos(group.photoMaps ?? []),
    };
  }

  private async questionResponseMapper(questionId: number, sessionMapId?: number) {
    const question = await this.questionRepository.findById(questionId);
    if (!question) throw new CustomHttpException(ErrorCodes.QUESTION_NOT_FOUND);
    const answers = await this.answerRepository.findByQuestionId(question.id);
    const photos = await this.getQuestionPhotos(question.id);
    const baseQuestion = {
      group: this.mapGroup(question.group),
      id: question.id,
      title: question.title,
      additionalText: question.additionalText,
      unitId: question.unitId,
      unitName: question.unit.name,
      createdAt: question.createdAt,
      photos,
    };

    switch (question.type) {
      case QuestionType.TRUE_FALSE:
        return plainToInstance(
          GetTrueFalseQuestionAppDto,
          {
            ...baseQuestion,
            type: question.type,
            question: question.title,
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.MULTIPLE_CHOICE:
      case QuestionType.MULTIPLE_CHOICE_INPUT: {
        const byAnswer = await this.choicePhotos(
          answers.map((answer) => answer.id),
        );
        return plainToInstance(
          GetMultipleChoiceQuestionAppDto,
          {
            ...baseQuestion,
            isMultipleAnswer: answers.filter((a) => a.isCorrect).length > 1,
            type: question.type,
            question: question.title,
            choices: answers.map((answer) => ({
              id: answer.id,
              option: answer.content,
              image: byAnswer.get(String(answer.id)) ?? null,
            })),
          },
          { excludeExtraneousValues: true },
        );
      }
      case QuestionType.MATCHING: {
        const right = answers.filter(answer => answer.pairingAnswerId).map(answer => ({
          answer,
          order: sessionMapId == null ? Math.random().toString() :
            createHash('sha256').update(String(sessionMapId) + '/' + String(answer.id)).digest('hex'),
        }));
        right.sort((a, b) => a.order.localeCompare(b.order));
        return plainToInstance(
          GetMatchingQuestionAppDto,
          {
            ...baseQuestion,
            type: question.type,
            // 왼쪽(㉠㉡㉢…)은 저장된 순서 그대로 두고 오른쪽만 섞는다.
            leftItems: answers
              .filter((answer) => !answer.pairingAnswerId)
              .sort((a, b) => Number(a.id) - Number(b.id))
              .map((answer) => ({
                id: answer.id,
                option: answer.content,
              })),
            rightItems: right.map(({ answer }) => ({
                id: answer.id,
                option: answer.content,
              })),
          },
          { excludeExtraneousValues: true },
        );
      }
      case QuestionType.SHORT_ANSWER:
        return plainToInstance(
          GetShortAnswerQuestionAppDto,
          {
            ...baseQuestion,
            type: question.type,
            question: question.title,
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.COMPLETION:
        return plainToInstance(
          GetCompletionQuestionAppDto,
          {
            ...baseQuestion,
            type: question.type,
            question: question.title,
          },
          { excludeExtraneousValues: true },
        );
      case QuestionType.MULTIPLE_SHORT_ANSWER:
        return plainToInstance(
          GetMultipleShortAnswerQuestionAppDto,
          {
            ...baseQuestion,
            type: question.type,
            question: question.title,
          },
          { excludeExtraneousValues: true },
        );

      case QuestionType.INTERVIEW:
        return plainToInstance(
          GetInterviewQuestionAppDto,
          {
            ...baseQuestion,
            type: question.type,
            question: question.title,
          },
          { excludeExtraneousValues: true },
        );
      default:
        break;
    }
  }

  private async getQuestionPhotos(questionId: number) {
    const photos = await this.photoMapRepository.findByQuestionId(questionId);

    return this.mapPhotos(photos);
  }

  private mapPhotos(photos: PhotoMap[]) {
    return photos.map((photo) =>
      plainToInstance(
        GetQuestionPhotoAppDto,
        {
          id: photo.id,
          key: photo.key,
          originalFileName: photo.originalName,
          orderIndex: photo.orderIndex,
        },
        { excludeExtraneousValues: true },
      ),
    );
  }
}

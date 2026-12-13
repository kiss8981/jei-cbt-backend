import { Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { SessionType } from 'src/common/constants/session-type.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { SubmissionAnswerRequestAppDto } from 'src/dtos/app/question/submission-answer-request.app.dto';
import { SubmissionAnswerResponseAppDto } from 'src/dtos/app/question/submission-answer-response.app.dto';
import { Question } from 'src/entities/question.entity';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';
import { QuestionSession } from 'src/entities/question-session.entity';
import { QuestionSessionMap } from 'src/entities/question-session-map.entity';
import { QuestionSessionSegment } from 'src/entities/question-session-segment.entity';
import { QuestionSessionSegmentRepository } from 'src/repositories/question-session-segment.repository';
import { QuestionWrong } from 'src/entities/question-wrong.entity';
import { QuestionWrongRepository } from 'src/repositories/question-wrong.repository';
import { isDeepStrictEqual } from 'node:util';
import { QuestionRepository } from 'src/repositories/question.repository';
import { collectMessages } from 'src/utils/validation';
import { AppQuestionWrongService } from '../wrong/app.question-wrong.service';
import { AppQuestionSharedService } from '../app.question-shared.service';
import { AppQuestionCheckpointService } from './checkpoint/app.question-checkpoint.service';

@Injectable()
export class AppQuestionSessionSubmissionService {
  constructor(
    private readonly appQuestionWrongService: AppQuestionWrongService,
    @InjectEntityManager() private readonly manager: EntityManager,
    private readonly questionRepository: QuestionRepository,
    private readonly appQuestionSharedService: AppQuestionSharedService,
    private readonly checkpoints: AppQuestionCheckpointService,
  ) {}

  async submitAnswer(
    userId: number,
    sessionId: number,
    questionMapId: number,
    answerDto: SubmissionAnswerRequestAppDto,
    revision?: string,
  ) {
    return this.manager.transaction(async (tx) => {
      const session = await tx
        .createQueryBuilder(QuestionSession, 's')
        .addSelect('s.checkpoint')
        .where('s.id = :sessionId AND s.userId = :userId', {
          sessionId,
          userId,
        })
        .setLock('pessimistic_write')
        .getOne();
      if (!session)
        throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_NOT_FOUND);
      const questionSessionMap = await tx.findOne(QuestionSessionMap, {
        where: { id: questionMapId, questionSessionId: sessionId, userId },
      });
      if (!questionSessionMap)
        throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_NOT_FOUND);
      const saved = session.checkpoint;
      const repeated = questionSessionMap.answeredAt && isDeepStrictEqual(questionSessionMap.userAnswer, answerDto);
      const finishedReplay = repeated && session.type !== SessionType.MOCK && saved?.phase === 'finished';
      if (
        saved && !finishedReplay &&
        (saved.phase !== 'running' || revision !== String(saved.revision))
      )
        throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_CONFLICT);
      if (saved?.timeLimitMinutes != null) {
        const elapsed = await new QuestionSessionSegmentRepository(
          tx.getRepository(QuestionSessionSegment),
        ).getElapsedMs(session.id);
        if (elapsed >= saved.timeLimitMinutes * 60000)
          throw new CustomHttpException({
            ...ErrorCodes.QUESTION_SESSION_CONFLICT,
            message: '제한시간이 끝났습니다. 제출한 답안을 채점해 주세요.',
          });
      }
      const question = await this.questionRepository.findById(
        questionSessionMap.questionId,
      );
      if (!question)
        throw new CustomHttpException(ErrorCodes.QUESTION_SESSION_NOT_FOUND);

      const submissionDto = plainToInstance(SubmissionAnswerRequestAppDto, {
        ...answerDto,
        type: question.type,
      });

      const errors = await validate(submissionDto);

      if (errors.length > 0) {
        const messages = collectMessages(errors);
        const reason = messages.join(', ');

        throw new CustomHttpException({
          ...ErrorCodes.VALIDATION_FAILED,
          message: reason || 'Validation failed',
        });
      }

      const { isCorrect, explanation, answer } =
        await this.appQuestionSharedService.isAnswerCorrect(
          question,
          submissionDto,
        );

      if (!repeated) {
        await tx.update(QuestionSessionMap, questionMapId, {
          userAnswer: answerDto,
          draftAnswer: null,
          isCorrect,
          answeredAt: new Date(),
        });
        if (!isCorrect)
          await this.appQuestionWrongService.addWrongQuestion(
            userId,
            question.id,
            new QuestionWrongRepository(tx.getRepository(QuestionWrong)),
          );
      } else if (!finishedReplay) {
        await tx.update(QuestionSessionMap, questionMapId, {
          draftAnswer: null,
        });
      }

      switch (session.type) {
        case SessionType.UNIT:
        case SessionType.ALL:
          if (!finishedReplay) await this.checkpoints.finishPracticeIfComplete(tx, session);
          return plainToInstance(SubmissionAnswerResponseAppDto, {
            submissionId: questionMapId,
            isCorrect,
            explanation,
            answer,
          });
        case SessionType.MOCK:
          return plainToInstance(SubmissionAnswerResponseAppDto, {
            submissionId: questionMapId,
            isCorrect: null,
            explanation: null,
            answer: null,
          });
        default:
          break;
      }
    });
  }
}

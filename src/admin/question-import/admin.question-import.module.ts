import { AdminQuestionModule } from '../question/admin.question.module';
import { AdminQuestionImportCommitService } from './admin.question-import-commit.service';
import { AdminQuestionImportReviewService } from './admin.question-import-review.service';
import { AdminQuestionImportOperationService } from './admin.question-import-operation.service';
import { PdfCropService } from './extract/pdf-crop.service';
import { ImportExtractionService } from './extract/import-extraction.service';
import { ImportReviewAssetsService } from './review/import-review-assets.service';
import { QuestionSearchIndexService } from './similarity/question-search-index.service';
import { QuestionImportSimilarityService } from './similarity/similarity.service';
import { Module } from '@nestjs/common';
import { AdminAuthModule } from '../auth/admin.auth.module';
import { AwsS3Module } from 'src/external/aws-s3/aws-s3.module';
import { AdminQuestionImportService } from './admin.question-import.service';
import { AdminQuestionImportController } from './admin.question-import.controller';
import { QuestionImportAiStatusService } from './question-import-ai-status.service';
import { QuestionImportRunnerModule } from './runner/question-import.runner.module';

@Module({
  imports: [
    AdminAuthModule,
    AdminQuestionModule,
    AwsS3Module,
    QuestionImportRunnerModule,
  ],
  providers: [
    AdminQuestionImportService,
    QuestionImportAiStatusService,
    QuestionSearchIndexService,
    QuestionImportSimilarityService,
    AdminQuestionImportReviewService,
    AdminQuestionImportCommitService,
    AdminQuestionImportOperationService,
    ImportReviewAssetsService,
    ImportExtractionService,
    PdfCropService,
  ],
  controllers: [AdminQuestionImportController],
})
export class AdminQuestionImportModule {}

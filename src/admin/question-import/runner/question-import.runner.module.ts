import { QuestionImportCleanup } from './question-import.cleanup';
import { PdfAnalysisService } from '../ai/pdf-analysis.service';
import { PdfCropService } from '../extract/pdf-crop.service';
import { Module } from '@nestjs/common';
import { QuestionImportSimilarityService } from '../similarity/similarity.service';
import { AwsS3Module } from 'src/external/aws-s3/aws-s3.module';
import { CodexModule } from 'src/external/codex/codex.module';
import { QuestionImportAnalysisService } from './question-import-analysis.service';
import { ImportExtractionService } from '../extract/import-extraction.service';
import { QuestionImportAiStatusService } from '../question-import-ai-status.service';
import { AiPassService } from '../ai/ai-pass.service';
import { QuestionImportJobRepository } from 'src/repositories/question-import-job.repository';
import { ANALYZE_IMPORT_JOB } from './import-stage-context';
import { QuestionImportRunner } from './question-import.runner';

@Module({
  imports: [AwsS3Module, CodexModule],
  exports: [QuestionImportRunner],
  providers: [
    QuestionImportJobRepository,
    QuestionImportRunner,
    QuestionImportCleanup,
    QuestionImportAnalysisService,
    QuestionImportAiStatusService,
    ImportExtractionService,
    AiPassService,
    PdfAnalysisService,
    PdfCropService,
    QuestionImportSimilarityService,
    {
      provide: ANALYZE_IMPORT_JOB,
      useFactory: (analysis: QuestionImportAnalysisService) =>
        analysis.run.bind(analysis),
      inject: [QuestionImportAnalysisService],
    },
  ],
})
export class QuestionImportRunnerModule {}

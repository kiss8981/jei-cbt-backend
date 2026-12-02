import { Module } from '@nestjs/common';
import { AdminAuthModule } from '../auth/admin.auth.module';
import { AdminUploadModule } from '../upload/admin.upload.module';
import { AdminQuestionGroupController } from './admin.question-group.controller';
import { AdminQuestionGroupService } from './admin.question-group.service';

@Module({
  imports: [AdminAuthModule, AdminUploadModule],
  controllers: [AdminQuestionGroupController],
  providers: [AdminQuestionGroupService],
})
export class AdminQuestionGroupModule {}

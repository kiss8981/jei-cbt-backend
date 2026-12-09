import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AdminQuestionImportCommitService } from './admin.question-import-commit.service';
import { CommitQuestionImportDto } from 'src/dtos/admin/question-import/commit.admin.dto';
import { PdfCropService } from './extract/pdf-crop.service';
import { BoundingBox } from './types/document-ir';
import { Response } from 'express';
import { AdminQuestionImportReviewService } from './admin.question-import-review.service';
import { AdminQuestionImportOperationService } from './admin.question-import-operation.service';
import { ImportReviewAssetsService } from './review/import-review-assets.service';
import {
  AssignImportUnitDto,
  BulkReviewImportDto,
  ImportAssetUploadDto,
  ImportReviewBucketQuery,
  ImportVersionDto,
  ReviewImportItemDto,
  UpdateImportGroupDto,
  UpdateImportItemDto,
} from 'src/dtos/admin/question-import/review.admin.dto';
import { AdminAuthGuard } from 'src/common/guards/admin-auth.guard';
import {
  AdminUser,
  AdminUserPayload,
} from 'src/common/decorators/admin-user.decorator';
import {
  CreateQuestionImportDto,
  QuestionImportListQuery,
} from 'src/dtos/admin/question-import/question-import.admin.dto';
import { QuestionSearchIndexService } from './similarity/question-search-index.service';
import { AdminQuestionImportService } from './admin.question-import.service';
import { QuestionImportAiStatusService } from './question-import-ai-status.service';

@Controller('admin/question-imports')
@UseGuards(AdminAuthGuard)
export class AdminQuestionImportController {
  constructor(
    private readonly jobs: AdminQuestionImportService,
    private readonly ai: QuestionImportAiStatusService,
    private readonly index: QuestionSearchIndexService,
    private readonly reviewService: AdminQuestionImportReviewService,
    private readonly operations: AdminQuestionImportOperationService,
    private readonly assets: ImportReviewAssetsService,
    private readonly commits: AdminQuestionImportCommitService,
    private readonly pdfCrops: PdfCropService,
  ) {}

  @Get('ai/status')
  status() {
    return this.ai.status();
  }

  @Post('ai/reindex')
  reindex() {
    return this.index.request();
  }

  @Post()
  create(
    @AdminUser() admin: AdminUserPayload,
    @Body() dto: CreateQuestionImportDto,
  ) {
    return this.jobs.create(admin.sub, dto);
  }

  @Get()
  list(
    @AdminUser() admin: AdminUserPayload,
    @Query() query: QuestionImportListQuery,
  ) {
    return this.jobs.list(admin.sub, query);
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.detail(id);
  }

  @Post(':id/start')
  start(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.start(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.transition(id, 'cancel');
  }

  @Post(':id/retry')
  retry(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.transition(id, 'retry');
  }

  @Post(':id/complete')
  complete(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.transition(id, 'complete');
  }

  @Delete(':id')
  delete(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.delete(id);
  }

  @Delete(':id/history')
  hideHistory(@Param('id', ParseIntPipe) id: number) {
    return this.jobs.hideHistory(id);
  }

  @Get(':id/summary')
  summary(@Param('id', ParseIntPipe) id: number) {
    return this.commits.summary(id);
  }

  @Post(':id/commits')
  commit(
    @Param('id', ParseIntPipe) id: number,
    @AdminUser() admin: AdminUserPayload,
    @Body() dto: CommitQuestionImportDto,
  ) {
    return this.commits.commit(id, admin.sub, dto);
  }

  @Get(':id/commits/:commitId')
  commitDetail(
    @Param('id', ParseIntPipe) id: number,
    @Param('commitId', ParseIntPipe) commitId: number,
  ) {
    return this.commits.detail(id, commitId);
  }

  @Put(':id/sections/:sectionId')
  assign(
    @Param('id', ParseIntPipe) id: number,
    @Param('sectionId', ParseIntPipe) sectionId: number,
    @Body() dto: AssignImportUnitDto,
  ) {
    return this.reviewService.assign(id, sectionId, dto);
  }

  @Get(':id/items')
  items(
    @Param('id', ParseIntPipe) id: number,
    @Query() filters: Record<string, string>,
  ) {
    return this.reviewService.list(id, filters);
  }

  @Post(':id/items/bulk-review')
  bulk(
    @Param('id', ParseIntPipe) id: number,
    @AdminUser() admin: AdminUserPayload,
    @Body() dto: BulkReviewImportDto,
  ) {
    return this.reviewService.bulk(id, admin.sub, dto);
  }

  @Get(':id/items/:itemId')
  item(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Query() filters: ImportReviewBucketQuery,
  ) {
    return this.reviewService.detail(id, itemId, true, filters.bucket);
  }

  @Put(':id/items/:itemId')
  save(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @AdminUser() admin: AdminUserPayload,
    @Body() dto: UpdateImportItemDto,
  ) {
    return this.reviewService.save(id, itemId, admin.sub, dto);
  }

  @Post(':id/items/:itemId/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @AdminUser() admin: AdminUserPayload,
    @Body() dto: ReviewImportItemDto,
  ) {
    return this.reviewService.review(id, itemId, admin.sub, dto);
  }

  @Post(':id/items/:itemId/revert')
  revert(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Body() dto: ImportVersionDto,
  ) {
    return this.reviewService.revert(id, itemId, dto.version);
  }

  @Post(':id/item-operations')
  operation(
    @Param('id', ParseIntPipe) id: number,
    @AdminUser() admin: AdminUserPayload,
    @Body() dto: Record<string, unknown> & { op: string },
  ) {
    return this.operations.run(id, admin.sub, dto);
  }

  @Put(':id/groups/:groupId')
  group(
    @Param('id', ParseIntPipe) id: number,
    @Param('groupId', ParseIntPipe) groupId: number,
    @Body() dto: UpdateImportGroupDto,
  ) {
    return this.reviewService.editGroup(id, groupId, dto);
  }

  @Get(':id/assets')
  assetList(@Param('id', ParseIntPipe) id: number) {
    return this.assets.list(id);
  }

  @Post(':id/assets/presigned')
  presigned(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ImportAssetUploadDto,
  ) {
    return this.assets.presign(id, dto);
  }

  @Get(':id/unsupported')
  async unsupported(
    @Param('id', ParseIntPipe) id: number,
    @Query('format') format: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const rows = await this.reviewService.unsupported(id);
    if (format === 'csv') {
      const escape = (value: string) =>
        '"' +
        (/^[\s]*[=+@-]/u.test(value) ? "'" : '') +
        value.replace(/"/g, '""') +
        '"';
      response.header('Content-Type', 'text/csv; charset=utf-8');
      response.header(
        'Content-Disposition',
        'attachment; filename="unsupported.csv"',
      );
      response.header('Cache-Control', 'no-store');
      response.send(
        '\uFEFF' +
          [
            '구간,문항번호,문제명,사유',
            ...rows.map((row) =>
              [row.sectionLabel, row.sourceNumber, row.title, row.reasonLabel]
                .map(escape)
                .join(','),
            ),
          ].join('\r\n'),
      );
      return;
    }
    return rows;
  }

  @Post(':id/assets/crop')
  crop(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: { pageAssetId: number; bbox: BoundingBox },
  ) {
    return this.pdfCrops.manual(id, dto);
  }

  @Get(':id/assets/:assetId/view-url')
  assetUrl(
    @Param('id', ParseIntPipe) id: number,
    @Param('assetId', ParseIntPipe) assetId: number,
  ) {
    return this.jobs.assetUrl(id, assetId);
  }
}

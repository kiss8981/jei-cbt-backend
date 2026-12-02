import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { AdminAuthGuard } from 'src/common/guards/admin-auth.guard';
import { UpdateQuestionGroupAdminDto } from 'src/dtos/admin/question-group/update-question-group.admin.dto';
import { AdminQuestionGroupService } from './admin.question-group.service';

@Controller('admin/question-groups')
@UseGuards(AdminAuthGuard)
export class AdminQuestionGroupController {
  constructor(private readonly groups: AdminQuestionGroupService) {}

  @Get(':id')
  get(@Param('id', ParseIntPipe) id: number) {
    return this.groups.getById(id);
  }

  @Put(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateQuestionGroupAdminDto,
  ) {
    return this.groups.update(id, dto);
  }
}

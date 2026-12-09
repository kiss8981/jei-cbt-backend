import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { User, UserPayload } from 'src/common/decorators/user.decorator';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { AppQuestionCheckpointService } from './app.question-checkpoint.service';

@Controller('questions/sessions/checkpoints')
@UseGuards(AuthGuard)
export class AppPausedSessionsController {
  constructor(private readonly checkpoints: AppQuestionCheckpointService) {}

  @Get('paused')
  @Header('Cache-Control', 'private, no-store')
  paused(@User() user: UserPayload) {
    return this.checkpoints.paused(user.sub);
  }
}

@Controller('questions/sessions/:sessionId/checkpoint')
@UseGuards(AuthGuard)
export class AppQuestionCheckpointController {
  constructor(private readonly checkpoints: AppQuestionCheckpointService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  read(@User() user: UserPayload, @Param('sessionId') id: string) {
    return this.checkpoints.read(user.sub, id);
  }

  @Get('questions/:mapId')
  @Header('Cache-Control', 'private, no-store')
  question(
    @User() user: UserPayload,
    @Param('sessionId') id: string,
    @Param('mapId') mapId: string,
  ) {
    return this.checkpoints.question(user.sub, id, mapId);
  }

  @Put()
  pause(
    @User() user: UserPayload,
    @Param('sessionId') id: string,
    @Body() body: unknown,
  ) {
    return this.checkpoints.pause(user.sub, id, body);
  }

  @Post('start')
  start(
    @User() user: UserPayload,
    @Param('sessionId') id: string,
    @Body() body: unknown,
  ) {
    return this.checkpoints.transition(user.sub, id, 'start', body);
  }

  @Post('resume')
  resume(
    @User() user: UserPayload,
    @Param('sessionId') id: string,
    @Body() body: unknown,
  ) {
    return this.checkpoints.transition(user.sub, id, 'resume', body);
  }

  @Post('finish')
  finish(
    @User() user: UserPayload,
    @Param('sessionId') id: string,
    @Body() body: unknown,
  ) {
    return this.checkpoints.transition(user.sub, id, 'finish', body);
  }

  @Post('poll')
  poll(
    @User() user: UserPayload,
    @Param('sessionId') id: string,
    @Body() body: unknown,
  ) {
    return this.checkpoints.poll(user.sub, id, body);
  }
}

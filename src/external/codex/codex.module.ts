import { Module } from '@nestjs/common';
import { CODEX_RUNNER, CodexCliAdapter } from './codex.cli.adapter';

@Module({
  providers: [{ provide: CODEX_RUNNER, useClass: CodexCliAdapter }],
  exports: [CODEX_RUNNER],
})
export class CodexModule {}

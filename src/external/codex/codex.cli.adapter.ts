import { Injectable } from '@nestjs/common';
import { ChildProcess, spawn } from 'child_process';
import { readFile, stat, writeFile } from 'fs/promises';
import { join } from 'path';
import Ajv from 'ajv';
import {
  codexCommand,
  codexEnv,
} from 'src/admin/question-import/question-import-ai-status.service';
import { questionImportConfig } from 'src/admin/question-import/question-import.config';

export interface CodexRunInput {
  prompt: string;
  schemaPath: string;
  images?: string[];
  workDir: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  validate?: (value: unknown) => boolean;
}
export interface CodexRunResult {
  json: unknown;
  durationMs: number;
  usage?: { inputTokens?: number; outputTokens?: number; model?: string };
  rawLogPath: string;
}
export type CodexErrorKind =
  | 'AUTH'
  | 'QUOTA'
  | 'TIMEOUT'
  | 'INVALID_OUTPUT'
  | 'CRASH';
export class CodexError extends Error {
  constructor(
    readonly kind: CodexErrorKind,
    message = kind as string,
  ) {
    super(message);
  }
}
export interface CodexRunner {
  run(input: CodexRunInput): Promise<CodexRunResult>;
}
export const CODEX_RUNNER = Symbol('CODEX_RUNNER');
const maxLog = 256 * 1024;
const maxOutput = 4 * 1024 * 1024;

export function classifyCodexError(text: string): CodexErrorKind {
  if (
    /usage.limit|rate.limit|quota|(?:status|http)[^\n]{0,12}\b429\b/i.test(text)
  )
    return 'QUOTA';
  if (
    /not logged in|authentication required|token.{0,30}(?:expired|revoked)|unauthorized|(?:status|http)[^\n]{0,12}\b401\b/i.test(
      text,
    )
  )
    return 'AUTH';
  if (/output schema|schema validation|invalid.*schema/i.test(text))
    return 'INVALID_OUTPUT';
  return 'CRASH';
}

function stop(child: ChildProcess) {
  if (!child.pid || child.exitCode != null || child.signalCode != null) return;
  try {
    if (process.platform === 'win32')
      spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
        .on('error', () => child.kill())
        .unref();
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function usage(lines: string): CodexRunResult['usage'] {
  for (const line of lines.split('\n').reverse()) {
    try {
      const event = JSON.parse(line);
      if (event.type === 'turn.completed' && event.usage)
        return {
          inputTokens: event.usage.input_tokens,
          outputTokens: event.usage.output_tokens,
          model: typeof event.model === 'string' ? event.model : undefined,
        };
    } catch {
      // Keep scanning completed events.
    }
  }
}

@Injectable()
export class CodexCliAdapter implements CodexRunner {
  private readonly ajv = new Ajv({
    strict: true,
    allErrors: true,
    allowUnionTypes: true,
  });
  private readonly validators = new Map<string, ReturnType<Ajv['compile']>>();

  async run(input: CodexRunInput): Promise<CodexRunResult> {
    input.signal?.throwIfAborted();
    const config = questionImportConfig();
    const output = join(input.workDir, 'out.json');
    const rawLogPath = join(input.workDir, 'codex.log.jsonl');
    const model =
      config.model && /^[a-z\d][a-z\d_.:-]*$/i.test(config.model)
        ? config.model
        : null;
    const effort = ['minimal', 'low', 'medium', 'high', 'xhigh'].includes(
      config.effort,
    )
      ? config.effort
      : 'medium';
    const command = codexCommand([
      'exec',
      ...(input.images ?? []).flatMap((image) => ['-i', image]),
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--sandbox',
      'read-only',
      '--disable',
      'shell_tool',
      '--disable',
      'plugins',
      '--disable',
      'apps',
      '--disable',
      'hooks',
      '--disable',
      'multi_agent',
      '-C',
      input.workDir,
      '-c',
      'web_search="disabled"',
      ...(model ? ['-m', model] : []),
      '-c',
      `model_reasoning_effort="${effort}"`,
      '--output-schema',
      input.schemaPath,
      '-o',
      output,
      '--json',
      '--color',
      'never',
      '-',
    ]);
    const started = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const child = spawn(command.bin, command.args, {
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      cwd: input.workDir,
      env: codexEnv(config.home),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const abort = () => stop(child);
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child);
    }, input.timeoutMs ?? config.timeoutMs);
    timer.unref();
    input.signal?.addEventListener('abort', abort, { once: true });
    if (input.signal?.aborted) abort();

    child.stdout.setEncoding('utf8').on('data', (data: string) => {
      stdout = (stdout + data).slice(-maxLog);
    });
    child.stderr.setEncoding('utf8').on('data', (data: string) => {
      stderr = (stderr + data).slice(-maxLog);
    });
    child.stdin.on('error', () => undefined);

    try {
      const result = new Promise<number | null>((resolve, reject) => {
        child.once('error', () => reject(new CodexError('CRASH')));
        child.once('close', (code) => resolve(code));
      });
      child.stdin.end(input.prompt, 'utf8');
      const code = await result;
      input.signal?.throwIfAborted();
      if (timedOut) throw new CodexError('TIMEOUT');
      await writeFile(rawLogPath, stdout, { mode: 0o600 });
      if (code !== 0)
        throw new CodexError(classifyCodexError(stdout + '\n' + stderr));
      try {
        if ((await stat(output)).size > maxOutput)
          throw new Error('Oversized result.');
        const json: unknown = JSON.parse(await readFile(output, 'utf8'));
        let validate = this.validators.get(input.schemaPath);
        if (!validate) {
          validate = this.ajv.compile(
            JSON.parse(await readFile(input.schemaPath, 'utf8')),
          );
          this.validators.set(input.schemaPath, validate);
        }
        if (!validate(json) || (input.validate && !input.validate(json)))
          throw new Error('Invalid references or output.');
        return {
          json,
          rawLogPath,
          durationMs: Date.now() - started,
          usage: usage(stdout),
        };
      } catch {
        throw new CodexError('INVALID_OUTPUT');
      }
    } finally {
      clearTimeout(timer);
      input.signal?.removeEventListener('abort', abort);
    }
  }
}

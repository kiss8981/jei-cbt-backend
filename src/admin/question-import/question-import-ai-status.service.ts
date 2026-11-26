import { Injectable } from '@nestjs/common';
import { tmpdir } from 'os';
import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { delimiter, dirname, isAbsolute, join } from 'path';
import { promisify } from 'util';
import { questionImportConfig } from './question-import.config';

const exec = promisify(execFile);

export function codexEnv(home?: string) {
  const keys = [
    'PATH',
    'HOME',
    'LANG',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'SystemRoot',
    'TEMP',
    'TMP',
  ];
  const env = Object.fromEntries(
    keys.flatMap((key) =>
      process.env[key] == null ? [] : [[key, process.env[key]]],
    ),
  );
  if (home) env.CODEX_HOME = home;
  return env;
}

export function codexCommand(args: string[]) {
  const config = questionImportConfig();
  if (config.runAs) {
    if (
      process.platform !== 'linux' ||
      !/^[a-z_][a-z0-9_-]*[$]?$/i.test(config.runAs)
    )
      throw new Error('지원하지 않는 Codex 실행 사용자입니다.');
    return {
      bin: 'sudo',
      args: [
        '-n',
        '-u',
        config.runAs,
        '--preserve-env=CODEX_HOME',
        '--',
        config.bin,
        ...args,
      ],
    };
  }
  if (process.platform === 'win32' && /^codex(?:\.exe)?$/i.test(config.bin)) {
    const pathDirs = (process.env.PATH ?? '')
      .split(delimiter)
      .map((dir) => dir.trim().replace(/^"|"$/g, ''))
      .filter(isAbsolute);
    const executable = pathDirs
      .map((dir) => join(dir, 'codex.exe'))
      .find((file) => existsSync(file));
    if (executable) return { bin: executable, args };

    // npm exposes a .cmd shim on Windows. Running its JS entry point needs no shell.
    const launcher = [...pathDirs, dirname(process.execPath)]
      .map((dir) =>
        join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
      )
      .find((file) => existsSync(file));
    if (launcher) return { bin: process.execPath, args: [launcher, ...args] };
  }
  return { bin: config.bin, args };
}

export interface QuestionImportAiStatus {
  available: boolean;
  loggedIn: boolean;
  model: string | null;
  cliVersion: string | null;
  message: string;
}

@Injectable()
export class QuestionImportAiStatusService {
  private cached: {
    until: number;
    result: Promise<QuestionImportAiStatus>;
  } | null = null;

  status(): Promise<QuestionImportAiStatus> {
    const config = questionImportConfig();
    if (this.cached && this.cached.until > Date.now())
      return this.cached.result;
    const result = this.probe(config);
    this.cached = { until: Date.now() + 60_000, result };
    return result;
  }

  private async probe(
    config: ReturnType<typeof questionImportConfig>,
  ): Promise<QuestionImportAiStatus> {
    const opts = {
      env: codexEnv(config.home),
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 64 * 1024,
      cwd: tmpdir(),
    };
    let cliVersion: string;
    try {
      const command = codexCommand(['--version']);
      const version = await exec(command.bin, command.args, opts);
      cliVersion = version.stdout.trim().slice(0, 100);
    } catch {
      return {
        available: false,
        loggedIn: false,
        model: config.model,
        cliVersion: null,
        message: 'Codex 실행 파일을 확인해 주세요.',
      };
    }

    let loggedIn = false;
    try {
      const command = codexCommand(['login', 'status']);
      await exec(command.bin, command.args, opts);
      loggedIn = true;
    } catch {
      // 로그인 상태가 바뀌면 캐시 만료 뒤 다시 조사한다.
    }
    return {
      available: true,
      loggedIn,
      model: config.model,
      cliVersion,
      message: loggedIn
        ? 'AI 사용 가능'
        : '서버에서 Codex 로그인을 확인해 주세요.',
    };
  }
}

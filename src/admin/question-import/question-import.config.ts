import { tmpdir } from 'os';
import { join } from 'path';
import { FileType } from './types/import-draft';

function numberSetting(
  value: string | undefined,
  fallback: number,
  max: number,
) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, max)
    : fallback;
}

export function questionImportConfig() {
  const env = process.env;
  return {
    maxBytes: numberSetting(
      env.QUESTION_IMPORT_MAX_BYTES,
      50 * 1024 * 1024,
      100 * 1024 * 1024,
    ),
    concurrency: numberSetting(env.QUESTION_IMPORT_CONCURRENCY, 1, 5),
    workDir: env.QUESTION_IMPORT_WORK_DIR || join(tmpdir(), 'jei-cbt-import'),
    retentionDays: numberSetting(env.QUESTION_IMPORT_RETENTION_DAYS, 30, 365),
    bin:
      env.QUESTION_IMPORT_CODEX_BIN ||
      (process.platform === 'win32' ? 'codex.exe' : 'codex'),
    home: env.QUESTION_IMPORT_CODEX_HOME || undefined,
    model: env.QUESTION_IMPORT_CODEX_MODEL || null,
    effort: env.QUESTION_IMPORT_CODEX_EFFORT || 'medium',
    timeoutMs: numberSetting(
      env.QUESTION_IMPORT_CODEX_TIMEOUT_MS,
      600_000,
      1_800_000,
    ),
    runAs: env.QUESTION_IMPORT_CODEX_RUN_AS || undefined,
  };
}

export function activity(now = new Date()) {
  return {
    lastActivityAt: now,
    expiresAt: new Date(
      now.getTime() + questionImportConfig().retentionDays * 86_400_000,
    ),
  };
}

export function importMime(type: FileType) {
  return type === 'HWPX' ? 'application/hwp+zip' : 'application/pdf';
}

export function importMagic(type: FileType, bytes: Buffer) {
  return type === 'HWPX'
    ? bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4]))
    : bytes.subarray(0, 5).toString('ascii') === '%PDF-';
}

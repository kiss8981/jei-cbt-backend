import { Worker } from 'worker_threads';
import { join } from 'path';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import {
  BoundingBox,
  DocumentRole,
  ExtractedAsset,
  ExtractedDocument,
} from '../types/document-ir';
import { FileType } from '../types/import-draft';
import { PreparedImage } from './image.util';
import type { WorkerMessage, WorkerTask } from './extraction-worker.protocol';

type Upload = (id: number, image: PreparedImage) => Promise<void>;
const asBuffer = (bytes: Uint8Array) =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

async function run<T>(
  task: WorkerTask,
  signal?: AbortSignal,
  upload?: Upload,
): Promise<T> {
  signal?.throwIfAborted();
  const development = __filename.endsWith('.ts');
  const worker = new Worker(
    join(__dirname, `extraction-worker.entry.${development ? 'ts' : 'js'}`),
    {
      workerData: task,
      transferList:
        task.op === 'PREPARE' ? [] : [task.bytes.buffer as ArrayBuffer],
      execArgv: development
        ? [
            '-r',
            'ts-node/register/transpile-only',
            '-r',
            'tsconfig-paths/register',
          ]
        : [],
      resourceLimits: { maxOldGenerationSizeMb: 384, stackSizeMb: 6 },
    },
  );
  return new Promise<T>((resolve, reject) => {
    let ended = false;
    const finish = (reason?: unknown, value?: T) => {
      if (ended) return;
      ended = true;
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      void worker.terminate();
      if (reason) reject(reason);
      else resolve(value);
    };
    const abort = () =>
      finish(signal?.reason ?? new Error('Extraction canceled.'));
    const timeout = setTimeout(
      () =>
        finish(
          new CustomHttpException(
            {
              code: ErrorCodes.IMPORT_FILE_INVALID.code,
              message: '문서 변환 시간이 초과되었습니다.',
            },
            200,
          ),
        ),
      300_000,
    );
    timeout.unref();
    signal?.addEventListener('abort', abort, { once: true });
    worker.on('message', (message: WorkerMessage) => {
      if (ended) return;
      if (message.event === 'error') {
        const error =
          Object.values(ErrorCodes).find(
            (value) => value.code === message.code,
          ) ?? ErrorCodes.IMPORT_FILE_INVALID;
        finish(new CustomHttpException(error));
        return;
      }
      if (message.event === 'done') {
        finish(undefined, message.value as T);
        return;
      }
      const image = {
        ...message.image,
        buffer: asBuffer(message.image.buffer),
      };
      void Promise.resolve()
        .then(() => upload?.(message.id, image))
        .then(() => {
          if (!ended) worker.postMessage('ack');
        })
        .catch(finish);
    });
    worker.once('error', (error: Error & { code?: string }) =>
      finish(
        new CustomHttpException(
          error.code === 'ERR_WORKER_OUT_OF_MEMORY'
            ? ErrorCodes.IMPORT_FILE_TOO_LARGE
            : ErrorCodes.IMPORT_FILE_INVALID,
        ),
      ),
    );
    worker.once('exit', () =>
      finish(new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID)),
    );
    if (signal?.aborted) abort();
  });
}

export async function extractOnWorker(
  bytes: Buffer,
  fileType: FileType,
  role: DocumentRole,
  signal?: AbortSignal,
) {
  const document = await run<ExtractedDocument>(
    { op: 'EXTRACT', bytes: Uint8Array.from(bytes), fileType, role },
    signal,
  );
  for (const asset of document.assets.values())
    if (asset.kind !== 'TABLE_RENDER') asset.buffer = asBuffer(asset.buffer);
  return document;
}

export async function prepareOnWorker(
  assets: Map<number, ExtractedAsset>,
  upload: Upload,
  signal?: AbortSignal,
) {
  if (!assets.size) return;
  await run<void>({ op: 'PREPARE', assets }, signal, upload);
}

export async function cropOnWorker(
  bytes: Buffer,
  bbox: BoundingBox,
  snap: boolean,
  signal?: AbortSignal,
) {
  const image = await run<PreparedImage>(
    { op: 'CROP', bytes: Uint8Array.from(bytes), bbox, snap },
    signal,
  );
  return { ...image, buffer: asBuffer(image.buffer) };
}

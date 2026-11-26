import { parentPort, workerData } from 'worker_threads';
import { once } from 'events';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { extractHwpx } from './hwpx.extractor';
import { extractPdf } from './pdf.extractor';
import {
  cropImportImage,
  normalizeImportImage,
  PreparedImage,
} from './image.util';
import { renderImportTable } from './table.renderer';
import { renderImportComposite } from './composite.renderer';
import { WorkerMessage, WorkerTask } from './extraction-worker.protocol';
import { ExtractedAsset } from '../types/document-ir';

const port = parentPort;
const task: WorkerTask = workerData;

function send(message: WorkerMessage, transfer: ArrayBuffer[] = []) {
  port.postMessage(message, transfer);
}
const ownedBuffer = (value: Uint8Array) =>
  Buffer.from(value.buffer, value.byteOffset, value.byteLength);

async function prepare(assets: Map<number, ExtractedAsset>) {
  const cached = new Map<number, Promise<PreparedImage | null>>();
  const convert = (id: number): Promise<PreparedImage | null> => {
    if (cached.has(id)) return cached.get(id);
    const asset = assets.get(id);
    if (!asset) return Promise.resolve(null);
    const image =
      asset.kind === 'TABLE_RENDER'
        ? renderImportTable(
            asset.table,
            async (inner) => (await convert(inner))?.buffer ?? null,
          ).then((buffer) => normalizeImportImage(buffer, true))
        : asset.composite
          ? normalizeImportImage(ownedBuffer(asset.buffer), true)
              .then(({ buffer }) =>
                renderImportComposite(buffer, asset.composite),
              )
              .then((buffer) => normalizeImportImage(buffer, true))
          : normalizeImportImage(
              ownedBuffer(asset.buffer),
              asset.kind === 'PAGE_RENDER',
            );
    const result = image.catch(() => null);
    cached.set(id, result);
    return result;
  };
  // Larger table images can reuse the normalized children without another decode.
  for (const id of assets.keys()) {
    const image = await convert(id);
    if (!image) continue;
    const copy = Buffer.allocUnsafeSlow(image.buffer.length);
    image.buffer.copy(copy);
    const ack = once(port, 'message');
    send({ event: 'image', id, image: { ...image, buffer: copy } }, [
      copy.buffer as ArrayBuffer,
    ]);
    await ack;
  }
}

async function run() {
  if (task.op === 'EXTRACT') {
    const bytes = ownedBuffer(task.bytes);
    const value =
      task.fileType === 'HWPX'
        ? extractHwpx(bytes, task.role)
        : await extractPdf(bytes, task.role);
    send({ event: 'done', value });
  } else if (task.op === 'PREPARE') {
    await prepare(task.assets);
    send({ event: 'done' });
  } else {
    const value = await cropImportImage(
      ownedBuffer(task.bytes),
      task.bbox,
      task.snap,
    );
    send({ event: 'done', value });
  }
}

if (port)
  void run()
    .catch((error: unknown) => {
      const response =
        error instanceof CustomHttpException ? error.getResponse() : null;
      send({
        event: 'error',
        code:
          typeof response === 'object' && response ? response['code'] : null,
      });
    })
    .finally(() => port.close());

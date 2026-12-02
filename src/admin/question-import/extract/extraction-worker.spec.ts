import { createCanvas } from '@napi-rs/canvas';
import { hwpxFixture } from '../testing/hwpx-fixture.builder';
import {
  cropOnWorker,
  extractOnWorker,
  prepareOnWorker,
} from './extraction-worker.client';

jest.setTimeout(20_000);

it('returns source blocks and streams normalized images from the worker', async () => {
  const document = await extractOnWorker(hwpxFixture(), 'HWPX', 'QUESTION');
  expect(document.ir.stats.missingImages).toBe(0);
  const selected = [...document.assets.values()].find(
    (asset) => asset.kind === 'EMBEDDED',
  );
  if (selected.kind !== 'EMBEDDED') throw new Error('Expected an image.');
  selected.buffer = await createCanvas(12, 8).encode('png');
  const uploads: number[] = [];
  await prepareOnWorker(new Map([[27, selected]]), async (id, image) => {
    expect(Buffer.isBuffer(image.buffer)).toBe(true);
    expect(image.width).toBe(12);
    uploads.push(id);
  });
  expect(uploads).toEqual([27]);
});
it('observes an already canceled request before starting native work', async () => {
  const abort = new AbortController();
  abort.abort(new Error('canceled'));
  await expect(
    cropOnWorker(Buffer.alloc(0), [0, 0, 1000, 1000], true, abort.signal),
  ).rejects.toThrow('canceled');
});

import { createCanvas } from '@napi-rs/canvas';
import { normalizeImportImage } from './image.util';
import { renderImportTable } from './table.renderer';

it('renders a Korean table with a horizontally merged cell as a private-image-compatible PNG', async () => {
  const output = await renderImportTable({
    id: 'b1',
    section: 0,
    kind: 'table',
    cols: 2,
    rows: 2,
    renderAssetId: 2,
    cells: [
      { r: 0, c: 0, rowSpan: 1, colSpan: 2, text: '공통 제목', children: [] },
      { r: 1, c: 0, rowSpan: 1, colSpan: 1, text: '항목', children: [] },
      { r: 1, c: 1, rowSpan: 1, colSpan: 1, text: '값', children: [] },
    ],
  });
  const result = await normalizeImportImage(output, true);
  expect(result).toMatchObject({
    width: 901,
    mimeType: 'image/png',
    dhash: expect.stringMatching(/^[a-f\d]{16}$/),
  });
});

it('resizes the long edge without including the original image metadata', async () => {
  const canvas = createCanvas(2300, 48);
  canvas.getContext('2d').fillRect(0, 0, 100, 48);
  const result = await normalizeImportImage(await canvas.encode('png'));
  expect(result.width).toBe(2000);
  expect(result.sha256).toHaveLength(64);
});

import { spawn } from 'child_process';
import { ExtractedDocument } from '../types/document-ir';

jest.setTimeout(25_000);

async function extractPdf(
  bytes: Buffer,
  role: 'QUESTION' | 'ANSWER',
): Promise<ExtractedDocument> {
  // Jest 29's CJS VM cannot load PDF.js ESM. A regular Node process exercises the same entry point as production.
  const code =
    "const {extractPdf}=require('./src/admin/question-import/extract/pdf.extractor');" +
    "extractPdf(require('fs').readFileSync(0),process.argv[1]).then(result=>process.stdout.write(JSON.stringify({ir:result.ir,assets:[...result.assets]}))).catch(error=>{console.error(error);process.exitCode=1})";
  const child = spawn(
    process.execPath,
    [
      '-r',
      'ts-node/register',
      '-r',
      'tsconfig-paths/register',
      '-e',
      code,
      role,
    ],
    { windowsHide: true },
  );
  let output = '';
  let errors = '';
  child.stdout.setEncoding('utf8').on('data', (part: string) => {
    output += part;
  });
  child.stderr.setEncoding('utf8').on('data', (part: string) => {
    errors += part;
  });
  await new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(errors)),
    );
    child.stdin.end(bytes);
  });
  const result = JSON.parse(output);
  return {
    ir: result.ir,
    assets: new Map(
      result.assets.map(([id, asset]) => [
        id,
        { ...asset, buffer: Buffer.from(asset.buffer.data) },
      ]),
    ),
  };
}
import { cropImportImage } from './image.util';
import {
  scannedKoreanFixture,
  textPdfFixture,
} from '../testing/pdf-fixture.builder';

it('extracts original text lines with normalized coordinates and renders the page', async () => {
  const { ir, assets } = await extractPdf(textPdfFixture(), 'QUESTION');
  expect(ir.ocrMode).toBe(false);
  expect(ir.pages).toHaveLength(1);
  expect(ir.pages[0].lines.map((line) => line.text)).toHaveLength(2);
  expect(ir.pages[0].lines[0]).toMatchObject({
    id: 'p1.l1',
    text: expect.stringContaining('Identify'),
  });
  for (const line of ir.pages[0].lines)
    expect(line.bbox.every((value) => value >= 0 && value <= 1000)).toBe(true);
  expect(assets.get(ir.pages[0].renderAssetId).kind).toBe('PAGE_RENDER');
});

it('detects an image-only Korean PDF and allows bounded crops of the rendered page', async () => {
  const { ir, assets } = await extractPdf(
    await scannedKoreanFixture(),
    'ANSWER',
  );
  expect(ir.ocrMode).toBe(true);
  expect(ir.pages[0].lines).toEqual([]);
  expect(ir.blocks[0].id).toBe('A:p1');
  const page = assets.get(ir.pages[0].renderAssetId);
  if (page.kind !== 'PAGE_RENDER') throw new Error('Missing rendered page');
  const crop = await cropImportImage(page.buffer, [20, 90, 750, 400]);
  expect(crop.width).toBeLessThan(ir.pages[0].width);
  expect(crop.width).toBeGreaterThan(0);
  await expect(
    cropImportImage(page.buffer, [900, 900, 95, 92]),
  ).rejects.toThrow();
});

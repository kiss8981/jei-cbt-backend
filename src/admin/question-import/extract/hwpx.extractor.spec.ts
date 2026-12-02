import { extractHwpx } from './hwpx.extractor';
import { hwpxFixture } from '../testing/hwpx-fixture.builder';
import { createCanvas } from '@napi-rs/canvas';
import { strToU8, zipSync } from 'fflate';

it('extracts stable blocks, image offsets, boxes, and merged table cells from a synthetic HWPX', () => {
  const { ir, assets } = extractHwpx(hwpxFixture(), 'ANSWER');
  expect(ir.blocks).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'A:b1',
        kind: 'para',
        text: '1. 가나다 & A\n끝',
      }),
      expect.objectContaining({
        kind: 'para',
        text: '① ② ',
        inlineImages: [
          { assetId: 1, offset: 4 },
          { assetId: 2, offset: 4 },
        ],
      }),
      expect.objectContaining({ kind: 'box', text: '대화', shape: false }),
      expect.objectContaining({
        kind: 'box',
        text: '[2~3번] 글상자',
        shape: true,
      }),
      expect.objectContaining({
        kind: 'table',
        rows: 1,
        cols: 2,
        cells: [
          expect.objectContaining({
            r: 0,
            c: 0,
            colSpan: 2,
            text: '표 내용',
            children: [
              expect.objectContaining({ kind: 'table', rows: 1, cols: 2 }),
            ],
          }),
        ],
      }),
    ]),
  );
  expect(
    [...assets.values()].filter((asset) => asset.kind === 'EMBEDDED'),
  ).toHaveLength(2);
});

it('rejects encrypted, corrupted, and over-limit packages', () => {
  expect(() =>
    extractHwpx(hwpxFixture({ encrypted: true }), 'QUESTION'),
  ).toThrow('암호');
  expect(() => extractHwpx(Buffer.from('not a zip'), 'QUESTION')).toThrow(
    'PDF 또는 HWPX',
  );
  expect(() =>
    extractHwpx(hwpxFixture({ extraBytes: 4096 }), 'QUESTION', {
      maxEntryBytes: 4000,
    }),
  ).toThrow('너무 큽니다');
});

it('keeps grouped picture and slot labels as one asset rather than separate text boxes', () => {
  const overlays = ['㉠', '㉡', '㉢']
    .map(
      (label, index) =>
        `<rect><offset x="${30 + index * 80}" y="40"/><orgSz width="50" height="50"/><drawText><subList><p><run><t>${label}</t></run></p></subList></drawText></rect>`,
    )
    .join('');
  const bytes = zipSync({
    mimetype: strToU8('application/hwp+zip'),
    'Contents/content.hpf': strToU8(
      '<package><manifest><item id="s" href="Contents/section0.xml"/><item id="picture" href="BinData/test.png"/></manifest><spine><itemref idref="s"/></spine></package>',
    ),
    'Contents/section0.xml': strToU8(
      `<sec><p><run><container><orgSz width="300" height="120"/><curSz width="0" height="0"/><sz width="300" height="120"/><pic><orgSz width="300" height="120"/><img binaryItemIDRef="picture"/></pic>${overlays}</container></run></p></sec>`,
    ),
    'BinData/test.png': createCanvas(300, 120).toBuffer('image/png'),
  });
  const { ir, assets } = extractHwpx(Buffer.from(bytes), 'QUESTION');
  expect(ir.blocks).toEqual([
    expect.objectContaining({
      kind: 'image',
      overlayLabels: ['㉠', '㉡', '㉢'],
    }),
  ]);
  expect([...assets.values()]).toEqual([
    expect.objectContaining({
      kind: 'EMBEDDED',
      sourceRef: expect.objectContaining({
        composite: true,
        binItemId: 'picture',
        labels: ['㉠', '㉡', '㉢'],
      }),
    }),
  ]);
});

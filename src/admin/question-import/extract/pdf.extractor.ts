import { createCanvas } from '@napi-rs/canvas';
import { createRequire } from 'module';
import { dirname, join } from 'path';
import type {
  PDFDocumentProxy,
  TextItem,
} from 'pdfjs-dist/types/src/display/api';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import {
  BoundingBox,
  DocumentRole,
  ExtractedAsset,
  ExtractedDocument,
  IRBlock,
  IRPage,
} from '../types/document-ir';

const load = createRequire(__filename);
const pkg = dirname(load.resolve('pdfjs-dist/package.json'));
const loadPdf = load('./pdf-bridge.cjs') as () => Promise<
  typeof import('pdfjs-dist')
>;
interface Chunk {
  text: string;
  bbox: BoundingBox;
}
const normal = (value: number, size: number) =>
  Math.max(0, Math.min(1000, Math.round((value * 1000) / size)));

function linesOf(items: Chunk[]): Chunk[] {
  const rows: Chunk[][] = [];
  for (const item of [...items].sort(
    (a, b) => a.bbox[3] - b.bbox[3] || a.bbox[0] - b.bbox[0],
  )) {
    const row = rows.at(-1);
    if (!row || Math.abs(row[0].bbox[3] - item.bbox[3]) > 5) rows.push([item]);
    else row.push(item);
  }
  const combine = (row: Chunk[]) => {
    const sorted = [...row].sort((a, b) => a.bbox[0] - b.bbox[0]);
    return {
      text: sorted
        .map(
          (item, i) =>
            (i > 0 && item.bbox[0] - sorted[i - 1].bbox[2] > 4 ? ' ' : '') +
            item.text,
        )
        .join('')
        .trim(),
      bbox: [
        Math.min(...row.map(({ bbox }) => bbox[0])),
        Math.min(...row.map(({ bbox }) => bbox[1])),
        Math.max(...row.map(({ bbox }) => bbox[2])),
        Math.max(...row.map(({ bbox }) => bbox[3])),
      ] as BoundingBox,
    };
  };
  const separated = rows.map((row) => {
    const left = row.filter(({ bbox }) => bbox[2] < 497);
    const right = row.filter(({ bbox }) => bbox[0] > 503);
    return { row, left, right, spans: left.length + right.length < row.length };
  });
  if (
    separated.filter(
      ({ left, right, spans }) => !spans && left.length && right.length,
    ).length < 3
  )
    return rows.map(combine);
  const ordered: Chunk[] = [];
  let left: Chunk[] = [];
  let right: Chunk[] = [];
  const flush = () => {
    ordered.push(...left, ...right);
    left = [];
    right = [];
  };
  for (const row of separated) {
    if (row.spans) {
      flush();
      ordered.push(combine(row.row));
      continue;
    }
    if (row.left.length) left.push(combine(row.left));
    if (row.right.length) right.push(combine(row.right));
  }
  flush();
  return ordered;
}

export async function extractPdf(
  buffer: Buffer,
  role: DocumentRole,
): Promise<ExtractedDocument> {
  const pdf = await loadPdf();
  const task = pdf.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: false,
    isEvalSupported: false,
    isOffscreenCanvasSupported: false,
    useWorkerFetch: false,
    canvasMaxAreaInBytes: 32 * 1024 ** 2,
    maxImageSize: 40_000_000,
    cMapUrl: join(pkg, 'cmaps').replaceAll('\\', '/') + '/',
    cMapPacked: true,
    standardFontDataUrl:
      join(pkg, 'standard_fonts').replaceAll('\\', '/') + '/',
    wasmUrl: join(pkg, 'wasm').replaceAll('\\', '/') + '/',
  });
  let document: PDFDocumentProxy;
  try {
    document = await task.promise;
    if (document.numPages < 1 || document.numPages > 300)
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
    const pages: IRPage[] = [];
    const blocks: IRBlock[] = [];
    const assets = new Map<number, ExtractedAsset>();
    const assetPrefix = role === 'ANSWER' ? 'A:' : '';
    let chars = 0;
    let totalRenderBytes = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
      const page = await document.getPage(pageNumber);
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(
          150 / 72,
          2000 / Math.max(base.width, base.height),
        );
        if (!Number.isFinite(scale) || scale <= 0)
          throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
        const viewport = page.getViewport({ scale });
        const canvas = createCanvas(
          Math.max(1, Math.ceil(viewport.width)),
          Math.max(1, Math.ceil(viewport.height)),
        );
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: canvas.getContext(
            '2d',
          ) as unknown as CanvasRenderingContext2D,
          viewport,
          annotationMode: 0,
          background: '#fff',
        }).promise;
        const image = await canvas.encode('png');
        totalRenderBytes += image.length;
        if (totalRenderBytes > 400 * 1024 ** 2)
          throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
        assets.set(pageNumber, {
          kind: 'PAGE_RENDER',
          buffer: image,
          sourceRef: { page: pageNumber, role },
        });
        const text = await page.getTextContent();
        const fragments = text.items
          .filter(
            (entry): entry is TextItem =>
              'str' in entry && Boolean(entry.str.trim()),
          )
          .map((item): Chunk => {
            const [x, y] = base.convertToViewportPoint(
              item.transform[4],
              item.transform[5],
            );
            const w = Math.abs(item.width);
            const h = Math.max(1, Math.abs(item.height));
            return {
              text: item.str,
              bbox: [
                normal(x, base.width),
                normal(y - h, base.height),
                normal(x + w, base.width),
                normal(y, base.height),
              ],
            };
          });
        const id = `${assetPrefix}p${pageNumber}`;
        const lines = linesOf(fragments).map((line, index) => ({
          ...line,
          id: `${id}.l${index + 1}`,
        }));
        chars += lines.reduce((sum, line) => sum + line.text.length, 0);
        blocks.push({
          id,
          section: pageNumber,
          kind: 'para',
          styleKey: 'pdf-page',
          text: '',
        });
        blocks.push(
          ...lines.map(
            (line): IRBlock => ({
              id: line.id,
              section: pageNumber,
              kind: 'para',
              styleKey: 'pdf-line',
              text: line.text,
            }),
          ),
        );
        pages.push({
          page: pageNumber,
          renderAssetId: pageNumber,
          width: canvas.width,
          height: canvas.height,
          lines,
        });
      } finally {
        page.cleanup();
      }
    }
    return {
      ir: {
        fileType: 'PDF',
        role,
        title: null,
        blocks,
        pages,
        ocrMode: chars / pages.length < 50,
        stats: { pages: pages.length, characters: chars },
      },
      assets,
    };
  } catch (error) {
    if (error instanceof CustomHttpException) throw error;
    if (error instanceof Error && error.name === 'PasswordException')
      throw new CustomHttpException(ErrorCodes.IMPORT_ENCRYPTED);
    throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
  } finally {
    await task.destroy();
  }
}

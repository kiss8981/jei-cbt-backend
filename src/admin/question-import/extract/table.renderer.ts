import {
  Canvas,
  CanvasRenderingContext2D,
  createCanvas,
  GlobalFonts,
  Image,
  loadImage,
} from '@napi-rs/canvas';
import { existsSync } from 'fs';
import { join } from 'path';
import { allBlocks, blockAssets, IRTable } from '../types/document-ir';

const fontName = 'Question Import Korean';
const padding = 10;
const lineHeight = 22;
let registered = false;

export function importRenderFont() {
  if (registered) return fontName;
  for (const root of ['../../../assets/fonts', '../../../../assets/fonts']) {
    const path = join(__dirname, root, 'NotoSansKR-Regular.otf');
    if (existsSync(path) && GlobalFonts.registerFromPath(path, fontName)) {
      registered = true;
      return fontName;
    }
  }
  throw new Error('Bundled table font is unavailable.');
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number) {
  return text.split('\n').flatMap((paragraph) => {
    const lines: string[] = [];
    let current = '';
    for (const char of Array.from(paragraph)) {
      if (current && ctx.measureText(current + char).width > width) {
        lines.push(current);
        current = '';
      }
      current += char;
    }
    lines.push(current);
    return lines;
  });
}

export async function renderImportTable(
  table: IRTable,
  imageForAsset: (assetId: number) => Promise<Buffer | null> = async () => null,
  width = 900,
): Promise<Buffer> {
  if (table.rows < 1 || table.rows > 230 || table.cols < 1 || table.cols > 70)
    throw new Error('Table size exceeds the rendering limit.');
  importRenderFont();
  const measurement = createCanvas(1, 1).getContext('2d');
  measurement.font = `16px "${fontName}"`;
  const minColumn = width / table.cols;
  const columnWeights = Array.from({ length: table.cols }, (_, column) => {
    const cell = table.cells.find(
      (cell) => cell.c === column && cell.colSpan === 1 && cell.width,
    );
    return cell?.width ?? 0;
  });
  const knownWeights = columnWeights.filter(Boolean);
  const weightAverage = knownWeights.length
    ? knownWeights.reduce((sum, weight) => sum + weight, 0) /
      knownWeights.length
    : minColumn;
  const weights = columnWeights.map((weight) => weight || weightAverage);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const columns = [0];
  for (const weight of weights)
    columns.push(columns.at(-1) + (width * weight) / total);

  const rowHeights = Array<number>(table.rows).fill(lineHeight + padding);
  const layouts = [];
  for (const cell of table.cells) {
    const spanEnd = cell.c + cell.colSpan;
    const cellWidth = columns[spanEnd] - columns[cell.c];
    const contentWidth = Math.max(1, cellWidth - padding * 2);
    const lines = wrap(measurement, cell.text.slice(0, 8000), contentWidth);
    const drawings: { image: Image | Canvas; width: number; height: number }[] =
      [];
    const childIds = new Set<number>();
    for (const block of cell.children) {
      if (block.kind === 'table') {
        const image = await loadImage(
          await renderImportTable(
            block,
            imageForAsset,
            Math.max(100, Math.floor(contentWidth)),
          ),
        );
        const w = Math.min(image.width, contentWidth);
        drawings.push({
          image,
          width: w,
          height: (w * image.height) / image.width,
        });
      } else
        for (const inner of allBlocks([block])) {
          for (const assetId of blockAssets(inner)) childIds.add(assetId);
        }
    }
    for (const assetId of childIds) {
      const buffer = await imageForAsset(assetId);
      if (!buffer) continue;
      const image = await loadImage(buffer);
      const w = Math.min(image.width, contentWidth);
      drawings.push({
        image,
        width: w,
        height: (w * image.height) / image.width,
      });
    }
    const height =
      2 * padding +
      lines.length * lineHeight +
      drawings.reduce((sum, drawing) => sum + drawing.height + padding, 0);
    const rowEnd = cell.r + cell.rowSpan;
    const currentHeight = rowHeights
      .slice(cell.r, rowEnd)
      .reduce((sum, h) => sum + h, 0);
    if (currentHeight < height)
      rowHeights[rowEnd - 1] += height - currentHeight;
    layouts.push({ cell, cellWidth, lines, drawings });
  }

  const rows = [0];
  for (const rowHeight of rowHeights) rows.push(rows.at(-1) + rowHeight);
  const totalHeight = rows.at(-1);
  if (!Number.isFinite(totalHeight) || totalHeight > 14000)
    throw new Error('Table layout is too tall.');
  const canvas = createCanvas(width + 1, Math.ceil(totalHeight) + 1);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = `16px "${fontName}"`;
  ctx.textBaseline = 'top';
  ctx.lineWidth = 1;
  for (const { cell, cellWidth, lines, drawings } of layouts) {
    const x = columns[cell.c];
    const y = rows[cell.r];
    const height = rows[cell.r + cell.rowSpan] - y;
    ctx.strokeStyle = '#677181';
    ctx.strokeRect(x + 0.5, y + 0.5, cellWidth, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 1, y + 1, Math.max(1, cellWidth - 2), height - 2);
    ctx.clip();
    ctx.fillStyle = '#17212d';
    let cursor = y + padding;
    for (const line of lines) {
      ctx.fillText(line, x + padding, cursor);
      cursor += lineHeight;
    }
    for (const drawing of drawings) {
      ctx.drawImage(
        drawing.image,
        x + padding,
        cursor,
        drawing.width,
        drawing.height,
      );
      cursor += drawing.height + padding;
    }
    ctx.restore();
  }
  return canvas.encode('png');
}

import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { ImageComposite } from '../types/document-ir';
import { importRenderFont } from './table.renderer';

export async function renderImportComposite(
  background: Buffer,
  layout: ImageComposite,
) {
  const image = await loadImage(background);
  const scale = Math.min(
    1600 / Math.max(layout.width, layout.height),
    Math.max(720, image.width) / layout.width,
  );
  const width = Math.max(1, Math.round(layout.width * scale));
  const height = Math.max(1, Math.round(layout.height * scale));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const font = importRenderFont();
  ctx.drawImage(image, 0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const box of layout.labels) {
    const x = box.x * scale;
    const y = box.y * scale;
    const w = box.width * scale;
    const h = box.height * scale;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#b91c1c';
    ctx.lineWidth = Math.max(1, Math.min(3, h / 12));
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#171717';
    ctx.font = `${Math.max(3, Math.floor(h * 0.72))}px "${font}"`;
    ctx.fillText(
      box.text.replace(/\s+/gu, ' '),
      x + w / 2,
      y + h / 2,
      Math.max(1, w - 4),
    );
  }
  return canvas.toBuffer('image/png');
}

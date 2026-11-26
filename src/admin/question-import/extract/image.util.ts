import { BoundingBox } from '../types/document-ir';
import { createHash } from 'crypto';
import sharp = require('sharp');

export interface PreparedImage {
  buffer: Buffer;
  width: number;
  height: number;
  mimeType: 'image/png' | 'image/jpeg';
  sha256: string;
  dhash: string;
}

const input = { limitInputPixels: 40_000_000, failOn: 'error' as const };

export async function normalizeImportImage(
  buffer: Buffer,
  lossless = false,
): Promise<PreparedImage> {
  const image = sharp(buffer, input);
  const info = await image.metadata();
  const png = lossless || info.hasAlpha || info.format !== 'jpeg';
  const resized = image
    .rotate()
    .resize(2000, 2000, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb');
  const converted = await (
    png ? resized.png() : resized.jpeg({ quality: 85 })
  ).toBuffer({ resolveWithObject: true });
  const raw = await sharp(converted.data, input)
    .flatten({ background: '#fff' })
    .resize(9, 8, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();
  let hash = 0n;
  for (let row = 0; row < 8; row++) {
    for (let column = 0; column < 8; column++) {
      const index = row * 9 + column;
      hash = (hash << 1n) | (raw[index] > raw[index + 1] ? 1n : 0n);
    }
  }
  return {
    buffer: converted.data,
    width: converted.info.width,
    height: converted.info.height,
    mimeType: png ? 'image/png' : 'image/jpeg',
    sha256: createHash('sha256').update(converted.data).digest('hex'),
    dhash: hash.toString(16).padStart(16, '0'),
  };
}

export function validImportBox(box: unknown): box is BoundingBox {
  return (
    Array.isArray(box) &&
    box.length === 4 &&
    box.every(
      (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1000,
    ) &&
    box[2] > box[0] &&
    box[3] > box[1]
  );
}

export async function cropImportImage(
  buffer: Buffer,
  box: BoundingBox,
  snap = true,
) {
  if (!validImportBox(box)) throw new Error('이미지 영역을 확인해 주세요.');
  const image = sharp(buffer, input);
  const { data, info } = await image
    .clone()
    .flatten({ background: '#fff' })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  let x0 = Math.floor((box[0] * width) / 1000),
    y0 = Math.floor((box[1] * height) / 1000);
  let x1 = Math.min(
    width,
    Math.max(x0 + 1, Math.ceil((box[2] * width) / 1000)),
  );
  let y1 = Math.min(
    height,
    Math.max(y0 + 1, Math.ceil((box[3] * height) / 1000)),
  );
  const ink = (x: number, y: number) => {
    const i = (y * width + x) * channels;
    return Math.min(data[i], data[i + 1], data[i + 2]) < 243;
  };
  const column = (x: number) => {
    for (let y = y0; y < y1; y++) if (ink(x, y)) return true;
    return false;
  };
  const row = (y: number) => {
    for (let x = x0; x < x1; x++) if (ink(x, y)) return true;
    return false;
  };
  if (snap) {
    const xMargin = Math.ceil(width * 0.03),
      yMargin = Math.ceil(height * 0.03);
    const minX = Math.max(0, x0 - xMargin),
      maxX = Math.min(width, x1 + xMargin);
    const minY = Math.max(0, y0 - yMargin),
      maxY = Math.min(height, y1 + yMargin);
    while (x0 > minX && column(x0) && column(x0 - 1)) x0--;
    while (x1 < maxX && column(x1 - 1) && column(x1)) x1++;
    while (y0 > minY && row(y0) && row(y0 - 1)) y0--;
    while (y1 < maxY && row(y1 - 1) && row(y1)) y1++;
    const trimmed = [x0, y0, x1, y1];
    while (x0 < x1 - 1 && !column(x0)) x0++;
    while (x1 > x0 + 1 && !column(x1 - 1)) x1--;
    while (y0 < y1 - 1 && !row(y0)) y0++;
    while (y1 > y0 + 1 && !row(y1 - 1)) y1--;
    if (x1 - x0 < 2 || y1 - y0 < 2) [x0, y0, x1, y1] = trimmed;
  }
  return normalizeImportImage(
    await image
      .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
      .png()
      .toBuffer(),
    true,
  );
}

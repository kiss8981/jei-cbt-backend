import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { join } from 'path';

function document(objects: (string | Buffer)[]) {
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')];
  let offset = parts[0].length;
  const addresses = [];
  for (const [index, content] of objects.entries()) {
    const object = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`),
      Buffer.from(content),
      Buffer.from('\nendobj\n'),
    ]);
    addresses.push(offset);
    offset += object.length;
    parts.push(object);
  }
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${addresses.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${offset}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(parts);
}

const stream = (bytes: Buffer, dictionary = '') =>
  Buffer.concat([
    Buffer.from(`<< ${dictionary} /Length ${bytes.length} >>\nstream\n`),
    bytes,
    Buffer.from('\nendstream'),
  ]);

export function textPdfFixture() {
  const lines =
    'BT /F1 13 Tf 20 280 Td (1. Identify the best question from this fictional workbook.) Tj 0 -22 Td (2. Explain how you obtained your answer.) Tj ET';
  return document([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 300] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream(Buffer.from(lines)),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
}

export async function scannedKoreanFixture() {
  GlobalFonts.registerFromPath(
    join(__dirname, '../../../../assets/fonts/NotoSansKR-Regular.otf'),
    'ImportPdfFixture',
  );
  const canvas = createCanvas(420, 300);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 420, 300);
  ctx.fillStyle = '#161616';
  ctx.font = '22px ImportPdfFixture';
  ctx.fillText('1. 알맞은 그림을 고르세요.', 20, 60);
  ctx.fillText('① 나무  ② 풀', 20, 100);
  const suffix = stream(
    await canvas.encode('jpeg'),
    '/Type /XObject /Subtype /Image /Width 420 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode',
  );
  return document([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 420 300] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>',
    stream(Buffer.from('q 420 0 0 300 0 0 cm /Im0 Do Q')),
    suffix,
  ]);
}

import { posix } from 'path';
import { strFromU8, unzipSync } from 'fflate';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';
import {
  DocumentRole,
  ExtractedAsset,
  ExtractedDocument,
  IRBlock,
  IRCell,
  IRParagraph,
  IRTable,
} from '../types/document-ir';
import { child, descendants, parseXml, XmlNode, xmlText } from './hwpx.xml';

interface ZipLimits {
  maxEntries: number;
  maxEntryBytes: number;
  maxExpandedBytes: number;
}
const defaultLimits: ZipLimits = {
  maxEntries: 5000,
  maxEntryBytes: 60 * 1024 ** 2,
  maxExpandedBytes: 500 * 1024 ** 2,
};
const special = new Set([
  'pic',
  'tbl',
  'rect',
  'ellipse',
  'container',
  'footNote',
  'equation',
  'polygon',
  'arc',
  'line',
  'curve',
  'connectLine',
  'ole',
]);
const skipped = new Set([
  'header',
  'footer',
  'secPr',
  'linesegarray',
  'endNote',
]);

function unpack(file: Buffer, limits: ZipLimits) {
  let count = 0;
  let size = 0;
  const visited = new Set<string>();
  try {
    const entries = unzipSync(file, {
      filter: (entry) => {
        if (
          visited.has(entry.name) ||
          entry.name
            .split(/[/\\]/)
            .some((part) => part === '..' || part === '__proto__') ||
          /^[/\\]|^[a-z]:/i.test(entry.name)
        )
          throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
        visited.add(entry.name);
        count++;
        size += entry.originalSize;
        if (
          count > limits.maxEntries ||
          entry.originalSize > limits.maxEntryBytes ||
          size > limits.maxExpandedBytes
        )
          throw new CustomHttpException(ErrorCodes.IMPORT_FILE_TOO_LARGE);
        return true;
      },
    });
    const bytes = entries['META-INF/manifest.xml'];
    if (
      bytes &&
      /<(?:[\w.-]+:)?encryption-data(?:\s|\/|>)/i.test(strFromU8(bytes))
    )
      throw new CustomHttpException(ErrorCodes.IMPORT_ENCRYPTED);
    if (
      !entries.mimetype ||
      strFromU8(entries.mimetype).trim() !== 'application/hwp+zip' ||
      !entries['Contents/content.hpf']
    )
      throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
    return entries;
  } catch (error) {
    if (error instanceof CustomHttpException) throw error;
    if (/password|encrypt/i.test(String(error)))
      throw new CustomHttpException(ErrorCodes.IMPORT_ENCRYPTED);
    throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
  }
}

function positive(value?: string) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function geometry(node: XmlNode, sizes: string[]) {
  for (const name of sizes) {
    const attributes = child(node, name)?.attrs;
    const width = positive(attributes?.width);
    const height = positive(attributes?.height);
    if (width && height) return { width, height };
  }
  return null;
}

export function extractHwpx(
  file: Buffer,
  role: DocumentRole,
  options: Partial<ZipLimits> = {},
): ExtractedDocument {
  const entries = unpack(file, { ...defaultLimits, ...options });
  const hpf = parseXml(entries['Contents/content.hpf']);
  const manifest = new Map<string, string>();
  for (const node of child(hpf, 'manifest')?.children ?? []) {
    if (node.name !== 'item' || !node.attrs.id || !node.attrs.href) continue;
    const path = posix.normalize(node.attrs.href.replaceAll('\\', '/'));
    if (path.startsWith('../') || posix.isAbsolute(path)) continue;
    if (Object.prototype.hasOwnProperty.call(entries, path))
      manifest.set(node.attrs.id, path);
    else if (Object.prototype.hasOwnProperty.call(entries, 'Contents/' + path))
      manifest.set(node.attrs.id, 'Contents/' + path);
  }
  const assetKeys = new Map<string, number>();
  const assets = new Map<number, ExtractedAsset>();
  const topBlocks: IRBlock[] = [];
  const stats = {
    sections: 0,
    paragraphs: 0,
    images: 0,
    missingImages: 0,
    tables: 0,
  };
  const prefix = role === 'ANSWER' ? 'A:b' : 'b';
  let blockSequence = 0;
  let assetSequence = 0;
  let section = 0;
  const nextId = () => prefix + ++blockSequence;

  function pictureData(node: XmlNode) {
    const binaryId = [...descendants(node, 'img')].find(
      (img) => img.attrs.binaryItemIDRef,
    )?.attrs.binaryItemIDRef;
    const path = binaryId && manifest.get(binaryId);
    const data = path && entries[path];
    return data && path.startsWith('BinData/')
      ? { binaryId, path, data }
      : null;
  }

  function picture(node: XmlNode, id: string) {
    const image = pictureData(node);
    if (!image) {
      stats.missingImages++;
      return null;
    }
    const { binaryId, path, data } = image;
    let assetId = assetKeys.get(path);
    if (assetId === undefined) {
      assetId = ++assetSequence;
      assetKeys.set(path, assetId);
      assets.set(assetId, {
        kind: 'EMBEDDED',
        buffer: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
        sourceRef: { binItemId: binaryId, blockId: id, entry: path },
      });
    }
    stats.images++;
    const size = child(node, 'orgSz') ?? child(node, 'curSz');
    return {
      kind: 'image' as const,
      id,
      section,
      assetId,
      width: positive(size?.attrs.width),
      height: positive(size?.attrs.height),
      inline: child(node, 'pos')?.attrs.treatAsChar === '1',
    };
  }

  function composite(node: XmlNode, id: string): IRBlock | null {
    const shapes = node.children.filter((entry) => special.has(entry.name));
    const pictures = shapes.filter((entry) => entry.name === 'pic');
    const rectangles = shapes.filter((entry) => entry.name === 'rect');
    if (
      pictures.length !== 1 ||
      !rectangles.length ||
      pictures.length + rectangles.length !== shapes.length
    )
      return null;
    const size = geometry(node, ['orgSz', 'sz', 'curSz']);
    const picture = pictureData(pictures[0]);
    if (!size || !picture) return null;
    const labels = rectangles
      .flatMap((rectangle) => {
        const draw = child(rectangle, 'drawText');
        const text = draw && xmlText(draw).trim();
        const offset = child(rectangle, 'offset')?.attrs;
        const x = Number(offset?.x);
        const y = Number(offset?.y);
        const box = geometry(rectangle, ['curSz', 'orgSz', 'sz']);
        return text &&
          box &&
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          x >= 0 &&
          y >= 0 &&
          x + box.width / 2 <= size.width &&
          y + box.height / 2 <= size.height
          ? [{ ...box, x, y, text }]
          : [];
      })
      .sort((a, b) => a.y - b.y || a.x - b.x);
    if (labels.length !== rectangles.length) return null;
    const assetId = ++assetSequence;
    const overlayLabels = labels.map(({ text }) => text);
    assets.set(assetId, {
      kind: 'EMBEDDED',
      buffer: Buffer.from(
        picture.data.buffer,
        picture.data.byteOffset,
        picture.data.byteLength,
      ),
      composite: { ...size, labels },
      sourceRef: {
        composite: true,
        binItemId: picture.binaryId,
        labels: overlayLabels,
        blockId: id,
      },
    });
    stats.images++;
    return {
      kind: 'image',
      id,
      section,
      assetId,
      ...size,
      inline: false,
      overlayLabels,
    };
  }

  function table(node: XmlNode, id: string): IRBlock {
    stats.tables++;
    const cells: IRCell[] = [];
    let nested = 0;
    const rows = node.children.filter((child) => child.name === 'tr');
    for (const [rowIndex, row] of rows.entries()) {
      let columnIndex = 0;
      for (const tc of row.children.filter((item) => item.name === 'tc')) {
        const address = child(tc, 'cellAddr')?.attrs;
        const span = child(tc, 'cellSpan')?.attrs;
        const cellBlocks = contents(
          child(tc, 'subList') ?? tc,
          () => `${id}.${++nested}`,
        );
        const text = cellBlocks
          .filter((block) => block.kind === 'para')
          .map((block) => block.text)
          .join('\n');
        const colSpan = Math.max(1, positive(span?.colSpan));
        const c =
          address?.colAddr == null ? columnIndex : positive(address.colAddr);
        cells.push({
          r: address?.rowAddr == null ? rowIndex : positive(address.rowAddr),
          c,
          rowSpan: Math.max(1, positive(span?.rowSpan)),
          colSpan,
          text,
          width: positive(child(tc, 'cellSz')?.attrs.width) || undefined,
          children: cellBlocks.filter(
            (block) => block.kind !== 'para' || block.inlineImages?.length,
          ),
        });
        columnIndex = c + colSpan;
      }
    }
    const rowCount = Math.max(
      positive(node.attrs.rowCnt),
      rows.length,
      ...cells.map((cell) => cell.r + cell.rowSpan),
    );
    const cols = Math.max(
      positive(node.attrs.colCnt),
      ...cells.map((cell) => cell.c + cell.colSpan),
    );
    if (rowCount === 1 && cols === 1)
      return {
        kind: 'box',
        id,
        section,
        shape: false,
        text: cells[0]?.text ?? '',
        children: cells[0]?.children ?? [],
      };
    const assetId = ++assetSequence;
    const block: IRTable = {
      kind: 'table',
      id,
      section,
      rows: rowCount,
      cols,
      cells,
      renderAssetId: assetId,
    };
    assets.set(assetId, {
      kind: 'TABLE_RENDER',
      table: block,
      sourceRef: { blockId: id },
    });
    return block;
  }

  function shape(node: XmlNode, id: string): IRBlock | null {
    const draw = child(node, 'drawText');
    if (!draw) return null;
    let sub = 0;
    const blocks = contents(
      child(draw, 'subList') ?? draw,
      () => `${id}.${++sub}`,
    );
    return {
      kind: 'box',
      id,
      section,
      shape: true,
      text: blocks
        .filter((block) => block.kind === 'para')
        .map((block) => block.text)
        .join('\n'),
      children: blocks.filter(
        (block) => block.kind !== 'para' || block.inlineImages?.length,
      ),
    };
  }

  function paragraph(node: XmlNode, makeId: () => string, footnote = false) {
    const blocks: IRBlock[] = [];
    if (node.attrs.pageBreak === '1')
      blocks.push({ id: makeId(), section, kind: 'pageBreak' });
    const id = makeId();
    const para: IRParagraph = {
      kind: 'para',
      id,
      section,
      text: '',
      styleKey: `${node.attrs.paraPrIDRef ?? ''}/${node.attrs.styleIDRef ?? ''}`,
      ...(footnote ? { footnote } : {}),
    };
    const extras: IRBlock[] = [];
    let sub = 0;
    const subId = () => `${id}.${++sub}`;

    const scan = (part: XmlNode, inText = false) => {
      if (skipped.has(part.name)) return;
      if (part.name === '#text') {
        if (inText) para.text += part.value ?? '';
      } else if (part.name === 'lineBreak' || part.name === 'tab') {
        para.text += part.name === 'lineBreak' ? '\n' : ' ';
      } else if (part.name === 'pic') {
        const image = picture(part, subId());
        if (image?.inline)
          (para.inlineImages ??= []).push({
            assetId: image.assetId,
            offset: para.text.length,
          });
        else if (image) extras.push(image);
      } else if (part.name === 'tbl') {
        extras.push(table(part, subId()));
      } else if (part.name === 'container') {
        const composed = composite(part, `${id}.${sub + 1}`);
        if (composed) {
          sub++;
          extras.push(composed);
        } else for (const nested of part.children) scan(nested, inText);
      } else if (part.name === 'equation') {
        const script = [...descendants(part, 'script')][0];
        para.text += `[수식: ${script ? xmlText(script) : ''}]`;
        para.equations = true;
      } else if (part.name === 'footNote') {
        const notes = [...descendants(part, 'p')];
        for (const note of notes) extras.push(...paragraph(note, subId, true));
      } else if (special.has(part.name) && part.name !== 'container') {
        const box = shape(part, subId());
        if (box) extras.push(box);
        else para.hasUnrenderedShapes = true;
      } else {
        for (const nested of part.children)
          scan(nested, inText || part.name === 't');
      }
    };
    for (const part of node.children) scan(part);
    if (
      para.text.trim() ||
      para.inlineImages?.length ||
      para.hasUnrenderedShapes
    ) {
      stats.paragraphs++;
      blocks.push(para);
    }
    return [...blocks, ...extras];
  }

  function contents(root: XmlNode, makeId: () => string) {
    return root.children.flatMap((node): IRBlock[] => {
      if (node.name === 'p') return paragraph(node, makeId);
      if (skipped.has(node.name)) return [];
      if (node.name === 'tbl') return [table(node, makeId())];
      return contents(node, makeId);
    });
  }

  for (const item of child(hpf, 'spine')?.children ?? []) {
    const path = manifest.get(item.attrs.idref);
    if (!path || !/(^|\/)section\d+\.xml$/i.test(path)) continue;
    section = Number(path.match(/section(\d+)\.xml$/i)?.[1] ?? stats.sections);
    const root = parseXml(entries[path]);
    if (root.name !== 'sec') continue;
    stats.sections++;
    topBlocks.push(...contents(root, nextId));
  }
  if (!stats.sections)
    throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
  const metadataTitle = child(child(hpf, 'metadata'), 'title');
  return {
    ir: {
      fileType: 'HWPX',
      role,
      title: metadataTitle ? xmlText(metadataTitle).trim() || null : null,
      blocks: topBlocks,
      stats,
    },
    assets,
  };
}

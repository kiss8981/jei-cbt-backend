import { FileType } from './import-draft';

export type DocumentRole = 'QUESTION' | 'ANSWER';
export type BoundingBox = [number, number, number, number];

interface SourceBlock {
  id: string;
  section: number;
}

export interface IRParagraph extends SourceBlock {
  kind: 'para';
  text: string;
  styleKey: string;
  inlineImages?: { assetId: number; offset: number }[];
  footnote?: boolean;
  equations?: boolean;
  hasUnrenderedShapes?: boolean;
}
export interface IRImage extends SourceBlock {
  kind: 'image';
  assetId: number;
  width: number;
  height: number;
  inline: boolean;
  overlayLabels?: string[];
}

export interface ImageComposite {
  width: number;
  height: number;
  labels: {
    x: number;
    y: number;
    width: number;
    height: number;
    text: string;
  }[];
}
export interface IRBox extends SourceBlock {
  kind: 'box';
  text: string;
  shape: boolean;
  children: IRBlock[];
}
export interface IRCell {
  r: number;
  c: number;
  rowSpan: number;
  colSpan: number;
  width?: number;
  text: string;
  children: IRBlock[];
}
export interface IRTable extends SourceBlock {
  kind: 'table';
  rows: number;
  cols: number;
  cells: IRCell[];
  renderAssetId: number | null;
}
export type IRBlock =
  | IRParagraph
  | IRImage
  | IRBox
  | IRTable
  | (SourceBlock & { kind: 'pageBreak' });
export interface IRPage {
  page: number;
  renderAssetId: number;
  width: number;
  height: number;
  lines: { id: string; text: string; bbox: BoundingBox }[];
}
export interface DocumentIR {
  fileType: FileType;
  role: DocumentRole;
  title: string | null;
  blocks: IRBlock[];
  pages?: IRPage[];
  ocrMode?: boolean;
  stats: Record<string, number>;
}

export type ExtractedAsset =
  | {
      kind: 'EMBEDDED' | 'PAGE_RENDER';
      buffer: Buffer;
      sourceRef: Record<string, unknown>;
      composite?: ImageComposite;
    }
  | {
      kind: 'TABLE_RENDER';
      table: IRTable;
      sourceRef: Record<string, unknown>;
    };

export interface ExtractedDocument {
  ir: DocumentIR;
  assets: Map<number, ExtractedAsset>;
}

export function* allBlocks(blocks: IRBlock[]): Generator<IRBlock> {
  for (const block of blocks) {
    yield block;
    if (block.kind === 'box') yield* allBlocks(block.children);
    if (block.kind === 'table')
      for (const cell of block.cells) yield* allBlocks(cell.children);
  }
}

export function blockAssets(block: IRBlock) {
  if (block.kind === 'para')
    return block.inlineImages?.map((image) => image.assetId) ?? [];
  if (block.kind === 'image') return [block.assetId];
  if (block.kind === 'table' && block.renderAssetId != null)
    return [block.renderAssetId];
  return [];
}

export function blockText(block: IRBlock) {
  if (block.kind === 'para' || block.kind === 'box') return block.text;
  if (block.kind === 'table') {
    const rows = new Map<number, string[]>();
    for (const cell of block.cells) {
      const row = rows.get(cell.r) ?? [];
      row.push(cell.text);
      rows.set(cell.r, row);
    }
    return [...rows.values()].map((row) => `| ${row.join(' | ')} |`).join('\n');
  }
  return '';
}

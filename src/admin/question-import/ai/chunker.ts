import { OutlineRegion } from '../types/ai-output';
import { IRBlock, blockText } from '../types/document-ir';
import { serializeBlocks } from '../extract/ir.serializer';
import { sourceNumber } from '../assemble/answer-matcher';

export const maxOutlineChars = 120_000;
export const maxSegmentChars = 25_000;
export const maxSegmentQuestions = 20;

export function blockSlice(
  blocks: IRBlock[],
  startRef: string,
  endRef: string,
) {
  const start = blocks.findIndex((b) => b.id === startRef);
  const end = blocks.findIndex((b) => b.id === endRef);
  return start < 0 || end < start ? [] : blocks.slice(start, end + 1);
}

export function outlineChunks(blocks: IRBlock[]) {
  if (serializeBlocks(blocks, true).length <= maxOutlineChars) return [blocks];
  const grouped = new Map<number, IRBlock[]>();
  for (const block of blocks) {
    const section = grouped.get(block.section) ?? [];
    section.push(block);
    grouped.set(block.section, section);
  }
  return [...grouped.values()].flatMap((section) => {
    const chunks: IRBlock[][] = [];
    let current: IRBlock[] = [];
    let chars = 0;
    for (const block of section) {
      const len = serializeBlocks([block], true).length + 1;
      if (current.length && chars + len > maxOutlineChars) {
        chunks.push(current);
        current = [];
        chars = 0;
      }
      current.push(block);
      chars += len;
    }
    if (current.length) chunks.push(current);
    return chunks;
  });
}

export function segmentChunks(
  blocks: IRBlock[],
  region: OutlineRegion,
): IRBlock[][] {
  if (!blocks.length) return [];
  const startsById = new Map(
    region.questionStarts.map(({ ref, number }) => [ref, sourceNumber(number)]),
  );
  const anchors = blocks.flatMap((block, index) =>
    startsById.has(block.id)
      ? [{ index, number: startsById.get(block.id) }]
      : [],
  );
  if (!anchors.length)
    return blocks.length > 200
      ? Array.from({ length: Math.ceil(blocks.length / 200) }, (_, index) =>
          blocks.slice(index * 200, (index + 1) * 200),
        )
      : [blocks];

  const attachedGroups = blocks.flatMap((block, index) => {
    if (!region.groupHeaderRefs.includes(block.id) && block.kind !== 'box')
      return [];
    const range = blockText(block).match(/\[\s*(\d+)\s*[~～–-]\s*(\d+)\s*번/u);
    return range
      ? [{ index, from: Number(range[1]), to: Number(range[2]) }]
      : [];
  });
  const units: { blocks: IRBlock[]; count: number }[] = [];
  for (let pos = 0; pos < anchors.length; ) {
    const first = pos;
    const number = Number(anchors[pos].number);
    const group = attachedGroups.find(
      (candidate) => number >= candidate.from && number <= candidate.to,
    );
    pos++;
    while (
      group &&
      pos < anchors.length &&
      Number(anchors[pos].number) <= group.to &&
      Number(anchors[pos].number) >= group.from
    )
      pos++;
    const followingNumber = Number(anchors[pos]?.number);
    const nextGroup = attachedGroups.find(
      (candidate) =>
        candidate.from === followingNumber &&
        candidate.index > anchors[pos - 1].index &&
        candidate.index < anchors[pos]?.index,
    );
    const boundary = nextGroup?.index ?? anchors[pos]?.index ?? blocks.length;
    const start = units.length
      ? blocks.indexOf(units.at(-1).blocks.at(-1)) + 1
      : 0;
    units.push({ blocks: blocks.slice(start, boundary), count: pos - first });
  }
  const chunks: IRBlock[][] = [];
  let active: IRBlock[] = [];
  let count = 0;
  let chars = 0;
  for (const unit of units) {
    const length = serializeBlocks(unit.blocks).length;
    if (
      active.length &&
      (count + unit.count > maxSegmentQuestions ||
        chars + length > maxSegmentChars)
    ) {
      chunks.push(active);
      active = [];
      chars = 0;
      count = 0;
    }
    active.push(...unit.blocks);
    chars += length;
    count += unit.count;
  }
  if (active.length) chunks.push(active);
  return chunks;
}

export function answerChunks(blocks: IRBlock[]) {
  const result: IRBlock[][] = [];
  let current: IRBlock[] = [];
  let size = 0;
  const flush = () => {
    if (current.length) result.push(current);
    current = [];
    size = 0;
  };
  for (const block of blocks) {
    if (block.kind === 'table' && block.rows > 18) {
      flush();
      const header = block.cells.filter((cell) => cell.r < 2);
      for (let row = 2; row < block.rows; row += 18) {
        result.push([
          {
            ...block,
            cells: [
              ...header,
              ...block.cells.filter(
                (cell) => cell.r >= row && cell.r < row + 18,
              ),
            ],
          },
        ]);
      }
      continue;
    }
    const length = serializeBlocks([block]).length;
    if (size + length > maxSegmentChars) flush();
    current.push(block);
    size += length;
  }
  flush();
  return result;
}

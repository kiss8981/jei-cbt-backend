import {
  allBlocks,
  blockText,
  DocumentIR,
  IRBlock,
} from '../types/document-ir';

export function serializeBlocks(blocks: IRBlock[], compact = false): string {
  return blocks
    .map((block) => {
      const id = block.id;
      if (block.kind === 'pageBreak') return `[${id}|PAGE_BREAK]`;
      if (block.kind === 'image' && compact) return `[${id}|IMG]`;
      if (block.kind === 'image')
        return `[${id}|IMG a${block.assetId} ${block.width}x${block.height}${block.inline ? ' inline' : ''}${block.overlayLabels?.length ? ` labels=${block.overlayLabels.join(',')}` : ''}]`;
      if (block.kind === 'table') {
        const header = `[${id}|TBL ${block.rows}x${block.cols}${!compact && block.renderAssetId ? ' a' + block.renderAssetId : ''}]`;
        if (compact)
          return (
            header + ' ' + blockText(block).slice(0, 60).replace(/\n/g, ' ')
          );
        return [
          header,
          ...block.cells.map(
            (cell) =>
              `  (r${cell.r},c${cell.c} span${cell.rowSpan}x${cell.colSpan}) ${cell.text}${cell.children.length ? '\n' + serializeBlocks(cell.children) : ''}`,
          ),
        ].join('\n');
      }
      if (block.kind === 'box')
        return `[${id}|BOX${block.shape ? ' shape' : ''}] ${compact ? block.text.slice(0, 60) : block.text}${!compact && block.children.length ? '\n' + serializeBlocks(block.children) : ''}`;
      let text = compact ? block.text.slice(0, 60) : block.text;
      if (!compact) {
        for (const image of [...(block.inlineImages ?? [])].reverse())
          text =
            text.slice(0, image.offset) +
            ` {IMG a${image.assetId}@${image.offset}} ` +
            text.slice(image.offset);
      }
      return `[${id}|P|${block.styleKey}] ${text}`;
    })
    .join('\n');
}

export function refsInBlocks(blocks: IRBlock[]) {
  return new Set([...allBlocks(blocks)].map((block) => block.id));
}

export function serializeDocument(ir: DocumentIR, compact = false) {
  if (!ir.pages) return serializeBlocks(ir.blocks, compact);
  return ir.pages
    .map((page) =>
      [
        `[p${page.page}|PAGE]`,
        ...page.lines.map(
          (line) =>
            `[${line.id}|LINE ${line.bbox.join(',')}] ${compact ? line.text.slice(0, 60) : line.text}`,
        ),
      ].join('\n'),
    )
    .join('\n');
}

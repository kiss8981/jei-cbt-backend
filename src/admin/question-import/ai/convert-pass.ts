import { pdfReference } from './pdf-analysis.service';
import { textFor } from '../assemble/assembler';
import type { ConversionImage } from '../assemble/interaction-converter';
import {
  allBlocks,
  blockAssets,
  type DocumentIR,
  type IRBlock,
} from '../types/document-ir';
import type { OutlineRegion, SegmentQuestion } from '../types/ai-output';

// Conversion is checkpointed with the existing SEGMENT enum in a disjoint range.
export const conversionChunkStart = 100_000;

export function conversionInput(
  outline: OutlineRegion,
  question: SegmentQuestion,
  document: DocumentIR,
  blocks: Map<string, IRBlock>,
  raw: string,
) {
  const options = question.task.optionRefs;
  const lists = question.task.listRefs;
  const excluded = new Set(
    [
      ...allBlocks(
        [...options, ...lists].map((ref) => blocks.get(ref)).filter(Boolean),
      ),
    ].flatMap(blockAssets),
  );
  const photos = (refs: string[], role: ConversionImage['role']) => {
    const found = new Map<number, ConversionImage>();
    const source = refs.map((ref) => blocks.get(ref)).filter(Boolean);
    for (const block of allBlocks(source)) {
      for (const assetId of blockAssets(block)) {
        if (role === 'material' && excluded.has(assetId)) continue;
        found.set(assetId, {
          role,
          assetId,
          ...(block.kind === 'image' ? { labels: block.overlayLabels } : {}),
        });
      }
    }
    return [...found.values()];
  };
  const materialRefs = [
    ...question.stem.refs,
    ...question.materials.flatMap(({ refs }) => refs),
  ];
  const pdfImages = (refs: string[], role: ConversionImage['role']) => {
    const found = new Map<string, ConversionImage>();
    for (const ref of refs) {
      const position = pdfReference(document, ref);
      const page = document.pages?.find(
        (entry) => entry.page === position?.page,
      );
      if (page && position)
        found.set(`${page.renderAssetId}:${position.bbox.join(',')}`, {
          role,
          assetId: page.renderAssetId,
          crop: position.bbox as ConversionImage['crop'],
        });
    }
    return [...found.values()];
  };
  const pdfMaterials: ConversionImage[] = question.materials.flatMap(
    ({ figure }) => {
      const page = document.pages?.find((entry) => entry.page === figure?.page);
      return page && figure
        ? [
            {
              role: 'material' as const,
              assetId: page.renderAssetId,
              crop: figure.bbox,
            },
          ]
        : [];
    },
  );
  const images =
    document.fileType === 'PDF'
      ? [
          ...(pdfMaterials.length
            ? pdfMaterials
            : pdfImages(materialRefs, 'material')),
          ...pdfImages(options, 'option'),
          ...pdfImages(lists, 'list'),
        ]
      : [
          ...photos(materialRefs, 'material'),
          ...photos(options, 'option'),
          ...photos(lists, 'list'),
        ];
  return {
    images,
    input: {
      number: question.number,
      region: outline.label,
      stem: textFor(question.stem, blocks, !!document.ocrMode),
      material: question.materials
        .map((source) => textFor(source, blocks, !!document.ocrMode))
        .filter(Boolean)
        .join('\n'),
      task: {
        kind: question.task.kind,
        slots: question.task.slotLabels,
        options: options.length,
        lists: lists.length,
      },
      answerKey: raw,
      images: images.map(({ role, labels }, i) => ({
        number: i + 1,
        role: { material: '자료', option: '보기', list: '펼침 목록' }[role],
        labels,
      })),
    },
  };
}

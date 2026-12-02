import { IRBlock } from '../types/document-ir';

const circles = [
  '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳',
  '➀➁➂➃➄➅➆➇➈➉',
  '❶❷❸❹❺❻❼❽❾❿',
  '➊➋➌➍➎➏➐➑➒➓',
];
const korean = 'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ';
const markerPattern =
  /[①-⑳➀-➉❶-❿➊-➓]|(?<![\p{L}\p{N}])(?:\(\d{1,2}\)|\d{1,2}\)|[ㄱ-ㅎ]\.)/gu;

export function choiceMarkerIndex(value: string) {
  const trimmed = value.trim();
  for (const group of circles) {
    const index = group.indexOf(trimmed);
    if (trimmed && trimmed.length === 1 && index >= 0) return index + 1;
  }
  if (/^[ㄱ-ㅎ]\.$/.test(trimmed))
    return korean.indexOf(trimmed[0]) + 1 || null;
  return /^\(?\d{1,2}\)?$/.test(trimmed)
    ? Number(trimmed.replace(/[()]/g, ''))
    : null;
}

interface Choice {
  marker: string;
  content: string;
  index: number;
  assetId?: number;
  ref: string;
}
export function parseChoiceBlocks(blocks: IRBlock[]) {
  const choices: Choice[] = [];
  let ambiguous = false;
  for (const block of blocks) {
    if (block.kind === 'image') {
      const previous = choices.at(-1);
      if (previous && previous.assetId == null)
        previous.assetId = block.assetId;
      else ambiguous = true;
      continue;
    }
    if (block.kind !== 'para') continue;
    const matches = [...block.text.matchAll(markerPattern)];
    const parsed = matches.map((m, index): Choice => {
      const marker = m[0];
      return {
        marker,
        content:
          block.text
            .slice(
              m.index + marker.length,
              matches[index + 1]?.index ?? block.text.length,
            )
            .trim() || marker,
        index: choiceMarkerIndex(marker) ?? index + 1,
        ref: block.id,
      };
    });
    const images = block.inlineImages ?? [];
    if (
      images.length > 1 &&
      images.length === parsed.length &&
      images.every((image) => image.offset === images[0].offset)
    ) {
      images.forEach((image, index) => {
        parsed[index].assetId = image.assetId;
      });
    } else {
      for (const image of images) {
        let index = matches.length - 1;
        while (index >= 0 && image.offset <= matches[index].index) index--;
        if (index === -1 || parsed[index].assetId != null) ambiguous = true;
        else parsed[index].assetId = image.assetId;
      }
      if (
        images.length &&
        parsed.some(
          (choice) => choice.content === choice.marker && !choice.assetId,
        )
      )
        ambiguous = true;
    }
    choices.push(...parsed);
  }
  return { choices, ambiguous };
}

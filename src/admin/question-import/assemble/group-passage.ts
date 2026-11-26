import type { LocatedText, Material, SegmentGroup } from '../types/ai-output';
import {
  allBlocks,
  blockAssets,
  blockText,
  IRBlock,
} from '../types/document-ir';

type BlockLookup = Map<string, IRBlock>;

/**
 * 원본 문서가 세트 문항마다 붙여 둔 안내 문장(머리말).
 * 줄 전체가 이 형태일 때만 지문에서 뺀다. 새 형태가 보이면 여기에 추가한다.
 * 예: "[21~24번 문항] 서로 연관된 세트 문항입니다."
 * 프런트 `src/utils/set-heading.ts`에 같은 패턴이 있다(옛 데이터 표시용).
 */
export const SET_HEADING_PATTERNS: readonly RegExp[] = [
  /^\s*\[\s*(\d{1,4})\s*번?\s*[~∼～〜\-–]\s*(\d{1,4})\s*번?\s*문항\s*\][^\n]*세트\s*문항[^\n]*$/u,
];

export function isSetHeading(line: string) {
  return SET_HEADING_PATTERNS.some((pattern) => pattern.test(line));
}

/** 지문에서 머리말 줄만 지운다. 다른 줄은 그대로 둔다. */
export function removeSetHeadings(text: string) {
  return text
    .split('\n')
    .filter((line) => !isSetHeading(line))
    .join('\n');
}

/** 머리말에서 원본 번호 범위를 꺼낸다. 예: "21~24번". 없으면 null. */
export function setRangeFromHeading(text: string | null | undefined) {
  for (const line of (text ?? '').split('\n'))
    for (const pattern of SET_HEADING_PATTERNS) {
      const match = line.match(pattern);
      if (match) return `${Number(match[1])}~${Number(match[2])}번`;
    }
  return null;
}

/** 세트 구성원 번호로 범위를 만든다. 숫자가 아니거나 두 개 미만이면 null. */
export function setRangeFromNumbers(numbers: string[]) {
  const values = numbers.map((number) => Number(number));
  if (values.length < 2 || values.some((value) => !Number.isInteger(value)))
    return null;
  return `${Math.min(...values)}~${Math.max(...values)}번`;
}

/** 공백·줄바꿈만 정리한 비교용 글. */
export function contentKey(text: string) {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

function blockKey(block: IRBlock) {
  if (block.kind === 'image') return `image:${block.assetId}`;
  const assets = [...allBlocks([block])].flatMap(blockAssets);
  return `text:${contentKey(blockText(block))}|${assets.join(',')}`;
}

/**
 * 같은 내용의 블록을 처음 나온 것 하나만 남긴다(원문 순서 유지).
 * 그림은 같은 asset이면 같은 것으로 본다(추출 단계에서 sha256이 같은 그림은 같은 asset).
 */
export function uniqueRefs(
  refs: string[],
  blocks: BlockLookup,
  seen = new Set<string>(),
) {
  const result: string[] = [];
  for (const ref of refs) {
    const block = blocks.get(ref);
    const key = block ? blockKey(block) : `ref:${ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(ref);
  }
  return result;
}

/** 세트 지문과 공통 자료에서 반복된 블록을 지운 사본. */
export function dedupeGroupSources(
  group: Pick<SegmentGroup, 'passage' | 'materials'>,
  blocks: BlockLookup,
): { passage: LocatedText; materials: Material[] } {
  const seen = new Set<string>();
  const passage = {
    ...group.passage,
    refs: uniqueRefs(group.passage.refs, blocks, seen),
  };
  const materials = group.materials.flatMap((material) => {
    if (!material.refs.length) return [material];
    const refs = uniqueRefs(material.refs, blocks, seen);
    return refs.length ? [{ ...material, refs }] : [];
  });
  return { passage, materials };
}

/** 중복을 지운 뒤 남는 지문·자료 블록 수. 같은 세트의 후보 중 고를 때 쓴다. */
export function uniqueGroupSize(
  group: Pick<SegmentGroup, 'passage' | 'materials'>,
  blocks: BlockLookup,
) {
  const { passage, materials } = dedupeGroupSources(group, blocks);
  return (
    passage.refs.length +
    materials.reduce((sum, material) => sum + material.refs.length, 0)
  );
}

/** 글 묶음 목록에서 같은 글을 하나만 남긴다(빈 글은 뺀다). */
export function uniqueTexts(texts: string[]) {
  const seen = new Set<string>();
  return texts.filter((text) => {
    const key = contentKey(text);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

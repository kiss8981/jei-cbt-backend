export function ngrams(text: string, size: number): Set<string> {
  const chars = Array.from(text);
  const grams = new Set<string>();
  for (let index = 0; index + size <= chars.length; index++)
    grams.add(chars.slice(index, index + size).join(''));
  if (!grams.size && text) grams.add(text);
  return grams;
}

export function minhash(text: string): number[] {
  const signature = Array<number>(64).fill(0xffffffff);
  for (const gram of ngrams(text, text.length < 30 ? 2 : 3)) {
    let hash = 2166136261;
    for (const character of gram) {
      hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
    }
    for (let i = 0; i < signature.length; i++) {
      let mixed = hash ^ Math.imul(i + 1, 0x9e3779b1);
      mixed = Math.imul(mixed ^ (mixed >>> 16), 0x85ebca6b);
      mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);
      signature[i] = Math.min(signature[i], (mixed ^ (mixed >>> 16)) >>> 0);
    }
  }
  return signature;
}

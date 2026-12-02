export function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .replace(/^\s*(?:\d{1,3}\s*[.)](?!\d)|[①-⑳➀-➉❶-❿➊-➓])/u, '')
    .replace(/\[[^\]\n]*문항\]/gu, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

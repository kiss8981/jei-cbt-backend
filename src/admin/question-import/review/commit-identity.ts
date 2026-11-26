import { digest } from 'src/admin/question/question-excel.codec';

export const importCommitHash = (
  items: { itemId: number; version: number }[],
) =>
  digest(
    [...items]
      .sort((a, b) => a.itemId - b.itemId)
      .map(({ itemId, version }) => [itemId, version]),
  );

export function permanentPhotoKey(
  jobId: number,
  kind: 'q' | 'a' | 'g',
  owner: number,
  position: number,
  sha256: string,
  mimeType: string,
) {
  const extension = mimeType === 'image/png' ? 'png' : 'jpg';
  return `question/imported/${jobId}/${kind}${owner}-${position}-${sha256}.${extension}`;
}

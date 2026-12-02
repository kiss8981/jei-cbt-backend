import { importCommitHash, permanentPhotoKey } from './commit-identity';

it('matches retries with the same references in a different display order', () => {
  const first = { itemId: 8, version: 3 };
  const second = { itemId: 2, version: 1 };
  expect(importCommitHash([first, second])).toBe(
    importCommitHash([second, first]),
  );
  expect(importCommitHash([first, second])).not.toBe(
    importCommitHash([first, { ...second, version: 2 }]),
  );
});
it('never reuses an image key for changed image bytes or a different slot', () => {
  const a = permanentPhotoKey(1, 'a', 3, 1, 'a'.repeat(64), 'image/png');
  expect(a).toBe(permanentPhotoKey(1, 'a', 3, 1, 'a'.repeat(64), 'image/png'));
  expect(a).not.toBe(
    permanentPhotoKey(1, 'a', 3, 1, 'b'.repeat(64), 'image/png'),
  );
  expect(a).not.toBe(
    permanentPhotoKey(1, 'a', 3, 2, 'a'.repeat(64), 'image/png'),
  );
});

import { importSourceLabel } from './admin.question-import-commit.service';

describe('importSourceLabel', () => {
  it('shows round and area', () => {
    expect(
      importSourceLabel('공개집.hwpx', {
        label: '(1) 문제해결 문항',
        round: '1회차',
        subject: '문제해결',
      }),
    ).toBe('공개집.hwpx / 1회차 문제해결');
  });

  it('does not repeat the round and falls back to the section label', () => {
    expect(
      importSourceLabel('a.pdf', {
        label: '1회차 수리활용',
        round: '1회차',
        subject: null,
      }),
    ).toBe('a.pdf / 1회차 수리활용');
    expect(
      importSourceLabel('a.pdf', { label: '문항', round: null, subject: null }),
    ).toBe('a.pdf / 문항');
  });
});

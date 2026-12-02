import { reconcileImport } from './reconciliation';

it('accounts for answer keys with or without question bodies and flags unsupported bodies', () => {
  expect(
    reconcileImport(
      '가',
      [
        { sourceNumber: '1', support: 'SUPPORTED' },
        { sourceNumber: '2', support: 'UNSUPPORTED' },
        { sourceNumber: '4', support: 'SUPPORTED' },
      ],
      ['1', '2', '3'],
    ),
  ).toMatchObject({
    expected: 3,
    found: 3,
    both: 1,
    bodyOnly: ['4'],
    answerOnly: ['3'],
    unsupported: 1,
  });
});

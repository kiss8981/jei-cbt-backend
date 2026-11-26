import { parseChoiceBlocks } from './choice.parser';
import { IRParagraph } from '../types/document-ir';

const para = (
  text: string,
  inlineImages?: IRParagraph['inlineImages'],
): IRParagraph => ({
  id: 'b12',
  kind: 'para',
  section: 0,
  styleKey: '1',
  text,
  inlineImages,
});

it('separates joined Korean and variant markers with their original text', () => {
  expect(
    parseChoiceBlocks([para('① ㉠➁ ㉡③ ㉢➃ ㉣')]).choices.map(
      (choice) => choice.content,
    ),
  ).toEqual(['㉠', '㉡', '㉢', '㉣']);
  expect(
    parseChoiceBlocks([para('(1) 사과 (2) 배')]).choices.map(
      (choice) => choice.content,
    ),
  ).toEqual(['사과', '배']);
});
it('uses document order when two inline assets have the same offset', () => {
  expect(
    parseChoiceBlocks([
      para('① ② ', [
        { assetId: 8, offset: 4 },
        { assetId: 9, offset: 4 },
      ]),
    ]),
  ).toEqual({
    choices: [
      { marker: '①', content: '①', index: 1, assetId: 8, ref: 'b12' },
      { marker: '②', content: '②', index: 2, assetId: 9, ref: 'b12' },
    ],
    ambiguous: false,
  });
});
it('keeps an inline picture before the next marker with the preceding option', () => {
  const result = parseChoiceBlocks([
    para('① ② ', [
      { assetId: 8, offset: 2 },
      { assetId: 9, offset: 4 },
    ]),
  ]);
  expect(result.choices.map((choice) => choice.assetId)).toEqual([8, 9]);
  expect(result.ambiguous).toBe(false);
});
it('flags images that cannot be assigned unambiguously', () => {
  expect(
    parseChoiceBlocks([para('① ② ', [{ assetId: 8, offset: 4 }])]).ambiguous,
  ).toBe(true);
});

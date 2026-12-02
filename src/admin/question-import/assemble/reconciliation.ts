export function reconcileImport<
  T extends { sourceNumber: string; support: string },
>(label: string, items: T[], answers: Iterable<string>) {
  const keys = new Set(answers);
  const byNumber = new Map(items.map((item) => [item.sourceNumber, item]));
  const bodyOnly: string[] = [];
  const answerOnly: string[] = [];
  let both = 0;
  let unsupported = 0;
  for (const [number, item] of byNumber) {
    if (item.support === 'UNSUPPORTED') unsupported++;
    else if (keys.has(number)) both++;
    else bodyOnly.push(number);
  }
  for (const key of keys) if (!byNumber.has(key)) answerOnly.push(key);
  const numbers = [...byNumber.keys()]
    .map(Number)
    .filter(Number.isSafeInteger)
    .sort((a, b) => a - b);
  const warnings = [
    ...(byNumber.size !== items.length ||
    numbers.some(
      (number, index) => index > 0 && number !== numbers[index - 1] + 1,
    )
      ? ['NUMBER_GAP']
      : []),
    ...(keys.size !== byNumber.size ? ['COUNT_MISMATCH'] : []),
  ];
  return {
    label,
    expected: keys.size,
    found: byNumber.size,
    both,
    bodyOnly,
    answerOnly,
    unsupported,
    warnings,
  };
}

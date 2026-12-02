import { IRTable, IRBlock, blockText } from '../types/document-ir';
import { SourceCell } from '../types/ai-output';
import { AnswerEvidence, AnswerStatus } from '../types/import-draft';
import { QuestionType } from 'src/common/constants/question-type.enum';
import { choiceMarkerIndex } from './choice.parser';

export function sourceNumber(value: string) {
  const clean = value
    .normalize('NFKC')
    .trim()
    .replace(/\s*(?:[.)]|번)\s*$/u, '');
  return /^\d+$/.test(clean) ? String(Number(clean)) : clean;
}

export function cellText(table: IRTable, address: SourceCell) {
  return (
    table.cells
      .find((cell) => cell.r === address.r && cell.c === address.c)
      ?.text.trim() || null
  );
}

export function readTableAnswer(
  table: IRTable,
  address: SourceCell,
  number: string,
) {
  const key = table.cells.find(
    (cell) =>
      cell.r <= address.r &&
      cell.r + cell.rowSpan > address.r &&
      cell.c + cell.colSpan === address.c,
  );
  return key && sourceNumber(key.text) === sourceNumber(number)
    ? cellText(table, address)
    : null;
}

export function answerAt(
  block: IRBlock,
  cell: SourceCell | null,
  number: string,
) {
  if (block.kind === 'table')
    return cell ? readTableAnswer(block, cell, number) : null;
  const text = blockText(block);
  for (const line of text.split('\n')) {
    const match = line.match(
      /^\s*(\d{1,4})\s*[.)번]\s*(?:정답\s*[:：]?\s*)?(\S.*)$/u,
    );
    if (match && sourceNumber(match[1]) === sourceNumber(number))
      return match[2].trim();
  }
  return null;
}

export function parseAnswerValue(raw: string, type: QuestionType) {
  const clean = raw.trim();
  const openEnded = /(?:,?\s*등)\s*\)?$/u.test(clean);
  const recognized = clean.match(
    /^(.*?)\s*\((?:유사|인정|대체)\s*정답\s*[:：]\s*(.*?)\)\s*$/u,
  );
  let text = (recognized?.[1] ?? clean).trim();
  const alternatives = recognized
    ? recognized[2]
        .replace(/[,\s]*등\s*$/u, '')
        .split(/[,;/]/u)
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
  let splitByComma = false;
  if (!recognized && type === QuestionType.SHORT_ANSWER) {
    const suffix = /^([\p{L}]+)\s*\(([\p{L}]+)\)$/u.exec(text);
    const word = suffix?.[2];
    const part = suffix?.[1];
    if (
      suffix &&
      word.length - part.length >= 1 &&
      word.length - part.length <= 2 &&
      word.toLowerCase().endsWith(part.toLowerCase())
    ) {
      text = word;
      alternatives.push(part);
    } else {
      const pieces = text
        .split(/(?<!\d),|,(?!\d{3}(?:\D|$))/u)
        .map((value) => value.trim());
      if (
        pieces.length > 1 &&
        pieces.every(
          (value) =>
            value &&
            !/^(?:[㉠-㉻ⓐ-ⓩⒶ-Ⓩ]|[\p{L}\d][\p{L}\d \t]*[:：])/u.test(value),
        )
      ) {
        [text] = pieces;
        alternatives.push(...pieces.slice(1));
        splitByComma = true;
      }
    }
  }
  if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text))
    alternatives.push(text.replace(/,/g, ''));
  let indexes: number[] = [];
  if (
    type === QuestionType.MULTIPLE_CHOICE ||
    type === QuestionType.MULTIPLE_CHOICE_INPUT
  ) {
    const values = text
      .replace(/([①-⑳➀-➉❶-❿➊-➓])(?=[①-⑳➀-➉❶-❿➊-➓])/gu, '$1,')
      .split(/[,;/·\s]+/u);
    const parsed = values.map(choiceMarkerIndex);
    if (parsed.every((value) => value !== null))
      indexes = [...new Set(parsed)].sort((a, b) => a - b);
  }
  const truth = /^(?:O|○|참|맞다|true|예)$/iu.test(text)
    ? true
    : /^(?:X|×|거짓|틀리다|false|아니오)$/iu.test(text)
      ? false
      : null;
  const normalized = indexes.length
    ? indexes.join(',')
    : type === QuestionType.TRUE_FALSE && truth != null
      ? String(truth)
      : text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
  return {
    text,
    alternatives: [...new Set(alternatives)],
    indexes,
    truth,
    openEnded,
    splitByComma,
    normalized,
  };
}

export function matchEvidence(
  values: AnswerEvidence[],
  expectedSources: string[],
): AnswerStatus {
  if (values.some((value) => value.source === 'MANUAL')) return 'MANUAL';
  if (!values.length) return 'NONE';
  if (new Set(values.map((value) => value.normalized)).size > 1)
    return 'CONFLICT';
  if (
    expectedSources.some(
      (source) => !values.some((value) => value.label === source),
    )
  )
    return 'PARTIAL_MISSING';
  return new Set(values.map((value) => value.label)).size > 1
    ? 'AGREED'
    : 'SINGLE';
}

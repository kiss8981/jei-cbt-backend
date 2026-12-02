import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { CustomHttpException } from 'src/common/filters/custom-http.exception';
import { ErrorCodes } from 'src/common/constants/error-code.enum';

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  value?: string;
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  trimValues: false,
  processEntities: false,
});
type PreserveNode = { ':@'?: Record<string, string> } & Record<string, unknown>;
const local = (key: string) => key.split(':').at(-1);

function decode(value: string) {
  return value.replace(
    /&(?:#x[\da-fA-F]+|#\d+|lt|gt|amp|apos|quot);/g,
    (entity) => {
      const named = {
        '&lt;': '<',
        '&gt;': '>',
        '&amp;': '&',
        '&apos;': "'",
        '&quot;': '"',
      };
      if (entity in named) return named[entity];
      const number = entity.startsWith('&#x')
        ? parseInt(entity.slice(3, -1), 16)
        : Number(entity.slice(2, -1));
      return number > 0 &&
        number <= 0x10ffff &&
        !(number >= 0xd800 && number <= 0xdfff)
        ? String.fromCodePoint(number)
        : entity;
    },
  );
}

function build(rows: PreserveNode[], depth = 0): XmlNode[] {
  if (depth > 120)
    throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
  return rows.flatMap((row) =>
    Object.entries(row).flatMap<XmlNode>(([key, value]) => {
      if (key === ':@') return [];
      if (key === '#text')
        return [
          {
            name: '#text',
            value: decode(String(value ?? '')),
            attrs: {},
            children: [],
          },
        ];
      if (!Array.isArray(value)) return [];
      return [
        {
          name: local(key),
          attrs: Object.fromEntries(
            Object.entries(row[':@'] ?? {}).map(([name, attr]) => [
              local(name),
              decode(attr),
            ]),
          ),
          children: build(value, depth + 1),
        },
      ];
    }),
  );
}

export function parseXml(bytes: Uint8Array): XmlNode {
  const xml = Buffer.from(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).toString('utf8');
  if (
    /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
  const root = build(parser.parse(xml) as PreserveNode[]).find(
    (node) => node.name !== '#text',
  );
  if (!root) throw new CustomHttpException(ErrorCodes.IMPORT_FILE_INVALID);
  return root;
}

export const child = (node: XmlNode | undefined, name: string) =>
  node?.children.find((candidate) => candidate.name === name);
export function* descendants(node: XmlNode, name?: string): Generator<XmlNode> {
  for (const item of node.children) {
    if (!name || item.name === name) yield item;
    yield* descendants(item, name);
  }
}
export function xmlText(node: XmlNode): string {
  if (node.name === 'lineBreak') return '\n';
  if (node.name === 'tab') return ' ';
  return node.value ?? node.children.map(xmlText).join('');
}

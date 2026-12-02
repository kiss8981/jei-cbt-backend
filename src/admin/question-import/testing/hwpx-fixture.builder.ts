import { strToU8, zipSync } from 'fflate';

const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK2sAAAAASUVORK5CYII=',
  'base64',
);
const para = (inside: string) =>
  `<hp:p paraPrIDRef="7" styleIDRef="1"><hp:run>${inside}</hp:run></hp:p>`;
const pic = (id: string) =>
  `<hp:pic><hp:orgSz width="10" height="12"/><hp:pos treatAsChar="1"/><hc:img binaryItemIDRef="${id}"/></hp:pic>`;
const cell = (row: number, col: number, span: number, inside: string) =>
  `<hp:tc><hp:subList>${inside}</hp:subList><hp:cellAddr rowAddr="${row}" colAddr="${col}"/><hp:cellSpan rowSpan="1" colSpan="${span}"/></hp:tc>`;
const table = (rows: number, cols: number, contents: string) =>
  `<hp:tbl rowCnt="${rows}" colCnt="${cols}"><hp:tr>${contents}</hp:tr></hp:tbl>`;

export function hwpxFixture(
  options: { encrypted?: boolean; extraBytes?: number } = {},
) {
  const nested = table(
    1,
    2,
    cell(0, 0, 1, para('<hp:t>하위</hp:t>')) +
      cell(0, 1, 1, para('<hp:t>자료</hp:t>')),
  );
  const section = `<hs:sec xmlns:hs="urn:section" xmlns:hp="urn:paragraph" xmlns:hc="urn:core">${[
    para('<hp:t>1. 가나다 &amp; A<hp:lineBreak/>끝</hp:t>'),
    para('<hp:t>① ② </hp:t>' + pic('one') + pic('two')),
    para(table(1, 1, cell(0, 0, 1, para('<hp:t>대화</hp:t>')))),
    para(table(1, 2, cell(0, 0, 2, para('<hp:t>표 내용</hp:t>' + nested)))),
    para(
      '<hp:rect><hp:drawText><hp:subList>' +
        para('<hp:t>[2~3번] 글상자</hp:t>') +
        '</hp:subList></hp:drawText></hp:rect>',
    ),
  ].join('')}</hs:sec>`;
  const manifest = `<opf:package xmlns:opf="urn:opf"><opf:manifest><opf:item id="section0" href="Contents/section0.xml"/><opf:item id="one" href="BinData/one.png"/><opf:item id="two" href="BinData/two.png"/></opf:manifest><opf:spine><opf:itemref idref="section0"/></opf:spine></opf:package>`;
  return Buffer.from(
    zipSync({
      mimetype: strToU8('application/hwp+zip'),
      'Contents/content.hpf': strToU8(manifest),
      'Contents/section0.xml': strToU8(section),
      'BinData/one.png': image,
      'BinData/two.png': image,
      ...(options.encrypted
        ? {
            'META-INF/manifest.xml': strToU8(
              '<m:manifest xmlns:m="urn:m"><m:file-entry><m:encryption-data/></m:file-entry></m:manifest>',
            ),
          }
        : {}),
      ...(options.extraBytes
        ? { extra: new Uint8Array(options.extraBytes) }
        : {}),
    }),
  );
}

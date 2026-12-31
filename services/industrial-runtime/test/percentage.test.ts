/// <reference lib="dom" />
// @vitest-environment jsdom
import { it, expect } from 'vitest';
import { zipSync } from 'fflate';
import { readSheet, imports, ambiguousRates, type XmlNode } from '../src/sheets.js';
const strToU8 = (s: string) => new Uint8Array(new TextEncoder().encode(s));
function wrap(n: Document | Element): XmlNode {
  return {
    value: n.textContent ?? '',
    attr: (k) => ('getAttribute' in n ? n.getAttribute(k) : null),
    all: (k) => Array.from(n.getElementsByTagNameNS('*', k), wrap),
  };
}
it('A5 Excel 标准、自定义百分比与文本的税率采用百分数，不猜测普通小数', () => {
  const bytes = zipSync({
    'xl/worksheets/sheet1.xml': strToU8(
      '<sheet><row><c>供应商</c><c>型号</c><c>数量</c><c>单价</c><c>税率</c></row>' +
        [
          '<c s="1"><v>0.13</v></c>',
          '<c s="2"><v>0.13</v></c>',
          '<c t="inlineStr">13%</c>',
          '<c>0.13</c>',
          '<c s="1"><v>0.0013</v></c>',
        ]
          .map((c) => '<row><c>供货商</c><c>M</c><c>10</c><c>11.30</c>' + c + '</row>')
          .join('') +
        '</sheet>',
    ),
    'xl/styles.xml': strToU8(
      '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.000%"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="9"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    ),
  });
  const rows = readSheet(bytes, (xml) =>
    wrap(new DOMParser().parseFromString(xml, 'application/xml')),
  );
  expect(ambiguousRates(rows)).toEqual(['税率 0.13%']);
  expect(
    ambiguousRates([
      ['税率', '损耗率'],
      ['0.13%', '0.05'],
      ['13%', '0'],
    ]),
  ).toEqual(['损耗率 0.05%']);
  const d = imports(rows, 'purchase');
  expect('lines' in d && d.lines?.map((l) => l.taxPct)).toEqual(['13', '13', '13', '0.13', '0.13']);
});

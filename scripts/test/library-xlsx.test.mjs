import { expect, it } from 'vitest';
import { createWorkbookReader } from '../../apps/desktop/src/main/library-xlsx.mjs';

function fixture(limit = 2_000_000) {
  const result = { partial: false, blocks: [] };
  const target = {
    result,
    get full() {
      return result.blocks.length === 1;
    },
    add(text, location) {
      result.blocks.push({ text, location });
    },
  };
  return { reader: createWorkbookReader(target, limit), result };
}

it('跨片段处理富文本、空共享串、公式、稀疏列和工作表行号', () => {
  const { reader, result } = fixture();
  const strings = reader.strings();
  strings
    .write('<sst><si/><si><r><t>采&amp;')
    .write('购</t></r><r><t>单</t></r></si></sst>')
    .close();
  const sheet = reader.sheet('清单');
  const body =
    '<x:worksheet xmlns:x="urn:test"><x:sheetData><x:row r="19"><x:c t="s"><x:v>1</x:v></x:c><x:c r="C19"><x:f>1+1</x:f><x:v>2</x:v></x:c></x:row><x:row><x:c t="inlineStr"><x:is><x:t>末行</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>';
  for (const char of body) sheet.write(char);
  sheet.close();
  expect(result).toEqual({
    partial: false,
    blocks: [{ text: '采&购单 |  | =1+1\n末行', location: '工作表 清单 · 行 19–20' }],
  });
});

it('读满一组立即释放行，命中上限后标记为部分结果', () => {
  const { reader, result } = fixture();
  const sheet = reader.sheet('数量');
  sheet.write('<worksheet>' + '<row><c><v>10</v></c></row>'.repeat(20));
  expect(result.blocks).toHaveLength(1);
  sheet.write('<row><c><v>20</v></c></row></worksheet>').close();
  expect(result.partial).toBe(true);
  expect(result.blocks[0].location).toBe('工作表 数量 · 行 1–20');
});

it('超大行触发截断时，定位只包含已经读完的行', () => {
  const { reader, result } = fixture(4);
  reader
    .sheet('清单')
    .write('<worksheet><row><c><v>1</v></c></row><row><c><v>123456789</v></c></row></worksheet>')
    .close();
  expect(result.partial).toBe(true);
  expect(result.blocks).toEqual([{ text: '1', location: '工作表 清单 · 行 1–1' }]);
});

it.each([
  '<other><row/></other>',
  '<!DOCTYPE worksheet><worksheet/>',
  '<worksheet><row><c t="s"><v>0</v></c></row></worksheet>',
  '<worksheet><row><c r="XFE1"><v>2</v></c></row></worksheet>',
  '<worksheet><row></worksheet>',
])('拒绝损坏或越界的工作表 %s', (xml) => {
  const { reader } = fixture();
  expect(() => reader.sheet('test').write(xml).close()).toThrow();
});

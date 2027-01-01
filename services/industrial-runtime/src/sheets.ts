import { Decimal } from 'decimal.js';
import { inflateSync, strFromU8, strToU8, zipSync } from 'fflate';
import type { CustomerQuote, Draft } from './index.js';

export function csv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    field = '',
    quoted = false;
  const input = text.replace(/^\uFEFF/, '');
  for (let pos = 0; pos < input.length; pos++) {
    const c = input[pos];
    if (c === '"') {
      if (quoted && input[pos + 1] === '"') {
        field += '"';
        pos++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\t' || c === '\r' || c === '\n')) {
      row.push(field.trim());
      field = '';
      if (c === '\n' || c === '\r') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += c;
    if (row.length > 64 || rows.length > 1001) throw new Error('请拆分表格');
  }
  if (quoted) throw new Error('CSV 引号未闭合');
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
const xml = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export function workbook(rows: string[][]) {
  const prefix = 'http://schemas.openxmlformats.org/',
    sheet = prefix + 'spreadsheetml/2006/main',
    rels = prefix + 'officeDocument/2006/relationships';
  const relationship = (kind: string, target: string) =>
    strToU8(
      `<Relationships xmlns="${prefix}package/2006/relationships"><Relationship Id="rId1" Type="${rels}/${kind}" Target="${target}"/></Relationships>`,
    );
  return zipSync({
    '[Content_Types].xml': strToU8(
      `<Types xmlns="${prefix}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    ),
    '_rels/.rels': relationship('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml': strToU8(
      `<workbook xmlns="${sheet}" xmlns:r="${rels}"><sheets><sheet name="明细" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': relationship('worksheet', 'worksheets/sheet1.xml'),
    // 显式字符串单元格，客户名称等任何输入都不作为电子表格公式执行。
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet xmlns="${sheet}"><sheetData>${rows.map((r) => '<row>' + r.map((v) => '<c t="inlineStr"><is><t>' + xml(v) + '</t></is></c>').join('') + '</row>').join('')}</sheetData></worksheet>`,
    ),
  });
}
export function customerRows(q: CustomerQuote) {
  return [
    ['产品报价单', q.number],
    ['客户', q.customer],
    ['型号', '商品', '单位', '数量', '含税单价', '税率 (%)', '合计'],
    ...(q.lines ?? [q]).map((r) => [r.item, r.name, r.unit, r.qty, r.price, r.taxPct, r.total]),
    ...(q.lines ? [['合计', '', '', '', '', '', q.total]] : []),
  ];
}
export function readSheet(bytes: Uint8Array, parse: (xml: string) => XmlNode) {
  if (bytes.length > 4194304) throw new Error('表格不得超过 4 MB');
  if (bytes[0] !== 80 || bytes[1] !== 75) return csv(strFromU8(bytes));
  // 仅读取首张表、共享字符串及样式，限制解压缓冲区，拒绝加密、ZIP64 和外部引用。
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u16(end + 10) > 500)
    throw new Error('请使用标准 XLSX 文件');
  const entries = new Set<string>();
  const percentages = new Set<number>();
  let strings: string[] = [],
    sheet: XmlNode | undefined;
  for (let k = 0, i = u32(end + 16); k < u16(end + 10); k++) {
    if (u32(i) !== 0x02014b50) throw new Error('表格结构无效');
    const name = strFromU8(bytes.subarray(i + 46, i + 46 + u16(i + 28)));
    const method = u16(i + 10),
      size = u32(i + 24),
      compressed = u32(i + 20),
      local = u32(i + 42),
      flags = u16(i + 8);
    i += 46 + u16(i + 28) + u16(i + 30) + u16(i + 32);
    if (
      name !== 'xl/styles.xml' &&
      name !== 'xl/sharedStrings.xml' &&
      name !== 'xl/worksheets/sheet1.xml'
    )
      continue;
    if (entries.has(name)) throw new Error('工作表条目重复');
    entries.add(name);
    if (size > 8388608 || flags & 1 || ![0, 8].includes(method) || u32(local) !== 0x04034b50)
      throw new Error('表格过大或已加密');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + compressed);
    const raw = method === 0 ? data : inflateSync(data, { out: new Uint8Array(size + 1) });
    if (raw.length !== size) throw new Error('表格条目长度不符');
    const source = strFromU8(raw);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('不支持外部引用');
    const doc = parse(source);
    if (name === 'xl/styles.xml') {
      const ids = new Set(['9', '10']);
      for (const f of doc.all('numFmt')) {
        const code = (f.attr('formatCode') ?? '').replace(/"[^"]*"|\\./g, '');
        if (code.includes('%')) ids.add(f.attr('numFmtId') ?? '');
      }
      doc
        .all('cellXfs')[0]
        ?.all('xf')
        .forEach((xf, i) => {
          if (ids.has(xf.attr('numFmtId') ?? '-')) percentages.add(i);
        });
    } else if (name.endsWith('Strings.xml')) strings = doc.all('si').map((x) => x.value);
    else sheet = doc;
  }
  if (!sheet) throw new Error('未找到首张工作表');
  const rows = sheet.all('row');
  if (rows.length > 1001) throw new Error('每次导入不超过 1000 行');
  return rows
    .map((r) => {
      const values: string[] = [];
      for (const cell of r.all('c')) {
        if (cell.all('f').length) throw new Error('请先将公式粘贴为数值');
        const col = cell.attr('r')?.match(/^[A-Z]+/)?.[0];
        const index = col
          ? [...col].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
          : values.length;
        if (index >= 64) throw new Error('表格列数过多');
        const value = cell.value.trim();
        const type = cell.attr('t');
        if (value && (!type || type === 'n') && percentages.has(Number(cell.attr('s') ?? 0))) {
          if (!/^-?\d+(?:\.\d+)?(?:e[+-]?\d{1,3})?$/i.test(value))
            throw new Error('请确认百分比格式');
          values[index] = new Decimal(value).mul(100).toFixed() + '%';
        } else values[index] = type === 's' ? (strings[Number(value)] ?? '') : value;
      }
      return values;
    })
    .filter((r) => r.some(Boolean));
}
export interface XmlNode {
  readonly value: string;
  attr: (name: string) => string | null;
  all: (tag: string) => XmlNode[];
}
export const templates = {
  items: [
    '编码',
    '名称',
    '类型',
    '单位',
    '大类',
    '标准成本',
    '期初数量',
    '包装',
    '安全库存',
    '数量精度',
    '框型',
    '颜色',
    '尺寸',
  ],
  boms: ['成品编码', '基数', '物料编码', '用量', '损耗率', '自有加工单价', '委外单价'],
  balances: ['往来单位', '方向', '金额分', '往来类型', '来源单号'],
  quote: ['客户', '型号', '数量', '目标单价', '税率', '核心材料参考价', '损耗率'],
  purchase: ['供应商', '物料编码', '数量', '含税单价', '税率'],
};
export type Sheet = keyof typeof templates;
// 无百分比格式的小数可能来自 CSV 导出的 Excel 底层值，交由导入人选择是否按字面值继续。
export function ambiguousRates([header, ...rows]: string[][]) {
  const labels = new Set<string>();
  header?.forEach((field, index) => {
    if (!['税率', '损耗率'].includes(field.trim())) return;
    for (const row of rows) {
      const value = row[index]?.trim();
      if (value && Number(value) > 0 && Number(value) < 1)
        labels.add(field.trim() + ' ' + value + '%');
    }
  });
  return Array.from(labels);
}
export function imports(
  rows: string[][],
  kind: Sheet,
  fields = templates.items.slice(10),
  unit = '',
) {
  const [header, ...values] = rows;
  if (!header || !values.length || values.length > 1000) throw new Error('每次导入 1 至 1000 行');
  const field = (r: string[], ...names: string[]) =>
    r[header.findIndex((k) => names.includes(k?.trim()))]?.trim() ?? '';
  const data = values.map(
    (r) =>
      (name: string, ...others: string[]) =>
        field(r, name, ...others),
  );
  if (kind === 'items')
    return {
      items: data.map((f) => ({
        itemId: f('编码'),
        name: f('名称'),
        type: ['成品', '商品'].includes(f('类型'))
          ? 'sku'
          : f('类型') === '物料'
            ? 'material'
            : f('类型'),
        unit: f('单位') || unit,
        category: f('大类') || '*',
        cost: f('标准成本') || undefined,
        opening: f('期初数量') || '0',
        pack: f('包装') || '1',
        safety: f('安全库存') || '0',
        precision: Number(f('数量精度')),
        attrs: Object.fromEntries(fields.filter((k) => f(k)).map((k) => [k, f(k)])),
      })),
    };
  if (kind === 'balances')
    return {
      balances: data.map((f) => ({
        kind: f('方向') === '应收' ? 'ar' : f('方向') === '应付' ? 'ap' : f('方向'),
        partner: f('往来单位'),
        fen: f('金额分'),
        ...(f('往来类型')
          ? {
              party:
                new Map([
                  ['客户', 'customer'],
                  ['供应商', 'supplier'],
                  ['加工商', 'subcontractor'],
                ]).get(f('往来类型')) ?? f('往来类型'),
            }
          : {}),
        ...(f('来源单号') ? { sourceNo: f('来源单号') } : {}),
      })),
    };
  if (kind === 'boms') {
    const ids = new Set(data.map((f) => f('成品编码')));
    return {
      boms: [...ids].map((itemId) => {
        const group = data.filter((f) => f('成品编码') === itemId),
          first = group[0]!;
        for (const k of ['基数', '自有加工单价', '委外单价'])
          if (group.some((f) => f(k) !== first(k)))
            throw new Error('同一成品的基数和加工单价须一致');
        return {
          itemId,
          baseQty: first('基数'),
          inhouse: first('自有加工单价'),
          outside: first('委外单价'),
          lines: group.map((f) => ({
            itemId: f('物料编码'),
            qtyPerBase: f('用量'),
            lossPct: f('损耗率').replace(/%$/, '') || undefined,
          })),
        };
      }),
    };
  }
  if (data.length > 100) throw new Error('每张单据最多 100 行');
  const drafts = data.map((f) => {
    const draft: Draft = {
      kind,
      itemId: f('物料编码', '型号', '款号', '商品编码', '编码', 'SKU'),
      partner: f('客户', '客户名称', '供应商', '供应商名称'),
      price: f('目标单价', '含税单价', '单价', '售价', '报价'),
      qty: f('数量', '询价数量', '采购数量'),
      ...(kind === 'quote' && f('核心材料参考价') ? { materialRef: f('核心材料参考价') } : {}),
      ...(kind === 'quote' && f('损耗率') ? { loss: f('损耗率').replace(/%$/, '') } : {}),
      taxPct: f('税率', '税率(%)').replace(/%$/, '') || null,
    };
    if (!draft.itemId || !draft.partner || !draft.price || !draft.qty)
      throw new Error('请按模板提供客户或供应商、编码、数量及单价');
    return draft;
  });
  const first = drafts[0]!;
  if (drafts.some((d) => d.partner !== first.partner))
    throw new Error('一张单据只能有一个客户或供应商');
  return { draft: first, ...(drafts.length > 1 ? { lines: drafts } : {}) };
}

export function csvReport(rows: string[][]) {
  const cell = (s: string) =>
    '"' +
    (/^\s*[=+@-]/.test(s) && !/^[-+]\d+(\.\d+)?$/.test(s) ? "'" : '') +
    s.replaceAll('"', '""') +
    '"';
  return '\uFEFF' + rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

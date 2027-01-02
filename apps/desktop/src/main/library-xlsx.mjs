// XLSX 工作表和共享字符串随解压流解析，避免在受限进程中同时保留 XML、DOM 和所有行。
// 不解析 DTD 或外部实体，不计算公式。错误经上层归类，绝不输出文档正文。
import { SaxesParser } from 'saxes';

function parser(root, open) {
  const xml = new SaxesParser({ xmlns: true, position: false });
  xml.on('doctype', () => {
    throw Error('DAMAGED_OFFICE');
  });
  let started = false;
  xml.on('opentag', (tag) => {
    if (!started) {
      if (tag.local !== root) throw Error('DAMAGED_OFFICE');
      started = true;
    } else open(tag);
  });
  return xml;
}

export function createWorkbookReader(target, limit) {
  const shared = [];
  let cells = 0,
    stopped = false;
  function strings() {
    let item,
      text = false;
    const xml = parser('sst', ({ local }) => {
      if (local === 'si') item = '';
      if (local === 't') text = true;
    });
    const append = (part) => {
      if (text && item !== undefined) item += part;
    };
    xml.on('text', append);
    xml.on('cdata', append);
    xml.on('closetag', ({ local }) => {
      if (local === 't') text = false;
      if (local === 'si') {
        if (shared.length >= 2_000_000) throw Error('ARCHIVE_LIMIT');
        shared.push(item);
        item = undefined;
      }
    });
    return xml;
  }

  function sheet(name) {
    const location = '工作表 ' + name + ' · 行 ';
    let group = [],
      groupSize = 0,
      first,
      current,
      last = 0;
    let row,
      cell,
      field,
      rowSize = 0;
    function flush() {
      if (group.length) target.add(group.join('\n'), location + first + '–' + last);
      group = [];
      groupSize = 0;
    }
    function stop() {
      flush();
      stopped = true;
      target.result.partial = true;
      row = cell = field = undefined;
    }
    const xml = parser('worksheet', ({ local, attributes }) => {
      if (stopped) return;
      if (local === 'row') {
        if (target.full) return stop();
        if (row) throw Error('DAMAGED_OFFICE');
        current = Number(attributes.r?.value) || last + 1;
        if (!group.length) first = current;
        row = [];
        rowSize = 0;
      } else if (local === 'c' && row) {
        if (cell) throw Error('DAMAGED_OFFICE');
        if (++cells > 2_000_000) return stop();
        const ref = attributes.r?.value.match(/^[A-Z]{1,3}/u)?.[0];
        const col = ref
          ? [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
          : row.length;
        if (col >= 16384) throw Error('ARCHIVE_LIMIT');
        cell = { col, kind: attributes.t?.value, f: '', v: '', t: '' };
      } else if (cell && (local === 'f' || local === 'v' || local === 't')) {
        field = local;
      }
    });
    const append = (text) => {
      if (cell && field) cell[field] += text;
    };
    xml.on('text', append);
    xml.on('cdata', append);
    xml.on('closetag', ({ local }) => {
      if (local === field) field = undefined;
      if (local === 'c' && cell) {
        const { f, v, t, kind, col } = cell;
        const value = f ? '=' + f : kind === 's' ? shared[Number(v)] : kind === 'inlineStr' ? t : v;
        if (value === undefined || (kind === 's' && !f && !/^\d+$/u.test(v)))
          throw Error('DAMAGED_OFFICE');
        rowSize += value.length;
        if (rowSize > 2 * limit) return stop();
        row[col] = value;
        cell = undefined;
      } else if (local === 'row' && row) {
        last = current;
        const line = row.join(' | ');
        groupSize += line.length;
        group.push(line);
        row = undefined;
        if (group.length >= 20 || groupSize >= 2 * limit) flush();
      }
    });
    xml.on('end', flush);
    return xml;
  }
  return { strings, sheet };
}

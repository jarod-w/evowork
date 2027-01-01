// Runs only in the restricted reader window. No paths, external relationships,
// embedded programs or application IPC are available to document code.
const limit = 2_000_000;
function collector() {
  const result = { blocks: [], partial: false, ocrCandidates: 0 };
  let used = 0;
  return {
    result,
    get full() {
      return used >= limit || result.blocks.length >= 100000;
    },
    add(text, location, page, source = 'text') {
      if (!text.trim()) return;
      if (this.full) {
        result.partial = true;
        return;
      }
      const chars = Array.from(text.slice(0, 2 * (limit - used) + 1));
      if (chars.length > limit - used) {
        result.partial = true;
        chars.length = limit - used;
      }
      result.blocks.push({ text: chars.join(''), location, source, ...(page ? { page } : {}) });
      used += chars.length;
    },
  };
}

async function pdf(bytes, target) {
  const api = await import('./pdf.min.mjs');
  api.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const task = api.getDocument({
    data: bytes,
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    isEvalSupported: false,
    stopAtErrors: true,
  });
  try {
    const doc = await task.promise;
    if ((await doc.getPermissions()) !== null) throw Error('ENCRYPTED');
    if (doc.numPages > 100) target.result.partial = true;
    for (let i = 1; i <= Math.min(doc.numPages, 100); i++) {
      if (target.full) {
        target.result.partial = true;
        break;
      }
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map((item) => item.str + (item.hasEOL ? '\n' : '')).join('');
      if (text.replace(/\s/gu, '').length < 32 || text.includes('\ufffd')) {
        target.result.partial = true;
        target.result.ocrCandidates++;
      }
      target.add(text, '第 ' + i + ' 页', i, 'textLayer');
      page.cleanup();
    }
  } catch (error) {
    if (error.name === 'PasswordException') throw Error('ENCRYPTED');
    throw error;
  } finally {
    await task.destroy();
  }
}

const elements = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
const textOf = (node) =>
  elements(node, 't')
    .map((t) => t.textContent)
    .join('');
function xml(text) {
  if (/<!DOCTYPE|<!ENTITY/iu.test(text)) throw Error('DAMAGED_OFFICE');
  const doc = new globalThis.DOMParser().parseFromString(text, 'application/xml');
  if (elements(doc, 'parsererror').length) throw Error('DAMAGED_OFFICE');
  return doc;
}

// Bound DOM growth for large worksheets. Each batch uses the namespace
// declarations on the actual root element and contains only complete rows.
function* batches(text, name) {
  const root = text.match(/<(worksheet|sst)\b[^>]*>/u);
  if (!root || text.length < 128 * 1024) {
    yield* elements(xml(text), name);
    return;
  }
  const close = '</' + root[1] + '>';
  if (!text.trimEnd().endsWith(close)) throw Error('DAMAGED_OFFICE');
  const start = name === 'row' ? /<row(?=[\s/>])/gu : /<si(?=[\s/>])/gu;
  const end = '</' + name + '>';
  let from = -1,
    last = 0;
  for (const next of text.matchAll(start)) {
    if (next.index < last) throw Error('DAMAGED_OFFICE');
    const tagEnd = text.indexOf('>', next.index);
    if (tagEnd < 0) throw Error('DAMAGED_OFFICE');
    if (text[tagEnd - 1] === '/') last = tagEnd + 1;
    else {
      const at = text.indexOf(end, tagEnd);
      if (at < 0) throw Error('DAMAGED_OFFICE');
      last = at + end.length;
    }
    if (from < 0) from = next.index;
    if (last - from >= 128 * 1024) {
      yield* elements(xml(root[0] + text.slice(from, last) + close), name);
      from = -1;
    }
  }
  if (from >= 0) yield* elements(xml(root[0] + text.slice(from, last) + close), name);
}
async function workbook(read, files, target) {
  const book = xml(await read('xl/workbook.xml'));
  const rels = elements(xml(await read('xl/_rels/workbook.xml.rels')), 'Relationship');
  const paths = new Map(
    rels
      .filter((r) => r.getAttribute('TargetMode') !== 'External')
      .map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]),
  );
  const shared = [];
  if (files.has('xl/sharedStrings.xml')) {
    for (const item of batches(await read('xl/sharedStrings.xml'), 'si')) shared.push(textOf(item));
  }
  let cells = 0;
  for (const info of elements(book, 'sheet')) {
    const path = paths.get(info.getAttribute('r:id'));
    if (!path) throw Error('DAMAGED_OFFICE');
    const name = path.startsWith('/') ? path.slice(1) : 'xl/' + path;
    if (!name.startsWith('xl/worksheets/')) {
      target.result.partial = true;
      continue;
    }
    const location = '工作表 ' + info.getAttribute('name') + ' · 行 ';
    let group = [],
      first,
      last = 0;
    function flush() {
      if (group.length) target.add(group.join('\n'), location + first + '–' + last);
      group = [];
    }
    for (const row of batches(await read(name), 'row')) {
      if (target.full) {
        target.result.partial = true;
        return;
      }
      last = Number(row.getAttribute('r')) || last + 1;
      if (!group.length) first = last;
      const values = [];
      let rowSize = 0;
      for (const cell of elements(row, 'c')) {
        if (++cells > 2_000_000) {
          target.result.partial = true;
          flush();
          return;
        }
        const ref = cell.getAttribute('r')?.match(/^[A-Z]{1,3}/u)?.[0];
        const col = ref
          ? [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1
          : values.length;
        if (col >= 16384) throw Error('ARCHIVE_LIMIT');
        const formula = elements(cell, 'f')[0]?.textContent;
        const raw = elements(cell, 'v')[0]?.textContent ?? '';
        const kind = cell.getAttribute('t');
        const value = formula
          ? '=' + formula
          : kind === 's'
            ? shared[Number(raw)]
            : kind === 'inlineStr'
              ? textOf(cell)
              : raw;
        if (value === undefined || (kind === 's' && !formula && !/^\d+$/u.test(raw)))
          throw Error('DAMAGED_OFFICE');
        rowSize += value.length;
        if (rowSize > 2 * limit) {
          target.result.partial = true;
          flush();
          return;
        }
        values[col] = value;
      }
      group.push(values.join(' | '));
      if (group.length >= 20) flush();
    }
    flush();
  }
}

async function office(bytes, type, target) {
  await import('./zip-native.min.js');
  const { ZipReader, Uint8ArrayReader } = globalThis.zip;
  const archive = new ZipReader(new Uint8ArrayReader(bytes), {
    useWebWorkers: false,
    useCompressionStream: true,
  });
  const files = new Map();
  let expanded = 0,
    entries = 0;
  try {
    for await (const file of archive.getEntriesGenerator()) {
      const name = file.filename;
      if (/(^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$)|\0)/iu.test(name) || files.has(name))
        throw Error('DAMAGED_OFFICE');
      if (file.encrypted) throw Error('ENCRYPTED');
      expanded += file.uncompressedSize;
      if (
        ++entries > 10000 ||
        expanded > 512 * 1024 * 1024 ||
        file.uncompressedSize > 64 * 1024 * 1024
      )
        throw Error('ARCHIVE_LIMIT');
      if (!file.directory) files.set(name, file);
    }
    let total = 0;
    async function read(name) {
      const entry = files.get(name);
      if (!entry) throw Error('DAMAGED_OFFICE');
      let length = 0;
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const parts = [];
      await entry.getData(
        new WritableStream({
          write(chunk) {
            length += chunk.byteLength;
            total += chunk.byteLength;
            if (length > entry.uncompressedSize || total > 512 * 1024 * 1024)
              throw Error('ARCHIVE_LIMIT');
            parts.push(decoder.decode(chunk, { stream: true }));
          },
        }),
        { checkSignature: true, useWebWorkers: false },
      );
      if (length !== entry.uncompressedSize) throw Error('DAMAGED_OFFICE');
      parts.push(decoder.decode());
      const text = parts.join('');
      if (/<!DOCTYPE|<!ENTITY/iu.test(text)) throw Error('DAMAGED_OFFICE');
      return text;
    }
    if (type === 'xlsx') await workbook(read, files, target);
    if (type === 'docx') {
      const doc = xml(await read('word/document.xml'));
      let paragraph = 0,
        table = 0;
      const body = elements(doc, 'body')[0];
      for (const child of body.children) {
        if (target.full) {
          target.result.partial = true;
          break;
        }
        if (child.localName === 'p') target.add(textOf(child), '段落 ' + ++paragraph);
        else if (child.localName === 'tbl')
          target.add(
            elements(child, 'tr')
              .map((row) => elements(row, 'tc').map(textOf).join(' | '))
              .join('\n'),
            '表格 ' + ++table,
          );
        else if (child.localName !== 'sectPr') target.result.partial = true;
      }
    }
    if (type === 'pptx') {
      const deck = xml(await read('ppt/presentation.xml'));
      const rels = elements(xml(await read('ppt/_rels/presentation.xml.rels')), 'Relationship');
      const paths = new Map(rels.map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
      let number = 0;
      for (const item of elements(deck, 'sldId')) {
        if (target.full) {
          target.result.partial = true;
          break;
        }
        const file = paths.get(item.getAttribute('r:id'))?.replace(/^\/ppt\//u, '');
        if (!file || !/^slides\/slide\d+\.xml$/u.test(file)) throw Error('DAMAGED_OFFICE');
        const parts = elements(xml(await read('ppt/' + file)), 'p').map(textOf);
        const links = 'ppt/slides/_rels/' + file.slice(7) + '.rels';
        if (files.has(links)) {
          for (const rel of elements(xml(await read(links)), 'Relationship')) {
            const note = rel
              .getAttribute('Target')
              ?.match(/^(?:\.\.\/|\/ppt\/)(notesSlides\/notesSlide\d+\.xml)$/u);
            if (note) parts.push(...elements(xml(await read('ppt/' + note[1])), 'p').map(textOf));
          }
        }
        target.add(parts.join('\n'), '幻灯片 ' + ++number, number);
      }
    }
  } finally {
    await archive.close();
  }
}

globalThis.readLibraryDocument = async (type) => {
  try {
    const response = await fetch('/input');
    if (!response.ok) throw Error('PARSER_DEPENDENCY');
    const bytes = new Uint8Array(await response.arrayBuffer());
    const target = collector();
    if (type === 'pdf') await pdf(bytes, target);
    else await office(bytes, type, target);
    const json = JSON.stringify(target.result);
    if (new TextEncoder().encode(json).length > 32 * 1024 * 1024)
      throw Error('LIBRARY_OUTPUT_LIMIT');
    return json;
  } catch (error) {
    const code = error.message;
    return JSON.stringify({
      error: ['ENCRYPTED', 'ARCHIVE_LIMIT', 'LIBRARY_OUTPUT_LIMIT', 'PARSER_DEPENDENCY'].includes(
        code,
      )
        ? code
        : type === 'pdf'
          ? 'DAMAGED_PDF'
          : 'DAMAGED_OFFICE',
    });
  }
};

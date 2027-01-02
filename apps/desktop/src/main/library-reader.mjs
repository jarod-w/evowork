// Runs only in the restricted reader window. No paths, external relationships,
// embedded programs or application IPC are available to document code.
import { createWorkbookReader } from './library-xlsx.mjs';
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

async function workbook(read, files, target) {
  const book = xml(await read('xl/workbook.xml'));
  const rels = elements(xml(await read('xl/_rels/workbook.xml.rels')), 'Relationship');
  const paths = new Map(
    rels
      .filter((r) => r.getAttribute('TargetMode') !== 'External')
      .map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]),
  );
  const reader = createWorkbookReader(target, limit);
  if (files.has('xl/sharedStrings.xml')) await read('xl/sharedStrings.xml', reader.strings());
  for (const info of elements(book, 'sheet')) {
    const path = paths.get(info.getAttribute('r:id'));
    if (!path) throw Error('DAMAGED_OFFICE');
    const name = path.startsWith('/') ? path.slice(1) : 'xl/' + path;
    if (!name.startsWith('xl/worksheets/')) {
      target.result.partial = true;
      continue;
    }
    await read(name, reader.sheet(info.getAttribute('name')));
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
    async function read(name, stream) {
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
            const part = decoder.decode(chunk, { stream: true });
            if (stream) stream.write(part);
            else parts.push(part);
          },
        }),
        { checkSignature: true, useWebWorkers: false },
      );
      if (length !== entry.uncompressedSize) throw Error('DAMAGED_OFFICE');
      if (stream) {
        stream.write(decoder.decode()).close();
        return;
      }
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

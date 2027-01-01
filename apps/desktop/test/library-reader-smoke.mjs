// Run with Electron after the build. Exercise the packaged browser assets, without Python.
import { app, BrowserWindow, session } from 'electron';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZipWriter, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { createLibraryReader } from '../dist/main/library-sandbox.mjs';

async function fixture(root, name, parts) {
  const path = join(root, name);
  const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 });
  for (const [key, xml] of Object.entries(parts)) await archive.add(key, new TextReader(xml));
  await writeFile(path, await archive.close());
  return path;
}

async function checkIndex(root, read, paths) {
  // Workspace packages export TypeScript. Resolve them like the desktop main bundle.
  const outfile = join(root, 'test-host.mjs');
  await build({
    stdin: {
      contents:
        "export {openStore} from '@evowork/store'; export {createLibraryHost} from '../src/main/library-host.ts';",
      resolveDir: import.meta.dirname,
    },
    outfile,
    platform: 'node',
    format: 'esm',
    bundle: true,
    target: 'node22',
  });
  const { openStore, createLibraryHost } = await import(pathToFileURL(outfile).href);
  const databasePath = join(root, 'library.db');
  const store = openStore({ path: databasePath });
  const host = await createLibraryHost({
    home: root,
    db: store.db,
    databasePath,
    artifacts: () => [],
    approveArtifact: async () => false,
    pickFiles: async () => paths,
    openPath: async () => {},
    restrictedReader: read,
    ready: async () => assert.fail('Unexpected Python setup'),
    interpreter: () => assert.fail('Unexpected Python interpreter'),
  });
  try {
    await host.importFiles();
    await host.enable();
    const deadline = Date.now() + 60000;
    let rows;
    do {
      rows = (await host.list()).rows;
      if (rows.every((r) => ['searchable', 'failed'].includes(r.state))) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < deadline);
    assert.equal(rows.length, paths.length);
    assert.deepEqual(
      rows.filter((r) => r.state === 'failed').map((r) => r.name),
      ['损坏.docx'],
    );
    assert.equal(
      rows.filter((r) => r.state === 'searchable').length,
      4,
      JSON.stringify(rows.map((r) => [r.name, r.state, r.note])),
    );
    for (const [query, file] of [
      ['调度', '资料.docx'],
      ['END80000', '金额.xlsx'],
      ['采购计划', '计划.pptx'],
      ['PDFCHK3341', 'policy.pdf'],
    ]) {
      const hits = await host.search({ query, generation: 1 });
      assert.deepEqual(
        hits.rows.map((r) => r.name),
        [file],
        query,
      );
      if (query === 'END80000') assert.match(hits.rows[0].snippets[0].location, /80000/);
    }
    process.stdout.write(
      'Index verified: 4 searchable, damaged file isolated, 80000 rows, 4 search hits\n',
    );
  } finally {
    host.dispose();
    store.close();
  }
}

async function check(root) {
  const read = createLibraryReader({ app, BrowserWindow, session });
  const doc = await fixture(root, '资料.docx', {
    'word/document.xml': '<document><body><p><t>采购 &amp; 调度</t></p></body></document>',
  });
  const rows = Array.from(
    { length: 79998 },
    (_, i) => '<row><c><v>' + (i + 2) + '</v></c></row>',
  ).join('');
  const sheet = await fixture(root, '金额.xlsx', {
    'xl/workbook.xml':
      '<workbook xmlns:r="relationships"><sheets><sheet r:id="a" name="合计"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>数量</t></si><si/><si><t>金额</t></si></sst>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData><row><c t="s"><v>2</v></c><c><v>21000</v></c></row>' +
      rows +
      '<row><c t="inlineStr"><is><t>END80000</t></is></c></row></sheetData></worksheet>',
  });
  const ppt = await fixture(root, '计划.pptx', {
    'ppt/presentation.xml':
      '<presentation xmlns:r="relationships"><sldId r:id="s"/></presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<Relationships><Relationship Id="s" Target="slides/slide1.xml"/></Relationships>',
    'ppt/slides/slide1.xml': '<sld><p><t>采购计划</t></p></sld>',
  });
  const pdf = join(root, 'policy.pdf');
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await w.loadURL(
      'data:text/html,<body>Purchase policy PDFCHK3341 applies to all new orders.</body>',
    );
    await writeFile(pdf, await w.webContents.printToPDF({}));
  } finally {
    w.destroy();
  }
  const [word, book] = await Promise.all([read(doc), read(sheet)]);
  assert.equal(word.blocks[0].text, '采购 & 调度');
  assert.equal(book.blocks[0].text.split('\n')[0], '金额 | 21000');
  assert.equal((await read(ppt)).blocks[0].text, '采购计划');
  assert.match((await read(pdf)).blocks[0].text, /PDFCHK3341/);
  const invalid = await fixture(root, '损坏.docx', { 'word/document.xml': '<!DOCTYPE doc><doc/>' });
  assert.equal((await read(invalid)).error, 'DAMAGED_OFFICE');
  const unverified = createLibraryReader({
    app: { commandLine: app.commandLine, getAppMetrics: () => [] },
    BrowserWindow,
    session,
  });
  await assert.rejects(unverified(doc), /SANDBOX_UNAVAILABLE/);
  const controller = new AbortController();
  const pending = read(sheet, controller.signal);
  controller.abort();
  await assert.rejects(pending, /CANCELLED/);
  assert.equal((await read(doc)).blocks[0].text, '采购 & 调度');
  await checkIndex(root, read, [doc, invalid, sheet, ppt, pdf]);
  assert.equal(BrowserWindow.getAllWindows().length, 0);
}

app.on('window-all-closed', () => {});
const root = await mkdtemp(join(tmpdir(), 'library-smoke-'));
app.setPath('userData', root);
app.whenReady().then(async () => {
  try {
    await check(root);
    process.stdout.write('Library sandbox smoke passed on ' + process.platform + '\n');
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await rm(root, { force: true, recursive: true }).catch(() => {});
    app.exit(process.exitCode || 0);
  }
});

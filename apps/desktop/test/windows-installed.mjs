// Smoke test the installed ASAR, including the actual current user's Electron safeStorage.
// No model calls, credential arguments, user profile reuse, tracing or secret output.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron } from '@playwright/test';
import { ZipWriter, Uint8ArrayWriter, TextReader } from '@zip.js/zip.js';

async function office(root, name, parts) {
  const archive = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false, level: 0 });
  for (const [key, text] of Object.entries(parts)) await archive.add(key, new TextReader(text));
  await writeFile(join(root, name), await archive.close());
}
async function fixtures(root, app, round) {
  const count = round * 40000 + 80000;
  const rows = Array.from(
    { length: count },
    (_, i) =>
      '<row r="' +
      (i + 1) +
      '"><c t="inlineStr"><is><t>' +
      (i === count - 1 ? 'ZXTABLEEND' : String(i + 1)) +
      '</t></is></c></row>',
  ).join('');
  await office(root, '采购明细.xlsx', {
    'xl/workbook.xml':
      '<workbook xmlns:r="relationships"><sheets><sheet r:id="a" name="大表"/><sheet r:id="b" name="第二表"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="a" Target="worksheets/sheet1.xml"/><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData>' + rows + '</sheetData></worksheet>',
    'xl/worksheets/sheet2.xml':
      '<worksheet><sheetData><row><c t="inlineStr"><is><t>ZXSECOND</t></is></c></row></sheetData></worksheet>',
  });
  await office(root, '规章.docx', {
    'word/document.xml':
      '<document><body>' +
      '<p><r><t>月度采购合同与付款复查</t></r></p>'.repeat(15000) +
      '<p><r><t>ZXDOCEND</t></r></p></body></document>',
  });
  const slides = Array.from({ length: 60 }, (_, i) => i + 1);
  await office(root, '计划.pptx', {
    'ppt/presentation.xml':
      '<presentation xmlns:r="relationships">' +
      slides.map((i) => '<sldId r:id="s' + i + '"/>').join('') +
      '</presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<Relationships>' +
      slides
        .map((i) => '<Relationship Id="s' + i + '" Target="slides/slide' + i + '.xml"/>')
        .join('') +
      '</Relationships>',
    ...Object.fromEntries(
      slides.map((i) => [
        'ppt/slides/slide' + i + '.xml',
        '<sld><p><t>排期 ' + i + '</t></p></sld>',
      ]),
    ),
    'ppt/slides/_rels/slide60.xml.rels':
      '<Relationships><Relationship Target="../notesSlides/notesSlide60.xml"/></Relationships>',
    'ppt/notesSlides/notesSlide60.xml': '<notes><p><t>ZXNOTESEND</t></p></notes>',
  });
  await writeFile(join(root, '损坏.docx'), 'PK-invalid');
  await writeFile(
    join(root, '超长.txt'),
    'ZXTSTART\n' + '采购合同审批记录。\n'.repeat(270000) + 'ZXTSTOP',
  );
  const pdf = await app.evaluate(async ({ BrowserWindow }) => {
    const view = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, nodeIntegration: false },
    });
    try {
      await view.loadURL(
        'data:text/html,' +
          encodeURIComponent(
            Array.from(
              { length: 110 },
              (_, i) =>
                '<p style="break-before:page">ZXPDF' +
                (1001 + i) +
                ' Purchase policy for all new orders. Please confirm payment.</p>',
            ).join(''),
          ),
      );
      return (await view.webContents.printToPDF({})).toString('base64');
    } finally {
      view.destroy();
    }
  });
  await writeFile(join(root, '协议.pdf'), Buffer.from(pdf, 'base64'));
  const files = [
    '采购明细.xlsx',
    '损坏.docx',
    '规章.docx',
    '计划.pptx',
    '超长.txt',
    '协议.pdf',
  ].map((file) => join(root, file));
  return { files, count, bytes: (await stat(files[0])).size };
}

async function checkIndex(app, page, round, root) {
  const { files, count, bytes } = await fixtures(root, app, round);
  // Supply selected fixture paths only. Leave packaged IPC, host, parsers and SQLite unchanged.
  await app.evaluate(({ app, dialog }, filePaths) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths };
    };
    globalThis.librarySandbox = [];
    app.on('browser-window-created', (_, w) => {
      w.webContents.on('did-finish-load', () => {
        if (w.webContents.getURL().endsWith('.invalid/'))
          globalThis.librarySandbox.push(
            app.getAppMetrics().find((x) => x.pid === w.webContents.getOSProcessId())?.sandboxed,
          );
      });
    });
  }, files);
  const start = Date.now();
  await page.evaluate(async () => {
    await globalThis.evowork.enableLibrarySearch();
    await globalThis.evowork.importLibraryFiles();
  });
  let states = [];
  do {
    states = await page.evaluate(async () =>
      (await globalThis.evowork.getLibrary()).rows.map((r) => [r.name, r.state]),
    );
    if (
      states.length === 6 &&
      states.every(([, state]) => ['searchable', 'partial', 'failed'].includes(state))
    )
      break;
    await delay(300);
  } while (Date.now() - start < 120000);
  assert.deepEqual(Object.fromEntries(states), {
    '采购明细.xlsx': 'searchable',
    '规章.docx': 'searchable',
    '计划.pptx': 'searchable',
    '超长.txt': 'partial',
    '协议.pdf': 'partial',
    '损坏.docx': 'failed',
  });
  assert.deepEqual(await app.evaluate(() => globalThis.librarySandbox), [true, true, true, true]);
  const checks = [
    ['ZXTABLEEND', '采购明细.xlsx', String(count)],
    ['ZXSECOND', '采购明细.xlsx', '第二表'],
    ['ZXDOCEND', '规章.docx', '15001'],
    ['ZXNOTESEND', '计划.pptx', '60'],
    ['ZXTSTART', '超长.txt'],
    ['ZXTSTOP'],
    ['ZXPDF1100', '协议.pdf', '100'],
    ['ZXPDF1101'],
  ];
  for (const [query, file, where] of checks) {
    const hits = await page.evaluate(
      async (q) =>
        (await globalThis.evowork.searchLibrary({ query: q, generation: 1 })).rows.map((r) => [
          r.name,
          r.snippets?.[0]?.location,
        ]),
      query,
    );
    assert.deepEqual(
      hits.map((x) => x[0]),
      file ? [file] : [],
      query,
    );
    if (where) assert.ok(hits[0][1]?.includes(where), query);
  }
  process.stdout.write(
    JSON.stringify({
      round,
      count,
      bytes,
      ms: Date.now() - start,
      searchChecks: checks.length,
      sandboxed: 4,
    }) + '\n',
  );
}

async function openInstalled(executablePath, home) {
  const app = await _electron.launch({
    executablePath,
    chromiumSandbox: true,
    timeout: 60000,
    args: ['--user-data-dir=' + join(home, 'electron')],
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !/^(EVOWORK_|ELECTRON_|DEEPSEEK_|OPENAI_|GH_TOKEN|GITHUB_TOKEN)/iu.test(name),
        ),
      ),
      EVOWORK_HOME: home,
    },
  });
  try {
    const page = await app.firstWindow({ timeout: 50000 });
    await page.waitForFunction(
      () => typeof globalThis.evowork?.getModelAccess === 'function',
      null,
      {
        timeout: 30000,
      },
    );
    const verified = await app.evaluate(
      ({ app, safeStorage }) =>
        app.isPackaged &&
        process.platform === 'win32' &&
        app.getAppPath().endsWith('app.asar') &&
        !app.commandLine.hasSwitch('no-sandbox') &&
        safeStorage.isEncryptionAvailable(),
    );
    assert.ok(verified, 'Packaged Windows app and encrypted storage required');
    return { app, page };
  } catch (e) {
    await app.close();
    throw e;
  }
}

async function keyCheck(app, page, home, expected) {
  const ok = await page.evaluate(async (value) => {
    const { view } = await globalThis.evowork.getModelAccess();
    const item = view.providers.find((p) => p.id === 'deepseek');
    return (
      view.secretBackend === 'dpapi' &&
      item?.saved === Boolean(value) &&
      (!value || !JSON.stringify(view).includes(value))
    );
  }, expected);
  assert.ok(ok, 'Unexpected provider state, backend or plaintext in view');
  const verified = await app.evaluate(
    ({ safeStorage }, { folder, value }) => {
      const fs = process.getBuiltinModule('node:fs');
      const path = process.getBuiltinModule('node:path');
      if (fs.existsSync(path.join(folder, 'secrets.plain.json'))) return false;
      const file = path.join(folder, 'secrets.bin');
      if (!fs.existsSync(file)) return !value;
      const bytes = fs.readFileSync(file);
      if (value && bytes.includes(value)) return false;
      return (JSON.parse(safeStorage.decryptString(bytes)).DEEPSEEK_API_KEY ?? '') === value;
    },
    { folder: join(home, 'profiles', 'personal'), value: expected },
  );
  assert.ok(verified, 'Encrypted file did not survive a real safeStorage round trip');
}
const executablePath = process.argv[2];
assert.equal(process.platform, 'win32');
const root = await mkdtemp(join(tmpdir(), 'evowork-native-'));
try {
  for (const round of [1, 2, 3]) {
    const home = await mkdtemp(join(root, 'profile-'));
    let expected = '';
    for (const action of ['save', 'rotate', 'delete', 'confirm']) {
      process.stdout.write('Start installed round ' + round + ' phase ' + action + '\n');
      const { app, page } = await openInstalled(executablePath, home);
      try {
        await keyCheck(app, page, home, expected);
        if (action === 'save') await checkIndex(app, page, round, home);
        if (action === 'save' || action === 'rotate') {
          expected = 'test-' + randomBytes(32).toString('hex');
          assert.ok(
            await page.evaluate(
              async (apiKey) =>
                (await globalThis.evowork.saveProviderKey({ providerId: 'deepseek', apiKey })).ok,
              expected,
            ),
          );
        } else if (action === 'delete') {
          assert.ok(
            await page.evaluate(
              async () =>
                (await globalThis.evowork.clearProviderKey({ providerId: 'deepseek' })).ok,
            ),
          );
          expected = '';
        }
        await keyCheck(app, page, home, expected);
      } finally {
        await app.close();
      }
    }
    process.stdout.write(
      'Installed round ' + round + ' passed: DPAPI write, restart, rotate, delete and restart\n',
    );
  }
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
}

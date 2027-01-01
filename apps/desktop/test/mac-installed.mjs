// node apps/desktop/test/mac-installed.mjs <p0|p1|soak|history|upgrade|probe> <current.app> [previous.app]
// Use only test bundles. 'upgrade' requires the same Keychain service across both
// versions. 'history' checks the legacy layout with separately scoped test identities.
// Each mode gets a fresh data directory. No credentials are read from the environment.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, stat, rename, unlink, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron } from '@playwright/test';

const exec = promisify(execFile);
const [mode, currentPath, previousPath] = process.argv.slice(2);
assert.equal(process.platform, 'darwin');
assert.ok(!process.env.DEBUG && !process.env.PWDEBUG, 'Disable tracing for credential tests');
const current = resolve(currentPath);
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) =>
      !/^(EVOWORK_|ELECTRON_|DEEPSEEK_|OPENAI_|GH_TOKEN|GITHUB_TOKEN|DEBUG$|PWDEBUG$)/iu.test(k),
  ),
);
const log = (v) => process.stdout.write(JSON.stringify(v) + '\n');
const root = await mkdtemp(join(tmpdir(), 'evowork-mac-'));
async function launch(bundle, home, expectedVersion) {
  if (
    ['upgrade', 'probe'].includes(mode) &&
    process.arch === 'arm64' &&
    process.env.GITHUB_ACTIONS === 'true'
  ) {
    // This CI bundle uses an Intel sidecar. Finish Rosetta translation before
    // starting the unmodified legacy app with its ten-second handshake limit.
    const start = Date.now();
    await exec(join(bundle, 'Contents/Resources/kernel/codex-app-server'), ['--help'], {
      env: { ...env, CODEX_HOME: join(home, 'probe') },
      timeout: 120000,
    });
    log({ sidecarProbeMs: Date.now() - start });
  }
  const app = await _electron.launch({
    executablePath: join(
      bundle,
      'Contents/MacOS',
      (
        await exec('/usr/bin/plutil', [
          '-extract',
          'CFBundleExecutable',
          'raw',
          join(bundle, 'Contents/Info.plist'),
        ])
      ).stdout.trim(),
    ),
    chromiumSandbox: true,
    timeout: 60000,
    args: ['--user-data-dir=' + join(home, 'electron')],
    env: { ...env, EVOWORK_HOME: home },
  });
  // Only emit known startup failure categories. Never log full IPC, process output or secrets.
  app.process().stderr?.on('data', (bytes) => {
    const error = String(bytes).match(
      /内核握手超时|启动失败|EACCES|ENOENT|EPERM|EADDRINUSE|ETIMEDOUT|errSecInteractionNotAllowed/,
    );
    if (error) log({ startupError: error[0] });
  });
  try {
    const page = await app.firstWindow({ timeout: 60000 });
    await page.waitForFunction(
      () => typeof globalThis.evowork?.getModelAccess === 'function',
      null,
      { timeout: 30000 },
    );
    const info = await app.evaluate(({ app, safeStorage }) => ({
      name: app.getName(),
      version: app.getVersion(),
      arch: process.arch,
      packaged: app.isPackaged && app.getAppPath().endsWith('app.asar'),
      sandbox: !app.commandLine.hasSwitch('no-sandbox'),
      encrypted:
        safeStorage.isEncryptionAvailable() && !app.commandLine.hasSwitch('use-mock-keychain'),
    }));
    log(info);
    assert.ok(info.packaged && info.sandbox && info.encrypted && info.arch === process.arch);
    if (expectedVersion) assert.equal(info.version, expectedVersion);
    return { app, page, home };
  } catch (e) {
    await app.close();
    throw e;
  }
}
async function keyCheck({ app, page, home }, expected) {
  const state = await page.evaluate(async (value) => {
    const { view } = await globalThis.evowork.getModelAccess();
    const key = view.providers.find((x) => x.id === 'deepseek');
    return {
      backend: view.secretBackend,
      valid:
        key?.saved === Boolean(value) &&
        key?.last4 === (value ? value.slice(-4) : undefined) &&
        (!value || !JSON.stringify(view).includes(value)),
    };
  }, expected);
  assert.deepEqual(state, { backend: 'keychain', valid: true });
  const valid = await app.evaluate(
    ({ safeStorage }, { folder, value }) => {
      const fs = process.getBuiltinModule('node:fs'),
        path = process.getBuiltinModule('node:path');
      for (const dir of [folder, path.join(folder, 'profiles', 'personal')]) {
        if (fs.existsSync(path.join(dir, 'secrets.plain.json'))) return false;
      }
      const legacy = path.join(folder, 'secrets.bin');
      const file = fs.existsSync(legacy)
        ? legacy
        : path.join(folder, 'profiles', 'personal', 'secrets.bin');
      if (!fs.existsSync(file)) return !value;
      const buf = fs.readFileSync(file);
      if (value && buf.includes(value)) return false;
      return (JSON.parse(safeStorage.decryptString(buf)).DEEPSEEK_API_KEY ?? '') === value;
    },
    { folder: home, value: expected },
  );
  assert.ok(valid, 'Encrypted file or decrypted value is inconsistent');
}
async function save(client, expected) {
  assert.ok(
    await client.page.evaluate(
      async (apiKey) =>
        (apiKey
          ? await globalThis.evowork.saveProviderKey({ providerId: 'deepseek', apiKey })
          : await globalThis.evowork.clearProviderKey({ providerId: 'deepseek' })
        ).ok,
      expected,
    ),
  );
  await keyCheck(client, expected);
}
async function selectFiles({ app, page }, filePaths) {
  await app.evaluate(({ dialog }, filePaths) => {
    const prior = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = prior;
      return { canceled: false, filePaths };
    };
  }, filePaths);
  const errors = await page.evaluate(async () => {
    await globalThis.evowork.enableLibrarySearch();
    return (await globalThis.evowork.importLibraryFiles()).importErrors;
  });
  assert.ok(!errors?.length);
}
async function states({ page }) {
  return page.evaluate(async () =>
    (await globalThis.evowork.getLibrary()).rows.map(({ id, name, state, note }) => ({
      id,
      name,
      state,
      note,
    })),
  );
}
async function waitFor(client, fn, timeout = 120000) {
  const limit = Date.now() + timeout;
  do {
    const rows = await states(client);
    if (fn(rows)) return rows;
    await delay(250);
  } while (Date.now() < limit);
  throw Error('Unexpected index states ' + JSON.stringify(await states(client)));
}
async function search({ page }, query, file, location) {
  const hits = await page.evaluate(
    async (q) =>
      (await globalThis.evowork.searchLibrary({ query: q, generation: 1 })).rows.map((r) => [
        r.name,
        r.snippets?.[0]?.location,
      ]),
    query,
  );
  assert.deepEqual(
    hits.map((h) => h[0]),
    file ? [file] : [],
    query,
  );
  if (location) assert.ok(hits[0]?.[1]?.includes(location), query);
}
async function using(bundle, home, fn, version) {
  const client = await launch(bundle, home, version);
  try {
    return await fn(client);
  } finally {
    await client.app.close();
  }
}
async function upgrade(round, crossVersionKey) {
  const home = await mkdtemp(join(root, 'profile-'));
  const folder = await mkdtemp(join(root, 'install-'));
  const app = join(folder, 'EvoWork.app');
  const name = '历史资料.txt',
    path = join(home, name);
  const secret = 'test-' + randomBytes(32).toString('hex');
  const next = 'test-' + randomBytes(32).toString('hex');
  log({ round, phase: 'legacy-write' });
  await writeFile(path, '历史合同 LEGACYXYZ');
  await exec('/usr/bin/ditto', [resolve(previousPath), app]);
  await using(
    app,
    home,
    async (client) => {
      await keyCheck(client, '');
      if (crossVersionKey) await save(client, secret);
      await selectFiles(client, [path]);
      await waitFor(client, (rows) => rows.some((r) => r.state === 'searchable'));
      await search(client, 'LEGACYXYZ', name);
    },
    '0.6.12',
  );
  if (!crossVersionKey) {
    // Isolated builds have different Keychain service names. Generate the encrypted
    // fixture under the receiving identity and place it at the legacy path only in this test profile.
    const seed = await mkdtemp(join(root, 'seed-'));
    await using(
      current,
      seed,
      async (client) => {
        await save(client, secret);
      },
      '0.6.14',
    );
    await copyFile(join(seed, 'profiles', 'personal', 'secrets.bin'), join(home, 'secrets.bin'));
  }
  const legacy = join(home, 'secrets.bin');
  const ciphertext = await readFile(legacy);
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.MAC_TEST_KEYCHAIN) {
    const { stdout } = await exec('/usr/bin/security', [
      'dump-keychain',
      process.env.MAC_TEST_KEYCHAIN,
    ]);
    // macOS can add unrelated services to a default keychain during a long run.
    // Count exactly the expected service and account, never the whole keychain.
    const items = stdout
      .split(/^class: /m)
      .filter((item) => item.includes('"svce"<blob>="@evowork/desktop Safe Storage"'));
    log({ testServiceCount: items.length });
    assert.equal(items.length, 1, 'Expected one EvoWork Safe Storage service');
    assert.ok(items[0].includes('"acct"<blob>="@evowork/desktop Key"'));
  }
  await unlink(path); // The managed copy must suffice.
  await rename(app, join(folder, 'previous.app'));
  await exec('/usr/bin/ditto', [current, app]);
  assert.ok(ciphertext.equals(await readFile(legacy)));
  log({ round, phase: 'upgrade-read' });
  await using(
    app,
    home,
    async (client) => {
      await search(client, 'LEGACYXYZ', name);
      await keyCheck(client, secret);
      await assert.rejects(stat(join(home, 'profiles', 'personal', 'secrets.bin')), {
        code: 'ENOENT',
      });
      await save(client, next);
      assert.ok(!ciphertext.equals(await readFile(legacy)));
    },
    '0.6.14',
  );
  await using(
    app,
    home,
    async (client) => {
      await keyCheck(client, next);
      await search(client, 'LEGACYXYZ', name);
      await save(client, '');
    },
    '0.6.14',
  );
  await using(
    app,
    home,
    async (client) => {
      await keyCheck(client, '');
      await search(client, 'LEGACYXYZ', name);
    },
    '0.6.14',
  );
  log({ upgrade: round, retainedIndex: true, crossVersionKey, rotated: true, deleted: true });
}
try {
  if (mode === 'upgrade' || mode === 'history')
    for (let i = 1; i <= 3; i++) await upgrade(i, mode === 'upgrade');
  else if (mode === 'probe' && process.env.GITHUB_ACTIONS === 'true') {
    await using(
      current,
      root,
      async (client) => {
        await save(client, 'test-' + randomBytes(32).toString('hex'));
        await save(client, '');
      },
      '0.6.12',
    );
  } else if (mode === 'p0') for (let i = 1; i <= 3; i++) await p0(i);
  else if (mode === 'p1') await p1();
  else if (mode === 'soak') await soak();
  else throw Error('mode required');
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
}
async function fixtures(root, app, round) {
  const count = [100000, 250000, 500000][round - 1];
  // The installed interpreter only writes test inputs. Indexing runs through the production host.
  const python = join(current, 'Contents/Resources/office/runtime/bin/python3');
  await promisify(execFile)(
    python,
    ['-I', '-B', join(import.meta.dirname, 'windows-office-fixtures.py'), root, String(count)],
    { timeout: 120000, windowsHide: true, env: { ...env, TMP: root, TEMP: root } },
  );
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
              { length: 250 },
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

async function p0(round) {
  const home = await mkdtemp(join(root, 'profile-'));
  const count = [100000, 250000, 500000][round - 1];
  const old = 'test-' + randomBytes(32).toString('hex'),
    next = 'test-' + randomBytes(32).toString('hex');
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
  for (const [i, expected] of ['', old, next, ''].entries()) {
    await using(current, home, async (client) => {
      await keyCheck(client, expected);
      if (i === 0) {
        await save(client, old);
        const { files, bytes } = await fixtures(home, client.app, round);
        const start = Date.now();
        await selectFiles(client, files);
        const rows = await waitFor(
          client,
          (rows) =>
            rows.length === 6 &&
            rows.every((r) => ['partial', 'failed', 'searchable'].includes(r.state)),
        );
        log({
          round,
          count,
          bytes,
          ms: Date.now() - start,
          states: rows.map((r) => [r.name, r.state, r.note]),
        });
        assert.deepEqual(Object.fromEntries(rows.map((r) => [r.name, r.state])), {
          '采购明细.xlsx': 'searchable',
          '规章.docx': 'searchable',
          '计划.pptx': 'searchable',
          '超长.txt': 'partial',
          '协议.pdf': 'partial',
          '损坏.docx': 'failed',
        });
      }
      if (i <= 1) {
        const times = [];
        for (const q of checks) {
          const t = Date.now();
          await search(client, ...q);
          times.push(Date.now() - t);
        }
        log({ round, restart: i, times });
      }
      if (i === 1) await save(client, next);
      if (i === 2) await save(client, '');
    });
  }
  log({ p0: round, keychain: 'save, read, rotate, read, clear, restart', checks: 16 });
}

async function control(client, id, action) {
  await client.page.evaluate(
    async (input) => {
      await globalThis.evowork.controlLibraryDocument(input);
    },
    { documentId: id, action },
  );
}

async function concurrentImports(client, batches) {
  await client.app.evaluate(({ dialog }, paths) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      const filePaths = paths.shift();
      if (!paths.length) dialog.showOpenDialog = original;
      return { canceled: false, filePaths };
    };
  }, batches);
  const errors = await client.page.evaluate(async (n) => {
    await globalThis.evowork.enableLibrarySearch();
    const results = await Promise.all(
      Array.from({ length: n }, () => globalThis.evowork.importLibraryFiles()),
    );
    return results.flatMap((r) => r.importErrors ?? []);
  }, batches.length);
  assert.deepEqual(errors, []);
}

async function exerciseBatch(round) {
  const home = await mkdtemp(join(root, 'batch-'));
  const client = await launch(current, home);
  let closed = false;
  try {
    const { files, count } = await fixtures(home, client.app, round);
    const [xlsx, bad, doc, ppt, txt, pdf] = files;
    await concurrentImports(client, [[xlsx], [bad, doc, ppt], [pdf, txt]]);
    const rows = await waitFor(
      client,
      (items) =>
        items.length === 6 &&
        items.some((r) => r.name === '采购明细.xlsx' && r.state === 'extracting'),
      60000,
    );
    const id = rows.find((r) => r.name === '采购明细.xlsx').id;
    await control(client, id, 'stop');
    const rest = await waitFor(
      client,
      (items) =>
        items.length === 6 &&
        items.every((r) => ['stopped', 'partial', 'searchable', 'failed'].includes(r.state)),
    );
    assert.equal(rest.find((r) => r.id === id).state, 'stopped');
    await search(client, 'ZXTABLEEND');
    await search(client, 'ZXDOCEND', '规章.docx');
    await search(client, 'ZXPDF1100', '协议.pdf');
    const damaged = rest.find((r) => r.name === '损坏.docx');
    assert.equal(damaged.state, 'failed');
    await control(client, damaged.id, 'remove');
    assert.equal((await states(client)).length, 5);
    await control(client, id, 'continue');
    await waitFor(client, (items) => items.some((r) => r.id === id && r.state === 'extracting'));
    // End only the disposable test app before the XLSX transaction completes.
    const exit = client.app.waitForEvent('close', { timeout: 30000 });
    await client.app.evaluate(({ app }) => {
      setTimeout(() => app.exit(0), 30);
    });
    await exit;
    closed = true;
    await using(current, home, async (next) => {
      const recovered = await waitFor(
        next,
        (items) =>
          items.length === 5 && items.every((r) => ['partial', 'searchable'].includes(r.state)),
      );
      assert.equal(recovered.find((r) => r.id === id).state, 'searchable');
      await search(next, 'ZXTABLEEND', '采购明细.xlsx', String(count));
      await search(next, 'ZXSECOND', '采购明细.xlsx', '第二表');
      await search(next, 'ZXNOTESEND', '计划.pptx', '60');
      await search(next, 'ZXTSTART', '超长.txt');
      log({
        batch: round,
        count,
        concurrentImports: 3,
        cancelled: true,
        recovered: true,
        rows: recovered.length,
      });
    });
  } finally {
    if (!closed) await client.app.close();
  }
}

async function soak() {
  const home = await mkdtemp(join(root, 'soak-'));
  await using(current, home, async (client) => {
    const { files } = await fixtures(home, client.app, 3);
    await selectFiles(client, files);
    await waitFor(
      client,
      (items) =>
        items.length === 6 &&
        items.every((r) => ['partial', 'failed', 'searchable'].includes(r.state)),
    );
    const start = Date.now(),
      duration = 600000;
    const commands = [
      ['ZXTABLEEND', '采购明细.xlsx', '500000'],
      ['ZXDOCEND', '规章.docx'],
      ['ZXNOTESEND', '计划.pptx'],
      ['ZXPDF1100', '协议.pdf'],
      ['ZXTSTART', '超长.txt'],
      ['ZXPDF1101'],
    ];
    let n = 0;
    do {
      const t = Date.now();
      await search(client, ...commands[n % commands.length]);
      const ms = Date.now() - t;
      const metrics = await client.app.evaluate(({ app, BrowserWindow }) => {
        const all = app.getAppMetrics();
        return {
          rssKiB: all.reduce((sum, m) => sum + m.memory.workingSetSize, 0),
          windows: BrowserWindow.getAllWindows().length,
          processes: all.length,
        };
      });
      assert.equal(metrics.windows, 1);
      assert.ok(metrics.rssKiB > 0);
      log({ sample: ++n, elapsed: Date.now() - start, ms, ...metrics });
      await delay(2900);
    } while (Date.now() - start < duration);
    log({ soakMs: Date.now() - start, queries: n });
  });
}
async function p1() {
  for (const i of [1, 2, 3]) await exerciseBatch(i);
}

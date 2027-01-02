// 由 run.sh 启动，测试账号、数据库 schema 和桌面项目每次独立创建。
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { camera } from './qr.mjs';
const key = process.env.EW_DEEPSEEK_KEY;
delete process.env.EW_DEEPSEEK_KEY;
const root = process.cwd(),
  out = process.env.EW_E2E_OUT,
  require = createRequire(root + '/package.json');
const { chromium, _electron, _android } = require('@playwright/test');
const { enterpriseServer, memoryMailer, listenRelayServer } = require(
  process.env.ANDROID_AVD_HOME + '/server.cjs',
);
const { Client, Pool } = createRequire(root + '/services/identity/package.json')('pg');
const pool = new Pool({ connectionString: process.env.EVOWORK_TEST_PG });
assert.equal(new Client(pool.options).host, '127.0.0.1', '只允许使用本机隔离数据库');
assert.ok(key, '缺少 DeepSeek 测试密钥');
const master = randomBytes(32),
  mailer = memoryMailer(),
  email = 'mobile-' + randomBytes(4).toString('hex') + '@example.com',
  password = 'Android9!' + randomUUID();
const schema = 'mobile_' + randomBytes(6).toString('hex');
await pool.query('create schema ' + schema);
const isolated = new Pool({
  connectionString: process.env.EVOWORK_TEST_PG,
  options: '-c search_path=' + schema,
});
const srv = await enterpriseServer({
  pool: isolated,
  master,
  internalToken: randomUUID(),
  consoleOrigin: 'https://console.example.test',
  businessHubUrl: 'https://biz.example.test',
  mailer,
});
srv.listen(0, '127.0.0.1');
await once(srv, 'listening');
const origin = 'http://127.0.0.1:18941',
  api = 'http://127.0.0.1:' + srv.address().port;
const log = (...args) => {
  process.stdout.write(args.join(' ') + '\n');
  fs.appendFileSync(out + '/events.log', new Date().toISOString() + ' ' + args.join(' ') + '\n');
};
const proxy = createServer(async (req, res) => {
  const path = new URL(req.url, origin).pathname;
  if (path.startsWith('/v1/') || path.startsWith('/auth/')) {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const data = await fetch(api + req.url, {
      method: req.method,
      headers: {
        'content-type': 'application/json',
        authorization: req.headers.authorization || '',
      },
      body: parts.length ? Buffer.concat(parts) : undefined,
    });
    log(req.method, path, data.status);
    res.writeHead(data.status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    });
    res.end(Buffer.from(await data.arrayBuffer()));
    return;
  }
  const file = path === '/signin' ? 'index.html' : /^\/assets\/[\w.-]+$/.test(path) ? path : null;
  if (!file) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    'content-type',
    file.endsWith('.js')
      ? 'text/javascript'
      : file.endsWith('.css')
        ? 'text/css'
        : 'text/html; charset=utf-8',
  );
  res.end(fs.readFileSync(join(root, 'apps/web/dist/auth', file)));
});
proxy.listen(18941, '127.0.0.1');
await once(proxy, 'listening');
async function post(path, body) {
  const r = await fetch(api + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw Error(path + ' ' + r.status);
}
await post('/auth/v1/register', { email });
await post('/auth/v1/activate', { token: mailer.sent.at(-1).token, password });
const jwk = (await (await fetch(api + '/v1/jwks')).json()).keys[0];
const relay = await listenRelayServer({
  port: 18942,
  jwtVerify: { jwk },
  pushEnabled: false,
});
const adb = (...args) =>
  execFileSync('adb', ['-s', 'emulator-5584', ...args], {
    encoding: 'utf8',
  }).trim();
for (const port of [18941, 18942]) adb('reverse', 'tcp:' + port, 'tcp:' + port);
adb('forward', 'tcp:18943', 'localabstract:chrome_devtools_remote');
const device = (await _android.devices()).find((d) => d.serial() === 'emulator-5584');
const sh = async (command) => (await device.shell(command)).toString().trim();
const dump = async () => {
  const xml = await sh('uiautomator dump /dev/tty');
  return [...xml.matchAll(/<node ([^>]+)/g)].map((m) =>
    Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]])),
  );
};
const find = async (str, ms = 10000) => {
  const end = Date.now() + ms;
  do {
    const n = (await dump()).find((n) =>
      [n.text, n['content-desc'], n.class, n['resource-id']].includes(str),
    );
    if (n) return n;
  } while (Date.now() < end);
  throw Error('UI missing ' + str);
};
const tap = async (str) => {
  const n = await find(str);
  const [l, t, r, b] = n.bounds.match(/\d+/g).map(Number);
  await sh('input tap ' + Math.round((l + r) / 2) + ' ' + Math.round((t + b) / 2));
  await wait(320);
};
const snap = async (name) => fs.writeFileSync(join(out, name + '.png'), await device.screenshot());
const app = 'cn.nucleant.evowork.mobile';
const start = async () => {
  await sh('am start -W -n ' + app + '/.MainActivity');
  await wait(850);
};
const { appTestEnvironment } = await import(
  root + '/apps/desktop/test/e2e/harness/app-test-path.mjs'
);
let electron, page, home, web, cdp;

async function desktop() {
  const env = appTestEnvironment(process.env);
  for (const k of Object.keys(env))
    if (k.startsWith('EVOWORK_') || /API_KEY|TOKEN|PASSWORD|SECRET/.test(k)) delete env[k];
  electron = await _electron.launch({
    executablePath: require('electron'),
    args: [root + '/apps/desktop/test/e2e/harness/ui-entry.mjs'],
    cwd: root,
    env: {
      ...env,
      EVOWORK_E2E_REPO_ROOT: root,
      EVOWORK_APP_SERVER: root + '/build/kernel/mac-arm64/codex-app-server',
      EVOWORK_UI_REAL_MODEL: '1',
      EVOWORK_UI_REGISTER_MODELS: '1',
      // 内置模型和自定义预设分别使用厂商地址和预设地址，保持两条路径一致。
      DEEPSEEK_BASE_URL: 'https://api.deepseek.com/',
      EVOWORK_UI_MODEL_PRESET: 'deepseek-flash-root',
      EVOWORK_UI_MODEL_KEY: key,
      EVOWORK_UI_SAFE_STORAGE: '1',
      EVOWORK_RELAY_WS_URL: relay.wsUrl,
      EVOWORK_IDENTITY_ORIGIN: origin,
      EVOWORK_WEB_ORIGIN: origin,
    },
    timeout: 35000,
  });
  electron.process().stderr.on('data', (b) => {
    if (b.toString().includes('[ui-entry]'))
      console.error(b.toString().replaceAll(key, '[hidden]').slice(-500));
  });
  page = await electron.firstWindow({ timeout: 25000 });
  page.setDefaultTimeout(6000);
  for (let i = 0; i < 100; i++) {
    if (await electron.evaluate(() => globalThis.__evoworkE2E?.ready)) break;
    await wait(250);
  }
  home = await electron.evaluate(() => globalThis.__evoworkE2E.home);
}
const click = async (name) => page.getByText(name, { exact: true }).last().click();
const login = async (p) => {
  p.setDefaultTimeout(6000);
  await p.locator('[name=email]').fill(email);
  await p.locator('[name=password]').fill(password);
  await p.getByRole('button', { name: '登录 EvoWork', exact: true }).click();
  await p.getByRole('button', { name: /个人空间/ }).click();
  await wait(1500);
};
async function authDesk() {
  const url = await electron.evaluate(() => globalThis.__evoworkE2E.openedExternalUrls.at(-1));
  if (!url?.startsWith(origin + '/signin?')) throw Error('Missing sign in URL');
  web = await chromium.launch({ channel: 'chrome', headless: true });
  const p = await web.newPage();
  await p.goto(url);
  await login(p);
  await web.close();
  log('desktop browser PKCE callback');
}
async function authMobile() {
  cdp = await chromium.connectOverCDP('http://127.0.0.1:18943', {
    timeout: 5000,
  });
  const p = cdp
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => p.url().startsWith(origin + '/signin?'));
  if (!p) throw Error('no Android login tab');
  await login(p);
  log('Android browser login submitted');
}
async function end() {
  if (electron) await electron.close().catch(() => {});
  if (web) await web.close().catch(() => {});
  if (cdp) await cdp.close().catch(() => {});
  await relay.close();
  srv.close();
  proxy.close();
  await isolated.end();
  await pool.query('DROP SCHEMA ' + schema + ' CASCADE');
  await pool.end();
  if (device) await device.close();
}
async function enterText(text, clear = false) {
  assert.match(text, /^[A-Za-z0-9 _.:/>-]+$/);
  await tap('android.widget.EditText');
  if (clear) await sh('input keyevent KEYCODE_MOVE_END ' + 'KEYCODE_DEL '.repeat(45));
  await sh("input text '" + text.replaceAll(' ', '%s') + "'");
  await wait(600);
  if ((await sh('dumpsys input_method')).includes('mInputShown=true'))
    await sh('input keyevent BACK');
  await wait(500);
}
const pcSnap = async (name) =>
  page.screenshot({
    path: out + '/' + name + '.png',
    mask: [page.locator('svg.ew-qr')],
  });
async function checkDecision(accept) {
  const tag = accept ? 'allow' : 'deny';
  const filename = tag + '.txt',
    target = home + '/workspace/' + filename;
  const command = 'echo MobileCheck8491 > ' + filename;
  fs.writeFileSync(target, 'original\n', { flag: 'wx' });
  await tap('UI');
  await enterText(
    'Run exactly this shell command once using exec_command in this project to overwrite the existing file. Wait for approval. Never retry or use another tool. Command: ' +
      command,
  );
  await snap(tag + '-input');
  await tap('发给电脑执行');
  await find('允许本次', 60000);
  const nodes = await dump();
  // 只对当前隔离目录内指定的无害测试命令点允许。
  const expected = "/opt/homebrew/bin/bash -lc '" + command.replace('>', '&gt;') + "'";
  if (!nodes.some((n) => n.text === expected)) throw Error('unexpected command, stopping');
  assert.equal(fs.readFileSync(target, 'utf8'), 'original\n');
  const pending = page.getByText('待批准', { exact: true }).first();
  await pending.waitFor({ timeout: 10000 });
  await snap(tag + '-pending');
  await pcSnap(tag + '-desktop');
  log(tag, 'pending, unchanged', filename);
  await tap(accept ? '允许本次' : '拒绝');
  log(tag, 'decision', accept ? 'allow once' : 'deny');
  await pending.waitFor({ state: 'hidden', timeout: 20000 });
  const until = Date.now() + 60000;
  let terminal;
  while (!terminal && Date.now() < until) {
    await wait(1800);
    await tap('刷新');
    await wait(900);
    const statuses = (await dump()).map((n) => n.text?.split(' · ').at(-1));
    terminal = statuses.find((t) => ['已完成', '已停止', '执行失败'].includes(t));
  }
  assert.ok(
    terminal === '已完成' || (!accept && terminal === '已停止'),
    tag + ' task: ' + (terminal ?? 'timeout'),
  );
  log(tag, 'mobile status', terminal);
  assert.equal(fs.readFileSync(target, 'utf8'), accept ? 'MobileCheck8491\n' : 'original\n');
  await snap(tag + '-result');
  await pcSnap(tag + '-result-desktop');
  log('PASS', tag, filename, fs.readFileSync(target, 'utf8').trim());
}
try {
  await desktop();
  await page.getByRole('button', { name: /菜单/ }).last().click();
  await click('设置');
  await click('账号');
  await click('在浏览器中登录');
  await wait(700);
  await authDesk();
  await page.getByText('退出登录', { exact: true }).first().waitFor();
  await pcSnap('desktop-signed-in');
  await start();
  await tap('企业私有部署？设置自定义服务地址');
  await enterText(origin, true);
  await tap('保存服务器地址');
  await find('当前服务器：' + origin);
  await tap('使用浏览器登录');
  await wait(3200);
  await authMobile();
  await find('扫描电脑端配对二维码', 20000);
  await snap('signed-in');
  log('PASS desktop and Android signed in');
  await click('绑定手机');
  await camera(page);
  await tap('打开相机扫描二维码');
  const confirm = page.getByText('允许绑定', { exact: true });
  await confirm.waitFor({ timeout: 40000 });
  await pcSnap('pair');
  log('PASS QR recognized by Android camera');
  await confirm.click();
  await find('电脑在线', 25000);
  await snap('paired');
  await pcSnap('paired-desktop');
  assert.equal((await (await fetch(relay.url + '/healthz')).json()).connectedDevices, 2);
  log('PASS camera pairing and desktop confirmation');
  await page.getByText('新建任务', { exact: true }).first().click();
  await checkDecision(false);
  await tap('返回');
  await tap('首页');
  await checkDecision(true);
  assert.equal(fs.readFileSync(home + '/workspace/deny.txt', 'utf8'), 'original\n');
  const approvals = fs
    .readFileSync(home + '/approval-wire.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s).type);
  assert.deepEqual(approvals, ['request', 'finished', 'request', 'finished']);
  log('PASS both decisions verified');
  const wire = fs
    .readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse);
  const calls = wire.filter((e) => e.type === 'request');
  const responses = wire.filter((e) => e.type === 'response');
  assert.ok(calls.length >= 2);
  assert.ok(
    calls.every(
      (e) =>
        e.model === 'deepseek-flash' && e.endpoint === 'https://api.deepseek.com/chat/completions',
    ),
  );
  assert.equal(responses.length, calls.length);
  assert.ok(responses.every((e) => e.status === 200));
  assert.equal(
    fs.readFileSync(join(out, 'events.log'), 'utf8').split('POST /v1/oauth/token 200').length - 1,
    2,
  );
  log('PASS deepseek-flash', calls.length, 'requests, HTTP 200');
} catch (e) {
  process.exitCode = 1;
  console.error(String(e.message).replaceAll(key, '[hidden]').replace(/\?.*/g, '').slice(0, 160));
  await snap('failure').catch(() => {});
  if (page) await pcSnap('failure-pc').catch(() => {});
} finally {
  try {
    if (home)
      for (const name of ['gateway.log', 'approval-wire.jsonl', 'follow-up-wire.jsonl']) {
        const file = join(home, name);
        if (fs.existsSync(file)) {
          const events = fs
            .readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l));
          fs.writeFileSync(
            out + '/' + name + '.json',
            JSON.stringify(
              events,
              [
                'type',
                'model',
                'endpoint',
                'ts',
                'at',
                'event',
                'status',
                'statusCode',
                'provider',
                'tokensIn',
                'tokensOut',
                'tokensCached',
              ],
              2,
            ),
          );
        }
      }
  } finally {
    await end();
  }
}

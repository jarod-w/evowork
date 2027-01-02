// 仅隔离测试。Chrome 的三个 .test 站点使用生产构建，所有接口指向本次临时身份进程。
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
const tmp = await mkdtemp(join(tmpdir(), 'ew-sms-'));
const entry = join(tmp, 'qa.mjs');
const host = process.env.SMS_QA_SSH;
let child, browser;
try {
  // 使用临时产物，验收域名不写入正式 dist。
  for (const mode of ['ops', 'auth', 'console']) {
    const app = mode === 'console' ? 'enterprise-console' : 'web';
    execFileSync(
      'pnpm',
      [
        '--dir',
        'apps/' + app,
        'exec',
        'vite',
        'build',
        '--mode',
        mode,
        '--outDir',
        join(tmp, mode),
      ],
      { env: { ...process.env, VITE_AUTH_ORIGIN: 'https://auth.test' }, stdio: 'pipe' },
    );
  }
  await build({
    entryPoints: ['scripts/sms-qa-server.mjs'],
    outfile: entry,
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    banner: {
      js: "import {createRequire} from 'node:module';const require=createRequire(import.meta.url);",
    },
  });
  if (host) {
    assert(/^[\w.-]+@[\w.-]+$/.test(host));
    const port = process.env.SMS_QA_PORT;
    assert(/^[1-5]\d{4}$/.test(port));
    const dir = process.env.SMS_QA_DIR;
    assert(/^\/tmp\/ew-sms-[a-f0-9]{12}$/.test(dir));
    const upload = spawn(
      'scp',
      ['-q', '-o', 'BatchMode=yes', entry, 'scripts/sms-qa.sh', host + ':' + dir + '/'],
      { stdio: 'inherit' },
    );
    assert.equal(await new Promise((r) => upload.on('exit', r)), 0);
    child = spawn(
      'ssh',
      [
        '-T',
        '-o',
        'BatchMode=yes',
        '-o',
        'ExitOnForwardFailure=yes',
        '-L',
        '127.0.0.1:' + port + ':127.0.0.1:' + port,
        host,
        'bash',
        dir + '/sms-qa.sh',
        port,
      ],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    );
  } else {
    assert(process.env.EVOWORK_TEST_PG);
    child = spawn(process.execPath, [entry], {
      env: { EVOWORK_TEST_PG: process.env.EVOWORK_TEST_PG },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
  }
  const stream = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function ask(command) {
    if (command) child.stdin.write(command + '\n');
    const next = await stream.next();
    assert(!next.done, '隔离进程异常退出');
    return JSON.parse(next.value);
  }
  for (const step of ['a1', 'a2', 'a3', 'codesOnly', 'bindingLimits', 'ownership']) {
    assert.equal((await ask()).passed, step);
    console.log(step + ' HTTP + PostgreSQL OK');
  }
  const { port, password } = await ask();
  if (host) assert.equal(port, process.env.SMS_QA_PORT);
  const api = 'http://127.0.0.1:' + port;
  browser = await chromium.launch({ channel: 'chrome' });
  let page = await browser.newPage();
  page.setDefaultTimeout(host ? 18000 : 7000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.name));
  const sites = {
    'auth.test': [join(tmp, 'auth'), 'index.html'],
    'ops.test': [join(tmp, 'ops'), 'ops.html'],
    'console.test': [join(tmp, 'console'), 'index.html'],
  };
  let callback;
  async function handleRoute(route) {
    const req = route.request(),
      url = new URL(req.url());
    if (url.origin === 'http://127.0.0.1:47192' && url.pathname === '/callback') {
      callback = url;
      return route.fulfill({ body: 'done' });
    }
    const site = sites[url.hostname];
    if (!site) return route.abort();
    const path = url.pathname;
    if (/^\/(?:auth|ops|tenant|v1|biz)\//.test(path)) {
      const allowed =
        url.hostname === 'auth.test'
          ? path.startsWith('/auth/v1/')
          : url.hostname === 'ops.test'
            ? path.startsWith('/ops/v1/')
            : path.startsWith('/tenant/v1/') || path === '/v1/oauth/token';
      if (!allowed) return route.fulfill({ status: 403, json: { error: { message: '隔离入口' } } });
      const { authorization, cookie } = await req.allHeaders();
      const res = await fetch(api + path + url.search, {
        method: req.method(),
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          ...(authorization ? { authorization } : {}),
          ...(cookie ? { cookie } : {}),
        },
        body: req.postData(),
      });
      const setCookie = res.headers.get('set-cookie');
      return route.fulfill({
        status: res.status,
        contentType: 'application/json',
        body: await res.text(),
        headers: setCookie ? { 'set-cookie': setCookie } : {},
      });
    }
    const asset = /^\/assets\/[\w.-]+\.(js|css)$/.test(path);
    return route.fulfill({ path: join(site[0], asset ? path : site[1]) });
  }
  await page.route('**/*', handleRoute);
  const btn = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const fill = (field, value) => page.locator('input[name="' + field + '"]').fill(value);
  const sales = '13900000111',
    admin = '13900000112',
    employee = '13900000113';
  async function code(phone) {
    const data = await ask(phone);
    await fill('code', data.code);
  }
  async function verifyPhone(phone) {
    await page.locator('input[type=tel]').fill(phone);
    await btn('获取验证码');
    await code(phone);
    await btn('验证手机号');
  }
  async function accept(phone) {
    await page.goto('https://auth.test/invite');
    await verifyPhone(phone);
    await btn('短信验收公司');
    await fill('password', password);
    await btn('确认加入');
    await page.waitForURL('https://auth.test/signin*');
  }
  await page.goto('https://ops.test/');
  await btn('普通运营 / 客服首次绑定手机');
  await fill('email', 'sales@example.org');
  await fill('password', password);
  await fill('newPhone', sales);
  await fill('otp', (await ask('totp')).code);
  await btn('验证并发送绑定短信');
  await code(sales);
  await btn('确认绑定');
  await page.getByText('绑定成功，请重新登录').waitFor();
  await ask('advance');
  await page.reload();
  await fill('email', sales);
  await fill('password', password);
  await btn('登录');
  await btn('发送登录验证码');
  await code(sales);
  await btn('登录');
  await btn('＋ 新建公司');
  await fill('name', '短信验收公司');
  await fill('memberName', '首位管理员');
  await fill('phone', admin);
  await fill('seats', '5');
  await btn('开户并发送邀请');
  await page.getByText('首位管理员邀请').waitFor();
  await accept(admin);
  console.log('Chrome A1 OK');
  await page.goto('https://console.test/');
  await btn('登录企业账号');
  await fill('email', admin);
  await fill('password', password);
  await btn('登录 EvoWork');
  await page.getByText('短信验收公司', { exact: true }).first().click();
  await btn('组织与成员');
  await btn('成员管理');
  await btn('＋ 邀请成员');
  await page.selectOption('#dm-channel', 'batch');
  await page
    .locator('textarea')
    .last()
    .fill('销售甲,' + employee + '\n重复,+86' + employee + '\n销售乙,13900000114');
  await page.getByText(/去重后 2 人/).waitFor();
  await btn('发送邀请');
  await page
    .getByText(/已创建邀请/)
    .nth(1)
    .waitFor();
  await accept(employee);
  console.log('Chrome A2 OK');
  await ask('advance');
  const verifier = randomBytes(32).toString('base64url');
  const redirect_uri = 'http://127.0.0.1:47192/callback',
    device_id = 'desktop',
    state = randomBytes(16).toString('hex');
  const params = new URLSearchParams({
    space: 'company',
    redirect_uri,
    device_id,
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  await page.goto('https://auth.test/signin?' + params);
  await btn('验证码登录');
  await verifyPhone(employee);
  await btn('短信验收公司');
  await page.waitForURL(redirect_uri + '?*');
  assert.equal(callback.searchParams.get('state'), state);
  const exchange = await fetch(api + '/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code: callback.searchParams.get('code'),
      device_id,
      redirect_uri,
      code_verifier: verifier,
    }),
  });
  assert.equal(exchange.status, 200);
  const { accessToken } = await exchange.json();
  const me = () =>
    fetch(api + '/tenant/v1/me', { headers: { authorization: 'Bearer ' + accessToken } });
  assert.equal((await me()).status, 200);
  await ask('advance');
  await page.goto('https://auth.test/reset');
  await btn('手机号找回密码');
  await verifyPhone(employee);
  await fill('password', password + '2');
  await fill('confirmPassword', password + '3');
  await btn('重置密码');
  await page.getByText('两次输入的新密码不一致').waitFor();
  assert.equal((await me()).status, 200);
  await fill('confirmPassword', password + '2');
  await btn('重置密码');
  await page.waitForURL('https://auth.test/signin*');
  assert.equal((await me()).status, 401);
  assert.deepEqual(errors, []);
  console.log('Chrome A3 OK');

  // 新建浏览器上下文与独立库，验证无邀请模板时的真实操作入口。
  await page.close();
  const { password: nextPassword } = await ask('codesOnly');
  page = await browser.newPage();
  page.setDefaultTimeout(host ? 18000 : 7000);
  page.on('pageerror', (e) => errors.push(e.name));
  await page.route('**/*', handleRoute);
  const manager = 'office@example.org',
    staff = 'staff@example.org',
    bound = '13900000116';
  const emailLogin = async (email) => {
    await fill('email', email);
    await fill('password', nextPassword);
    await btn('登录 EvoWork');
  };
  const acceptMail = async () => {
    const { token } = await ask('mail');
    await page.goto('https://auth.test/invite#token=' + token);
    await fill('password', nextPassword);
    await btn('接受企业邀请');
    await page.waitForURL('https://auth.test/signin*');
  };
  await page.goto('https://ops.test/');
  await fill('email', 'root@example.org');
  await fill('password', nextPassword);
  await btn('登录');
  await fill('otp', (await ask('totp')).code);
  await btn('登录');
  await btn('＋ 新建公司');
  await page.locator('#nc-channel').waitFor();
  assert.deepEqual(await page.locator('#nc-channel option').allTextContents(), ['邮箱']);
  await fill('name', '邮件邀请公司');
  await fill('memberName', '企业管理员');
  await fill('email', manager);
  await fill('seats', '4');
  await btn('开户并发送邀请');
  await page.getByText('首位管理员邀请').waitFor();
  await acceptMail();
  await page.goto('https://console.test/');
  await btn('登录企业账号');
  await emailLogin(manager);
  await page.getByText('邮件邀请公司', { exact: true }).first().click();
  await btn('组织与成员');
  await btn('成员管理');
  await btn('＋ 邀请成员');
  await page.locator('#dm-channel').waitFor();
  assert.deepEqual(await page.locator('#dm-channel option').allTextContents(), ['邮箱']);
  await fill('memberName', '员工');
  await fill('email', staff);
  await btn('发送邀请');
  await page.getByText('s***@example.org').first().waitFor();
  await acceptMail();
  await emailLogin(staff);
  await btn('绑定手机号');
  await fill('phone', bound);
  await fill('password', nextPassword + 'x');
  await btn('获取验证码');
  await page.getByText('当前密码错误').waitFor();
  await fill('password', nextPassword);
  await btn('获取验证码');
  await code(bound);
  await btn('确认绑定');
  await page.getByText(/企业登录手机号 · 139\*{4}0116/).waitFor();
  assert.equal(await page.locator('#bind-password,#bind-code,#bind-phone').count(), 0);
  await btn('退出登录');
  await page.waitForURL('https://auth.test/signin*');
  await ask('advance');
  callback = undefined;
  params.set('state', randomBytes(16).toString('hex'));
  await page.goto('https://auth.test/signin?' + params);
  await page.getByRole('button', { name: '验证码登录' }).waitFor();
  assert.equal(await page.getByRole('button', { name: '接受邀请' }).count(), 0);
  await btn('验证码登录');
  await verifyPhone(bound);
  await btn('邮件邀请公司');
  await page.waitForURL(redirect_uri + '?*');
  assert.equal(callback.searchParams.get('state'), params.get('state'));
  const tokenResponse = await fetch(api + '/v1/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code: callback.searchParams.get('code'),
      device_id,
      redirect_uri,
      code_verifier: verifier,
    }),
  });
  assert.equal(tokenResponse.status, 200);
  const { accessToken: boundAccess } = await tokenResponse.json();
  const profile = await fetch(api + '/tenant/v1/me', {
    headers: { authorization: 'Bearer ' + boundAccess },
  });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).memberName, '员工');
  assert.deepEqual(await ask('counts'), { notices: 0, mail: 2 });
  assert.deepEqual(errors, []);
  console.log(
    'Chrome code-only A1–A3 OK: email invites, password check, bind, SMS login + PKCE, zero SMS notices',
  );
} finally {
  await browser?.close();
  if (child && child.exitCode === null && child.signalCode === null) {
    const exit = new Promise((r) => child.once('exit', r));
    child.stdin.end();
    assert.equal(await exit, 0);
  }
  await rm(tmp, { force: true, recursive: true });
}

/* global DOMParser, window, MutationObserver, document, requestAnimationFrame, HTMLInputElement */
// 本地 MVP 浏览器验收。用临时 PostgreSQL schema 和角色，禁止连接生产库。
// 运行准备、浏览器和预加载桥的边界见 docs/mvp-final.md。
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { liveAdapter, verifyLive } from './mvp-deepseek.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../services/identity/package.json', import.meta.url));
const { Pool } = require('pg'),
  { TOTP, Secret } = require('otpauth');
const connectionString = process.env.EVOWORK_TEST_PG;
if (!connectionString) throw Error('需要本地隔离测试库 EVOWORK_TEST_PG');
const admin = new Pool({ connectionString });
const dbHost =
  admin.options.host ||
  new URL(connectionString).searchParams.get('host') ||
  new URL(connectionString).hostname;
if (!['localhost', '127.0.0.1', '[::1]'].includes(dbHost) && !dbHost.startsWith('/'))
  throw Error('仅限本地测试库');
const live = process.argv.includes('--live-deepseek') ? await liveAdapter() : undefined;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evowork-acceptance-'));
console.log('页面截图', dir);
// CI 与本地共用同一套验收门槛，不允许缺少业务库变量导致整组事务测试被跳过。
const suites = [
  'services/identity/test/enterprise.test.ts',
  'services/identity/test/list-prices.test.ts',
  'services/business-hub/test/ledger.test.ts',
  'services/business-hub/test/inventory-costing-and-ar-ap.test.ts',
];
const report = path.join(dir, 'transactions.json');
const guard = spawnSync(
  process.execPath,
  [
    path.join(root, 'node_modules/vitest/vitest.mjs'),
    'run',
    ...suites,
    '--reporter=json',
    '--outputFile=' + report,
  ],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, EVOWORK_TEST_BUSINESS_PG: connectionString },
  },
);
if (guard.error) throw guard.error;
if (guard.status !== 0) throw Error('MVP 事务回归失败，见 ' + report);
const tx = JSON.parse(fs.readFileSync(report, 'utf8'));
for (const suite of suites) {
  const tests = tx.testResults.find((r) =>
    r.name
      .split(path.sep)
      .join('/')
      .endsWith('/' + suite),
  )?.assertionResults;
  if (!tests?.length || tests.some((t) => t.status !== 'passed'))
    throw Error('事务测试未完整执行 ' + suite);
}
console.log('MVP TRANSACTIONS PASS', tx.numPassedTests);
const modules = path.join(dir, 'modules');
await build({
  absWorkingDir: root,
  entryPoints: {
    identity: 'services/identity/src/enterprise/server.ts',
    hub: 'services/business-hub/src/index.ts',
    server: 'services/business-hub/src/server.ts',
    runtime: 'services/industrial-runtime/src/index.ts',
    profile: 'apps/desktop/src/main/profile-host.ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outdir: modules,
  outExtension: { '.js': '.cjs' },
});
const { enterpriseServer } = require(path.join(modules, 'identity.cjs'));
const { hubServer, identityReader } = require(path.join(modules, 'server.cjs'));
const { migrate, transact } = require(path.join(modules, 'hub.cjs'));
const { workbook, industryPack } = require(path.join(modules, 'runtime.cjs'));
const { loginCompany } = require(path.join(modules, 'profile.cjs'));
const servers = [],
  listen = async (s, p = 0) => {
    servers.push(s);
    s.listen(p, '127.0.0.1');
    await once(s, 'listening');
    return s.address().port;
  };
const schema = 'ui_' + randomBytes(8).toString('hex'),
  role = 'b' + schema;
const pool = new Pool({ connectionString, options: '-c search_path=' + schema });
const biz = new Pool({ connectionString, options: '-c role=' + role + ' -c search_path=' + role });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  await admin.query('create schema ' + schema);
  await admin.query('create role ' + role + ' nologin nosuperuser nobypassrls');
  await admin.query('create schema ' + role + ' authorization ' + role);
  const otp = new TOTP({ secret: new Secret({ size: 20 }) }),
    password = randomUUID() + 'a1',
    email = 'op@example.org',
    account = 'admin@example.org',
    messages = [];
  const internalToken = randomUUID();
  const port = await listen(
    await enterpriseServer({
      ...(live ? { modelFetch: live.modelFetch } : {}),
      pool,
      master: randomBytes(32),
      internalToken,
      operator: { email, password, secret: otp.secret.base32 },
      mailer: { send: (m) => messages.push(m) },
      consoleOrigin: 'http://127.0.0.1:5175',
      businessHubUrl: 'https://biz.example.org',
    }),
  );
  await migrate(biz);
  const bp = await listen(
    hubServer(
      biz,
      identityReader('http://127.0.0.1:' + port, internalToken),
      'http://127.0.0.1:5175',
    ),
  );
  for (const [p, where, index] of [
    [5174, 'apps/web/dist/auth', 'index.html'],
    [5175, 'apps/enterprise-console/dist', 'index.html'],
    [5176, 'apps/web/dist/ops', 'ops.html'],
    [5177, 'apps/desktop/dist/renderer', 'index.html'],
  ]) {
    await listen(
      http.createServer((req, res) => {
        if (req.url.includes('/v1/')) {
          const proxy = http.request(
            {
              host: '127.0.0.1',
              port: req.url.startsWith('/biz/') ? bp : port,
              method: req.method,
              path: req.url,
              headers: req.headers,
            },
            (r) => {
              res.writeHead(r.statusCode, r.headers);
              r.pipe(res);
            },
          );
          proxy.on('error', () => {
            res.writeHead(502);
            res.end();
          });
          req.pipe(proxy);
          return;
        }
        const name = req.url.startsWith('/assets/') ? path.basename(req.url) : null;
        const file = path.join(root, where, name ? 'assets/' + name : index);
        res.setHeader(
          'Content-Type',
          file.endsWith('js')
            ? 'text/javascript'
            : file.endsWith('css')
              ? 'text/css'
              : file.endsWith('svg')
                ? 'image/svg+xml'
                : 'text/html',
        );
        if (fs.existsSync(file)) res.end(fs.readFileSync(file));
        else {
          res.writeHead(404);
          res.end();
        }
      }),
      p,
    );
  }
  const openPage = () =>
    browser.newPage({
      viewport: { width: 1350, height: 840 },
      deviceScaleFactor: 1,
    });
  let page = await openPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e));
  const btn = (name) => page.getByRole('button', { name, exact: true }).first().click();
  const field = (name, value) => page.locator('input[name="' + name + '"]').fill(value);
  const shot = (key) => page.screenshot({ path: dir + '/' + key + '.png' });
  // 运营平台、认证、企业管理分别使用独立源。邀请邮件仅保存在内存中。
  await page.goto('http://127.0.0.1:5176/');
  await field('email', email);
  await field('password', password);
  await field('otp', otp.generate());
  const opsLogin = page.waitForResponse((r) => r.url().endsWith('/ops/v1/login'));
  await btn('登录');
  const opsToken = (await (await opsLogin).json()).accessToken;
  await btn('＋ 新建公司');
  await field('name', '天光眼镜');
  await field('email', account);
  await field('seats', '5');
  await field('initialCredits', '0');
  await btn('开户并发送邀请');
  await field('amount', '10000');
  await field('refNo', 'test-payment');
  await btn('确认入账');
  await page.getByText('test-payment', { exact: true }).waitFor();
  const payment = await pool.query(
    "select credit_delta,paid_amount_fen from tenant_credit_ledger where ref_no='test-payment'",
  );
  if (
    payment.rowCount !== 1 ||
    Number(payment.rows[0].credit_delta) !== 10000 ||
    Number(payment.rows[0].paid_amount_fen) !== 10000
  )
    throw Error('充值积分或人民币分有误');
  await shot('ops');
  await btn('返回公司列表');
  await btn('＋ 新建公司');
  await field('name', '青山贸易');
  await field('email', account);
  await field('seats', '5');
  await page.selectOption('select[name=industry]', 'industry.general-psi');
  await btn('开户并发送邀请');
  await page.getByText('确认入账').waitFor();
  const opsPage = page;
  page = await openPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => errors.push(e));
  if (messages.length !== 2) throw Error('缺少邀请邮件');
  for (const message of messages) {
    await page.goto('http://127.0.0.1:5174/invite?token=' + message.token);
    await field('password', password);
    await btn('接受企业邀请');
    await page.waitForURL('**/signin?*');
  }
  await page.goto('http://127.0.0.1:5175/');
  await btn('登录企业账号');
  await field('email', account);
  await field('password', password);
  await btn('登录 EvoWork');
  await btn('天光眼镜');
  await page.getByRole('heading', { name: '管理概览' }).waitFor();
  await page.getByText('业务运行', { exact: true }).waitFor();
  await page.getByText('低于安全库存的档案').waitFor();
  await page.getByRole('button', { name: '↗ 返回工作空间' }).waitFor();
  await page.getByRole('button', { name: '退出登录' }).waitFor();
  await shot('overview');
  await btn('组织与成员');
  await btn('组织架构');
  await btn('＋ 新建部门');
  await field('name', '销售一部');
  await btn('保存部门');
  await page.getByText('销售一部 · 0 人', { exact: false }).waitFor();
  await btn('成员管理');
  await btn('＋ 邀请成员');
  await page.selectOption('select[name=departmentId]', { label: '销售一部' });
  await field('email', 'sales@example.org');
  await field('memberName', '林欣');
  await page.selectOption('select[name=position]', 'sales');
  await btn('发送邀请');
  await page.getByText('sales@example.org').first().waitFor();
  await shot('members');
  await btn('组织架构');
  await page.getByText('销售一部 · 1 人', { exact: false }).waitFor();
  await btn('查看成员');
  if (
    (await page.locator('tbody tr').filter({ hasText: 'sales@example.org' }).count()) !== 1 ||
    (await page.locator('tbody tr').filter({ hasText: account }).count())
  )
    throw Error('部门筛选失效');
  await btn('权限管理');
  await btn('角色与数据');
  const ranges = page.getByRole('table', { name: '岗位权限汇总' });
  await ranges.getByText('审批范围').waitFor();
  await ranges
    .getByRole('row')
    .filter({ hasText: '业务员' })
    .filter({ hasText: '销售报价' })
    .first()
    .waitFor();
  await btn('应用授权');
  await page.selectOption('select[name=target]', 'sales');
  await page.locator('input[name="include.psi.purchase"]').check();
  await btn('预览变更');
  await page.getByText('确认授权').waitFor();
  if (
    (await page.locator('.ew-grants tbody tr').count()) !== 1 ||
    !(await page.locator('.ew-grants tbody').innerText()).includes('采购管理')
  )
    throw Error('预览包含未勾选的应用');
  await shot('grants');
  await btn('确认授权');
  await page.getByText('已保存').waitFor();
  await btn('系统与安全');
  await shot('settings');
  console.log('WEB PASS');
  process.env.EVOWORK_IDENTITY_ORIGIN = 'http://127.0.0.1:' + port;
  process.env.EVOWORK_WEB_ORIGIN = 'http://127.0.0.1:5174';
  const loginTo = (company, loginEmail = account) =>
    loginCompany(undefined, async (url) => {
      await page.goto(url);
      await field('email', loginEmail);
      await field('password', password);
      await btn('登录 EvoWork');
      await btn(company);
    });
  const invitation = messages.find((m) => m.to === 'sales@example.org' && m.token);
  if (!invitation) throw Error('未收到员工邀请');
  await page.goto('http://127.0.0.1:5174/invite#token=' + invitation.token);
  await field('password', password);
  await btn('接受企业邀请');
  await page.waitForURL('**/signin?*');
  const { profile: employee } = await loginTo('天光眼镜', 'sales@example.org');
  const { profile: factory } = await loginTo('天光眼镜');
  if (
    employee.tenantId !== factory.tenantId ||
    employee.userId === factory.userId ||
    employee.manager ||
    employee.positionCode !== 'sales' ||
    employee.departmentName !== '销售一部'
  )
    throw Error('成员激活或企业登录资料不符');
  console.log('MEMBER INVITE → ACTIVATE → DESKTOP PASS');
  const { profile: trade } = await loginTo('青山贸易');
  if (
    factory.tenantId === trade.tenantId ||
    factory.userId !== trade.userId ||
    factory.industryCode !== 'industry.eyewear-mfg' ||
    trade.industryCode !== 'industry.general-psi' ||
    !trade.entitledApps.includes('psi.inventory')
  )
    throw Error('行业或企业权益错误');
  const template = (
    await pool.query(
      "select app_id,access_level from position_app_templates where tenant_id=$1 and position_code='sales'",
      [factory.tenantId],
    )
  ).rows;
  for (const [id, level] of [
    ['psi.sales-quote', 'operate'],
    ['psi.inventory', 'view'],
    ['psi.purchase', 'view'],
  ]) {
    if (!template.some((r) => r.app_id === id && r.access_level === level))
      throw Error('销售岗位权限异常 ' + id);
  }
  console.log('DESKTOP LOOPBACK PASS');
  const child = spawn(
    createRequire(import.meta.url)('electron'),
    [path.join(root, 'scripts/mvp-electron.mjs'), dir],
    { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], timeout: 65000 },
  );
  try {
    const exit = once(child, 'exit');
    const msg = await Promise.race([
      once(child, 'message'),
      exit.then(() => {
        throw Error('切换时未收到登录请求');
      }),
    ]);
    const url = new URL(msg[0].url);
    if (url.origin !== process.env.EVOWORK_WEB_ORIGIN) throw Error('登录来源错误');
    await page.goto(url.href);
    await field('email', account);
    await field('password', password);
    await btn('登录 EvoWork');
    await btn('天光眼镜');
    if ((await exit)[0] !== 0) throw Error('Electron 空间切换失败');
    console.log('ELECTRON PERSONAL → LOGIN → ENTERPRISE → PERSONAL PASS');
  } finally {
    if (child.exitCode === null) child.kill();
  }
  // 以下仅替换 Electron 预加载桥和授权上下文，业务台账使用受 RLS 约束的事务。
  const a = {
    tenantId: trade.tenantId,
    userId: trade.userId,
    companyStatus: 'active',
    memberStatus: 'active',
    industryCode: trade.industryCode,
    licenseExpiresAt: null,
    departmentId: null,
    departmentIds: [],
    roleCode: 'boss',
    dataScope: 'all',
    can_view_cost: true,
    allow_cost_to_model: false,
    grantedApps: ['psi.inventory', 'psi.purchase', 'psi.sales-quote', 'psi.finance'].map(
      (appId) => ({ appId, level: 'operate' }),
    ),
  };
  await page.exposeFunction('ledger', (raw) =>
    transact(biz, a, { ...raw, key: raw.key ?? randomUUID(), source: 'ui' }),
  );
  await page.exposeFunction('businessSpace', () => ({
    industryCode: a.industryCode,
    company: a.industryCode === factory.industryCode ? '天光眼镜' : '青山贸易',
    tenantId: a.tenantId,
    userId: a.userId,
  }));
  await page.addInitScript(() => {
    window.evowork = {
      ledgerCall: ({ taskId: _taskId, ...p }) => window.ledger(p),
      openTask: async ({ threadId }) => {
        window.openedTask = threadId;
        return { items: [], turns: [] };
      },
      send: async (input) => {
        window.resumed = { opened: window.openedTask, ...input };
        return { threadId: input.threadId };
      },
      getTaskResults: async () => ({ artifacts: [] }),
      getLibrary: async () => ({ rows: [] }),
      getAudit: async () => ({ records: [], retentionDays: 90, retentionWarningDays: 7 }),
      getAutomations: async () => ({ automations: [], runs: {}, deviceName: '测试' }),
      getModelAccess: async () => ({ view: {} }),
      getPreferences: async () => ({}),
      getWorkingDirectory: async () => ({}),
      getCatalog: async () => ({ skills: [], connectors: [], plugins: [] }),
      listProjects: async () => ({ projects: [] }),
      refreshVisible: async () => {},
      getComposerContext: async () => ({ mentions: [], commands: [], plugins: [] }),
      getRuntimeStatus: async () => ({ installed: true, missing: [], supported: true }),
      onRuntimeProgress: () => () => {},
      listModels: async () => ({ models: [] }),
      getProfile: async () => ({
        kind: 'enterprise',

        memberName: '陈晓岚',
        departmentName: '经营部',
        positionCode: 'boss',
        ...(await window.businessSpace()),

        manager: true,
        grantedApps: ['psi.inventory', 'psi.purchase', 'psi.sales-quote', 'psi.finance'].map(
          (appId) => ({ appId, level: 'operate' }),
        ),
        entitledApps: ['psi.inventory', 'psi.purchase', 'psi.sales-quote', 'psi.finance'],
        pauses: [],
      }),
      getStartup: async () => ({
        onboarded: true,
        appName: 'EvoWork',
        appVersion: '0.0.0',
        userName: '测试',
        cases: [],
        tasks: [
          {
            id: 'paused-task',
            title: '暂停的报价任务',
            status: 'failed',
            modelId: 'acceptance-model',
            updatedAt: Date.now(),
          },
        ],
        scenarios: ['会议纪要', '表格核对', '合同初审', '岗位说明书', '采购比价', '经营分析'].map(
          (name, i) => ({ id: String(i), name, chips: [], defaults: {} }),
        ),
        permissions: [],
        workspaces: [],
        models: [],
        notices: [],
      }),
      onUiEvent: () => () => {},
      onNotice: () => () => {},
      onDegrade: () => () => {},
      onPendingApprovals: () => () => {},
      takeDeeplink: async () => undefined,
      getPendingApprovals: async () => [],
      getModels: async () => ({ models: [] }),
    };
  });
  page.on('dialog', (d) => d.accept());
  await page.goto('http://127.0.0.1:5177/');
  // 仅替换服务端返回状态，焦点刷新、权限按钮和预算操作使用实际桌面渲染代码。
  await page.evaluate(() => {
    const profile = window.evowork.getProfile;
    window.reviewDecision = async (decision) => {
      const original = await profile();
      window.evowork.getProfile = async () =>
        decision
          ? {
              ...original,
              accessRequests: [{ app_id: 'psi.purchase', status: decision }],
              grantedApps: original.grantedApps.filter(
                (g) => decision === 'approved' || g.appId !== 'psi.purchase',
              ),
              pauses: [
                {
                  budget_ref: 'test-approval',
                  localTaskId: 'paused-task',
                  required_credits: '10',
                  reason: 'task_cap',
                  decision,
                },
              ],
            }
          : original;
      window.dispatchEvent(new Event('focus'));
    };
  });
  await btn('业务场景');
  await page.evaluate(() => window.reviewDecision('pending'));
  await page.getByText('追加申请待审批').waitFor();
  await page.getByText('已申请', { exact: true }).first().waitFor();
  if (await page.getByRole('button', { name: '继续执行' }).count())
    throw Error('未批准就出现继续执行');
  await page.evaluate(() => window.reviewDecision('rejected'));
  await page.getByText('已驳回 · 重新申请').waitFor();
  await page.getByRole('button', { name: '申请追加' }).waitFor();
  await page.evaluate(() => window.reviewDecision('approved'));
  await btn('继续执行');
  await page.waitForFunction(() => window.resumed);
  const resumed = await page.evaluate(() => window.resumed);
  if (
    resumed.opened !== 'paused-task' ||
    resumed.threadId !== resumed.opened ||
    resumed.modelId !== 'acceptance-model' ||
    !resumed.text.startsWith('继续完成这个任务')
  )
    throw Error('未按原任务与模型恢复');
  console.log('A6 DESKTOP RESUME BRIDGE PASS');
  await page.goto('http://127.0.0.1:5177/');
  await btn('业务场景');
  await page.getByText('追加已批准，可继续执行').waitFor({ state: 'hidden' });
  await shot('scenes');
  await page.getByLabel('搜索场景').fill('暂停的报价');
  await page.locator('.ew-scene-tasks').getByText('暂停的报价任务').waitFor();
  await page.getByLabel('搜索场景').clear();
  await page.getByText('更多入口', { exact: true }).click();
  for (const name of ['行业工作台', '产品包', '我的收藏', '返回场景']) await btn(name);
  await page.getByRole('button', { name: '专业技能', exact: true }).waitFor();
  await page.getByLabel('搜索场景').fill('销售报价');
  await page.getByLabel('收藏销售报价').click();
  await btn('今日工作');
  if ((await page.locator('.ew-business-quick button').count()) !== 6)
    throw Error('常用入口需优先显示最近星标的六项');
  await page.getByText('销售报价', { exact: true }).first().waitFor();
  await page.getByText('● 企业模式').waitFor();
  await btn('搜索任务');
  await page.getByRole('dialog', { name: '搜索聊天' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog', { name: '搜索聊天' }).waitFor({ state: 'hidden' });
  await shot('home');
  await page.getByText('库存管理 〉').click();
  const file = (rows, ext = 'xlsx') =>
    page.locator('.psi-upload input').setInputFiles({
      name: 'test.' + ext,
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(
        ext === 'xlsx' ? workbook(rows) : rows.map((r) => r.join(',')).join('\n'),
      ),
    });
  await file([
    ['编码', '名称', '类型', '单位', '标准成本', '期初数量', '大类', '品牌', '条码', '规格'],
    ['A01', '收纳盒', '商品', '件', '10', '40', '收纳', '青山', '000134', '中号'],
  ]);
  await page.getByText('A01 · 收纳盒').first().waitFor();
  await page.getByLabel('搜索库存').fill('不存在的库存编码');
  await page.getByText('没有符合条件的库存档案').waitFor();
  await page.getByLabel('搜索库存').fill('A01');
  await page.getByLabel('库存状态').selectOption('low');
  await page.getByText('没有符合条件的库存档案').waitFor();
  await page.getByLabel('库存状态').selectOption('short');
  await page.getByText('没有符合条件的库存档案').waitFor();
  await page.getByLabel('库存状态').selectOption('');
  await page.getByText('A01 · 收纳盒').first().waitFor();
  await shot('trade-stock-2');
  await btn('AI 报价');
  await file(
    [
      ['客户', '型号', '数量', '目标单价', '税率'],
      ['青山商行', 'A01', '12', '22.6', '13'],
      ['青山商行', 'A01', '1', '3', '13'],
    ],
    'csv',
  );
  await page.getByText('¥130.00').first().waitFor();
  await shot('multi-quote-4');
  await btn('调整条件');
  const calls = [];
  page.on('request', (req) => calls.push(req.url()));
  const before = await pool.query('select count(*) n from credit_reservations');
  const elapsed = await page
    .getByLabel('含税单价（元）')
    .first()
    .evaluate(
      (el) =>
        new Promise((resolve, reject) => {
          const t = performance.now();
          const observer = new MutationObserver(() => {
            const visible = document.body.innerText;
            if (visible.includes('286.20') && visible.includes('48.67%')) {
              observer.disconnect();
              requestAnimationFrame(() => resolve(performance.now() - t));
            }
          });
          observer.observe(document.body, { childList: true, characterData: true, subtree: true });
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '23.6');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          setTimeout(() => reject(Error('no refresh')), 1500);
        }),
    );
  console.log('price to frame', elapsed);
  if (!(elapsed < 50)) throw Error('快通道重算到下一帧超出 50ms');
  const after = await pool.query('select count(*) n from credit_reservations');
  if (calls.length || before.rows[0].n !== after.rows[0].n)
    throw Error('本地试算不应发起网络请求或预占积分');
  await page.getByLabel('含税单价（元）').first().fill('22.6');
  await btn('提交审批');
  await page.getByRole('button', { name: '导出客户版 CSV', exact: true }).waitFor();
  const dl = page.waitForEvent('download');
  await btn('导出客户版 CSV');
  const download = await dl;
  const content = fs.readFileSync(await download.path(), 'utf8');
  if (!content.includes('274.20') || content.includes('成本')) throw Error('CSV mismatch');
  await btn('单据');
  await btn('转销售订单');

  await page.getByText('发货出库', { exact: true }).first().waitFor();
  await btn('商品库存');
  await btn('盘点');
  await field('qty', '10');
  await field('reason', '样品损坏');
  for (const i of await page.locator('input[name^="release-"]').all())
    await i.fill(Number(await i.getAttribute('max')) === 1 ? '1' : '2');
  await shot('count-4');
  await btn('确认盘点');
  await btn('负责人直批');
  await btn('盘点过账');
  await page.getByText('已过账', { exact: true }).last().waitFor();
  const call = (op, input) => transact(biz, a, { source: 'ui', key: randomUUID(), op, input });
  const ref = (r) => ({ id: r.recordId, rowVersion: r.rowVersion });
  const order = await call('draft', {
    draft: { kind: 'purchase', partner: '安宁', qty: '2', taxPct: '0', price: '10', itemId: 'A01' },
  });
  const confirmed = await call('confirm', ref(await call('submit', ref(order))));
  await call('receive', { ...ref(confirmed), qty: '2' });
  await btn('采购比价');
  await file(
    [
      ['供应商', '物料编码', '数量', '含税单价', '税率'],
      ['安宁', 'A01', '3', '13', '0'],
    ],
    'csv',
  );
  await btn('比价试算');
  await page.getByText('议价建议', { exact: true }).first().waitFor();
  await page.getByLabel('目标含税单价（元）').fill('11');
  await page
    .getByText(/相对报价预计节省.*6.00/)
    .first()
    .waitFor();
  await shot('purchase-4');
  await btn('工作成果');
  await btn('业务台账');
  await page.getByRole('button').filter({ hasText: '销售单 · ' }).first().click();
  await page.getByText('追溯原单 〉').first().waitFor();
  await shot('history-4');
  await btn('追溯原单 〉');
  await page.getByText('负责人直批', { exact: true }).first().waitFor();
  await btn('任务中心');
  await page.getByLabel('任务状态').selectOption('completed');
  await page
    .getByText(/青山商行 · A01 询价/)
    .first()
    .waitFor();
  await page.getByLabel('任务来源').selectOption('manual');
  await page
    .getByText(/负责人 陈晓岚/)
    .first()
    .waitFor();
  await page.getByPlaceholder('搜索任务或负责人').fill('青山商行');
  await page
    .getByText(/青山商行 · A01 询价/)
    .first()
    .waitFor();
  await shot('tasks-4');
  await btn('今日工作');
  const recent = page.locator('section.ew-business-card').filter({ hasText: '最近成果' });
  await recent.locator('.ew-business-row').first().waitFor();
  await recent
    .getByText(/青山商行 · A01 询价/)
    .first()
    .waitFor();
  await shot('recent');
  await recent
    .getByText(/青山商行 · A01 询价/)
    .first()
    .click();
  await page.getByRole('button', { name: '询价列表' }).waitFor();
  // A8 先走真实过账事务，再从构建后的财务页下载文件，核对 XLSX 的文本单元格。
  const { unzipSync, strFromU8 } = createRequire(
    new URL('../services/industrial-runtime/package.json', import.meta.url),
  )('fflate');
  const readDownload = async (button, expected) => {
    const pending = page.waitForEvent('download');
    await button.click();
    const download = await pending;
    const workbookXml = strFromU8(
      unzipSync(fs.readFileSync(await download.path()))['xl/worksheets/sheet1.xml'],
    );
    const values = await page.evaluate((xml) => {
      const parsed = new DOMParser().parseFromString(xml, 'application/xml');
      return [...parsed.querySelectorAll('row')].map((row) =>
        [...row.querySelectorAll('t')].map((cell) => cell.textContent),
      );
    }, workbookXml);
    for (const row of expected)
      if (!values.some((cells) => JSON.stringify(cells) === JSON.stringify(row)))
        throw Error('导出缺少数据 ' + row);
    console.log('XLSX PASS', a.tenantId, download.suggestedFilename());
  };
  const item = { itemId: 'A', name: '测试', unit: '件', category: '成品', type: 'sku' };
  async function confirmedOrder(kind, qty, price, taxPct = '13') {
    const proposal = await call('draft', {
      draft: { kind, qty, price, taxPct, itemId: 'A', partner: kind === 'sale' ? '商场' : '厂家' },
    });
    return ref(await call('confirm', ref(await call('submit', ref(proposal)))));
  }
  async function financePage() {
    await page.goto('http://127.0.0.1:5177/');
    await page.getByText('财务管理 〉').first().click();
    await page.getByLabel('往来类型').waitFor();
  }
  async function statement(kind, partner, balance) {
    await page.getByLabel('往来类型').selectOption(kind);
    await page.getByLabel('往来单位').selectOption({ label: partner });
    await readDownload(page.getByRole('button', { name: '导出对账单', exact: true }), [
      ['', '', '期末欠款（负数为预收付）', '', balance],
    ]);
  }
  for (const [method, cogs, gross, remaining] of [
    ['moving_weighted_avg', '120.00', '80.00', '120.00'],
    ['fifo', '100.00', '100.00', '140.00'],
  ]) {
    await page.goto('about:blank');
    a.tenantId = method;
    await call('policy', { method, deductible: true });
    await call('master', { items: [item] });
    for (const [price, expiry] of [
      ['11.30', undefined],
      ['15.82', '2030-01-01'],
    ]) {
      await call('receive', {
        ...(await confirmedOrder('purchase', '10', price)),
        qty: '10',
        expiry,
      });
    }
    await call('ship', { ...(await confirmedOrder('sale', '12', '22.60')), qty: '12' });
    const original = (await call('books', {})).books.postings.find((p) => p.kind === 'sale_out');
    await call('return_goods', {
      original: original.stock,
      qty: '2',
      reason: '数量有误',
      layer: original.layers.find((l) => l.expiry)?.id,
    });
    const books = (await call('books', {})).books;
    await financePage();
    await statement('customer', '商场', '226.00');
    await statement('supplier', '厂家', '271.20');
    await btn('经营报表');
    const exports = page.getByRole('button', { name: '导出 Excel', exact: true });
    for (const [index, r] of books.reports.entries()) {
      const expected =
        index === 0
          ? [
              ['不含税销售收入', '200.00'],
              ['销售成本', cogs],
              ['经营毛利', gross],
            ]
          : index === 2
            ? [['存货结存成本', remaining]]
            : r.rows;
      await readDownload(exports.nth(index), [
        [books.period, r.name, '经营管理口径 · 元'],
        ...expected,
      ]);
    }
    await shot(method);
  }
  await page.goto('about:blank');
  a.tenantId = factory.tenantId;
  a.industryCode = factory.industryCode;
  await call('master', {
    items: [item, { ...item, itemId: 'B', type: 'material', cost: '1', opening: '10' }],
    boms: [
      {
        itemId: 'A',
        baseQty: '1',
        inhouse: '2',
        outside: '1',
        lines: [{ itemId: 'B', qtyPerBase: '1' }],
      },
    ],
  });
  const production = await confirmedOrder('sale', '150', '10', '0');
  await call('handoff', { ...production, itemId: 'B' });
  const snapshot = async (app) => (await call('snapshot', { app })).data;
  if (!(await snapshot('psi.purchase')).demand.some((d) => d.itemId === 'B' && d.buyQty === '140'))
    throw Error('欠料交办数量错误');
  const materials = await call('draft', {
    draft: {
      kind: 'purchase',
      qty: '140',
      price: '1',
      taxPct: '0',
      itemId: 'B',
      partner: '厂家',
      orderId: production.id,
    },
  });
  const purchase = ref(await call('confirm', ref(await call('submit', ref(materials)))));
  const linked = (await snapshot('psi.sales-quote')).docs.find((d) => d.id === production.id);
  if (linked.shortages.find((r) => r.itemId === 'B').buyQty !== '0')
    throw Error('已采购仍提示补料');
  await call('receive', { ...purchase, qty: '140' });
  await page.goto('http://127.0.0.1:5177/');
  await page.getByText('库存管理 〉').first().click();
  await page.getByLabel('库存状态').selectOption('short');
  await page.getByText('没有符合条件的库存档案').waitFor();
  await shot('assembly-filter');
  await btn('单据');
  await page
    .getByText(/待组装 150/)
    .first()
    .waitFor();
  await shot('assembly-ready');
  await page.goto('about:blank');
  const ready = await call('assemble', { ...production, qty: '150', processor: '外协' });
  const finished = (await snapshot('psi.inventory')).items.find((i) => i.id === 'A');
  if (finished.onHand !== '150' || finished.reserved !== '150' || finished.available !== '0')
    throw Error('150 件成品预占不守恒');
  console.log('A5 PURCHASE → RECEIPT → ASSEMBLY 150 PASS');
  await call('ship', { ...ref(ready), qty: '150' });
  if ((await snapshot('psi.inventory')).items.find((i) => i.id === 'A').onHand !== '0')
    throw Error('出库数量错误');
  await financePage();
  await statement('subcontractor', '外协', '150.00');
  const posted = (await call('books', {})).books.postings;
  const stockOf = (kind) => posted.find((p) => p.kind === kind).stock;
  await call('fee_adjust', { original: stockOf('assembly'), delta: '15000', reason: '补记加工费' });
  await call('return_goods', { original: stockOf('sale_out'), qty: '150', reason: '全部退回' });
  const afterReturn = (await call('books', {})).books.reports;
  if (
    !afterReturn[0].rows.some(([label, value]) => label === '销售成本' && value === '0.00') ||
    !afterReturn[2].rows.some(([label, value]) => label === '存货结存成本' && value === '750.00')
  )
    throw Error('加工费补差后退货成本未还原');
  console.log('A8 ADJUSTMENT → RETURN PASS');
  await page.goto('about:blank');
  await call('master', {
    items: Array.from({ length: 201 }, (_, i) => ({
      ...item,
      itemId: 'L' + i,
      cost: '1',
      opening: '1',
    })),
  });
  await page.goto('http://127.0.0.1:5177/');
  await page.getByText('库存管理 〉').first().click();
  await btn('出入库流水');
  await btn('下一页');
  await page.getByText(/第 2 页/).waitFor();
  await shot('movements-2');
  await btn('上一页');
  await page.getByText(/第 1 页/).waitFor();
  // 眼镜原型算例和同单多行共用物料使用独立的测试账套，避免干扰 A8。
  await page.goto('about:blank');
  a.tenantId = 'eyewear-' + role;
  await call('master', {
    items: [
      { ...item, itemId: 'A01', name: '经典方框眼镜', unit: '副' },
      {
        itemId: 'L',
        type: 'material',
        unit: '片',
        category: '镜片',
        name: '镜片',
        cost: '2',
        opening: '240',
      },
      { itemId: 'B', name: '其他配件', type: 'material', unit: '套', opening: '1000', cost: '6' },
    ],
    boms: [
      {
        itemId: 'A01',
        baseQty: '1',
        inhouse: '4',
        outside: '2',
        lines: [
          { itemId: 'L', qtyPerBase: '2' },
          { itemId: 'B', qtyPerBase: '1' },
        ],
      },
    ],
  });
  await page.goto('http://127.0.0.1:5177/');
  await page.getByText('库存管理 〉').first().click();
  await btn('AI 报价');
  await file(
    [
      ['客户', '型号', '数量', '目标单价', '税率'],
      ['星屿光学', 'A01', '100', '20', '0'],
    ],
    'csv',
  );
  await page
    .getByText(/1,600|1600/)
    .first()
    .waitFor();
  await page.getByText('3 项核对已完成', { exact: false }).first().waitFor();
  for (const amount of ['¥2,000.00', '¥1,600.00', '¥400.00', '20.00%'])
    await page.locator('.ew-stats').getByText(amount, { exact: true }).waitFor();
  await shot('eyewear');
  await page.locator('.psi-progress summary').filter({ hasText: '仓库助手' }).click();
  await page.getByText(/L 需 200 · 可用 240/).waitFor();
  await btn('调整条件');
  await page.getByLabel('含税单价（元）').first().waitFor();
  await page.goto('about:blank');
  const xy = ['X', 'Y'];
  await call('master', {
    items: [
      ...xy.map((itemId) => ({ ...item, itemId })),
      { itemId: 'M', name: 'M', type: 'material', unit: '片', opening: '0', cost: '1', pack: '10' },
    ],
    boms: xy.map((itemId) => ({
      itemId,
      baseQty: '1',
      inhouse: '0',
      outside: '1',
      lines: [{ itemId: 'M', qtyPerBase: '1' }],
    })),
  });
  const proposalX = await call('draft_lines', {
    lines: xy.map((itemId) => ({
      itemId,
      kind: 'quote',
      qty: '1',
      price: '50',
      partner: '甲',
      taxPct: '0',
    })),
  });
  const saleX = await call('convert', {
    refs: (await call('submit', { refs: proposalX.records })).records,
  });
  for (const row of saleX.records) await call('handoff', { ...row, itemId: 'M' });
  await page.goto('http://127.0.0.1:5177/');
  await page.getByText('采购管理 〉').first().click();
  await page
    .getByText(/M · 10/)
    .first()
    .waitFor();
  if ((await page.getByText(/M · 10/).count()) !== 1) throw Error('共用物料应只有一个整包采购建议');
  await shot('shared-material');
  await page.getByText(/M · 10/).click();
  const buyField = page.getByLabel('数量', { exact: true }).first();
  if ((await buyField.inputValue()) !== '10') throw Error('合并补料未带入正确数量');

  console.log('A4 EYEWEAR → A5 SHARED MATERIAL PASS');

  // 两种计价方法均从空账套过账，并直接核对财务端导出的报表和加工商对账单。
  for (const method of ['moving_weighted_avg', 'fifo']) {
    await page.goto('about:blank');
    a.tenantId = 'shrinkage-' + method;
    await call('policy', { method, deductible: true });
    await call('master', {
      items: [item, { ...item, itemId: 'B', type: 'material', cost: '1', opening: '10' }],
      boms: [
        {
          itemId: 'A',
          baseQty: '1',
          inhouse: '0',
          outside: '1',
          lines: [{ itemId: 'B', qtyPerBase: '1' }],
        },
      ],
    });
    const order = await confirmedOrder('sale', '10', '50', '0');
    const assembly = await call('assemble', { ...order, qty: '10', processor: '外协' });
    await call('cancel', ref(assembly));
    const reason = '盘点核对';
    const count = await call('count', { itemId: 'A', counted: '5', reason });
    await call('adjust', ref(await call('submit', ref(count))));
    const docs = (await call('books', {})).books.postings;
    const stock = (kind) => docs.find((d) => d.kind === kind).stock;
    await call('fee_adjust', { original: stock('assembly'), reason, delta: '1000' });
    await call('reverse', { original: stock('adjust'), reason });
    await financePage();
    await statement('subcontractor', '外协', '20.00');
    await btn('经营报表');
    const exports = page.getByRole('button', { name: '导出 Excel', exact: true });
    await readDownload(exports.nth(0), [
      ['销售成本', '0.00'],
      ['经营毛利', '0.00'],
      ['经营净利', '0.00'],
    ]);
    await readDownload(exports.nth(2), [
      ['存货结存成本', '30.00'],
      ['应付余额', '20.00'],
    ]);
    await shot('shrinkage-' + method);
    console.log('A8 SHRINKAGE → FEE → REVERSAL PASS', method);
  }
  await page.goto('about:blank');
  a.tenantId = factory.tenantId;
  // 以真实预占结算生成平台损耗。只使用临时身份库，不请求模型。
  if (!live) {
    page = opsPage;
    await page.bringToFront();
    await btn('返回公司列表');
    const post = async (path, body, token = internalToken, method = 'POST') => {
      const reply = await fetch('http://127.0.0.1:' + port + path, {
        method,
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify(body),
      });
      if (!reply.ok) throw Error(path + ' ' + reply.status);
      return reply.json();
    };
    await post(
      '/ops/v1/models',
      {
        id: 'billing-test',
        displayName: '结算测试',
        kind: 'text',
        provider: 'deepseek',
        upstreamModel: 'test',
        apiKey: randomUUID(),
        baseUrl: 'https://example.org',
        enabled: true,
        rounding: 'ceil',
        prices: { token_in: '1', token_out: '1', token_cached: '1' },
      },
      opsToken,
      'PUT',
    );
    const hold = {
      tenantId: factory.tenantId,
      userId: factory.userId,
      modelId: 'billing-test',
      budgetRef: randomUUID(),
      requestId: randomUUID(),
    };
    await post('/internal/v1/credits/reserve', { ...hold, usage: { token_in: 1 } });
    const loss = await post('/internal/v1/credits/settle', { ...hold, usage: { token_in: 10011 } });
    if (loss.loss !== '11') throw Error('平台损耗金额错误');
    await page
      .getByRole('row')
      .filter({ hasText: '天光眼镜' })
      .getByRole('button', { name: '管理' })
      .click();
    await page.getByText(/平台累计承担 11 积分/).waitFor();
    await shot('loss-alert');
    await btn('返回公司列表');
    await page.getByText(/平台损耗 11 积分/).waitFor();
    console.log('A6 SETTLEMENT → OPS ALERT PASS');
  }
  if (errors.length) throw errors[0];
  if (elapsed >= 50) throw Error('改价到下一动画帧超过 50ms');
  console.log('UI PASS');
  if (live)
    await verifyLive({
      port,
      ops: opsToken,
      account,
      password,
      profiles: [factory, trade],
      industryPack,
      live,
      pool,
    });
} finally {
  await browser.close();
  for (const s of servers) s.close();
  await Promise.all([biz.end(), pool.end()]);
  try {
    await admin.query('drop schema if exists ' + schema + ' cascade');
    await admin.query('drop schema if exists ' + role + ' cascade');
    await admin.query('drop role if exists ' + role);
  } finally {
    await admin.end();
  }
}

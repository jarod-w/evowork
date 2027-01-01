import { attachmentOptions, dropQuote } from './mvp-drop.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { arch, platform, tmpdir } from 'node:os';
import { randomUUID, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { liveAdapter } from './mvp-deepseek.mjs';
import { kernelProvenanceProblem } from './kernel-provenance.mjs';
const root = resolve(import.meta.dirname, '..');
const binary =
  process.env.EVOWORK_APP_SERVER ??
  join(
    root,
    'build/kernel',
    (platform() === 'darwin' ? 'mac' : platform()) + '-' + arch(),
    'codex-app-server',
  );
assert.equal(kernelProvenanceProblem(binary, root), null);
const require = createRequire(join(root, 'services/identity/package.json'));
const { Pool } = require('pg'),
  { TOTP, Secret } = require('otpauth');
const connectionString = process.env.EVOWORK_TEST_PG;
assert(
  connectionString &&
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(connectionString).hostname),
);
const live = process.argv.includes('--live-deepseek') ? await liveAdapter(12) : undefined;
const home = await mkdtemp(join(tmpdir(), 'ew-kernel-'));
const schema = 'kernel_' + randomBytes(8).toString('hex'),
  role = 'b' + schema;
const rootDb = new Pool({ connectionString }),
  pool = new Pool({ connectionString, options: '-c search_path=' + schema }),
  biz = new Pool({ connectionString, options: '-c role=' + role + ' -c search_path=' + role });
const servers = [];
async function listen(s) {
  servers.push(s);
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  return 'http://127.0.0.1:' + s.address().port;
}
async function wait(predicate, label) {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw Error('验收超时 ' + label);
}
try {
  const outfile = join(home, 'api.cjs');
  await build({
    stdin: {
      resolveDir: root,
      contents: `
 export {createIngest,createRuntimeProbe} from './services/ingest/src/index.ts';
 export {createAttachmentTextHost} from './apps/desktop/src/main/attachment-text-host.ts';
 export {attachmentFromOutcome} from './apps/desktop/src/main/attachment-view.ts';
 export {createAdapter,createSpawnLauncher,BUILTIN_SCENARIOS} from './services/kernel-adapter/src/index.ts';
 export {openStore} from './services/store/src/index.ts';
 export {createRendererActions} from './apps/desktop/src/main/renderer-bridge.ts';
 export {createTaskEnvironments} from './apps/desktop/src/main/task-environments.ts';
 export {businessLedgerHost} from './apps/desktop/src/main/business-ledger-host.ts';
 export {enterpriseServer} from './services/identity/src/enterprise/server.ts';
 export {generateCodeVerifier,codeChallengeS256} from './packages/account/src/index.ts';
 export {hubServer,identityReader} from './services/business-hub/src/server.ts';
 export {migrate} from './services/business-hub/src/index.ts';
 export {industryPack,grantedIndustrySkills} from './services/industrial-runtime/src/index.ts';
 export {forwardHosted} from './services/gateway/src/forward.ts';
 export {billingCallKey,meteredBody} from './services/gateway/src/budget-ref.ts';
 `,
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'error',
  });
  const api = require(outfile);
  await rootDb.query(
    'create schema ' +
      schema +
      ';create role ' +
      role +
      ' nologin nosuperuser nobypassrls;create schema ' +
      role +
      ' authorization ' +
      role,
  );
  await api.migrate(biz);
  const otp = new TOTP({ secret: new Secret({ size: 20 }) }),
    password = randomUUID() + 'Qa1!',
    email = 'ops@example.org',
    account = 'qa@example.org',
    messages = [],
    internalToken = randomUUID();
  let stage = 0;
  const model = 'deepseek-flash';
  async function modelFetch(url, init) {
    const input = JSON.parse(init.body);
    const tools = input.tools?.map((t) => t.function.name) ?? [];
    console.log(
      'Agent tools',
      tools.filter((n) => /quote|quotation/.test(n)),
    );
    if (live) return live.modelFetch(url, init);
    const op = tools.length > 0 && ['calc_quote', 'draft_quotation'][stage++];
    const name = op && tools.find((n) => n.endsWith(op));
    if (op && !name) throw Error('未发现报价工具');
    const delta = op
      ? {
          tool_calls: [
            {
              index: 0,
              id: 'call_' + stage,
              type: 'function',
              function: {
                name,
                arguments: JSON.stringify({
                  itemId: 'A01',
                  partner: '星屿光学',
                  qty: '100',
                  price: '20',
                  taxPct: '0',
                }),
              },
            },
          ],
        }
      : { content: '已存为草稿' };
    return new Response(
      'data: ' +
        JSON.stringify({
          id: 'test',
          choices: [{ index: 0, delta, finish_reason: op ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 42, completion_tokens: 23 },
        }) +
        '\n\ndata: [DONE]\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  }
  const origin = await listen(
    await api.enterpriseServer({
      modelFetch,
      pool,
      master: randomBytes(32),
      internalToken,
      operator: { email, password, secret: otp.secret.base32 },
      mailer: { send: (m) => messages.push(m) },
      consoleOrigin: 'https://console.example.org',
      businessHubUrl: 'https://biz.example.org',
    }),
  );
  const hub = await listen(
    api.hubServer(biz, api.identityReader(origin, internalToken), 'https://console.example.org'),
  );
  const call = async (path, jwt = '', body, method = body ? 'POST' : 'GET') => {
    const res = await fetch((path.startsWith('/biz/') ? hub : origin) + path, {
      method,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + jwt },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    if (!res.ok) throw Error(path + ' ' + res.status + ' ' + (data.error?.message ?? data.error));
    return data;
  };
  const ops = (await call('/ops/v1/login', '', { email, password, otp: otp.generate() }))
    .accessToken;
  await call(
    '/ops/v1/models',
    ops,
    {
      id: model,
      provider: 'deepseek',
      kind: 'text',
      upstreamModel: model,
      displayName: '验收模型',
      baseUrl: live ? 'https://api.deepseek.com' : 'https://1.1.1.1/v1/chat/completions',
      apiKey: randomUUID(),
      rounding: 'ceil',
      prices: { token_in: '1', token_cached: '1', token_out: '1' },
      enabled: true,
    },
    'PUT',
  );
  for (const industry of ['industry.eyewear-mfg', 'industry.general-psi']) {
    stage = 0;
    const { id: tenantId } = await call('/ops/v1/companies', ops, {
      name: industry,
      seats: 5,
      email: account,
      industry,
      psi: true,
    });
    await call('/auth/v1/activate', '', { password, token: messages.at(-1).token });
    await call('/ops/v1/companies/' + tenantId + '/credits', ops, {
      type: 'topup',
      refNo: 'qa-' + tenantId,
      amount: 1000000,
    });
    const verifier = api.generateCodeVerifier(),
      redirect_uri = 'http://127.0.0.1:4000/callback';
    const { code } = await call('/auth/v1/login', '', {
      tenantId,
      email: account,
      password,
      code_challenge: api.codeChallengeS256(verifier),
      redirect_uri,
    });
    const jwt = (
      await call('/v1/oauth/token', '', {
        code,
        device_id: 'browser',
        redirect_uri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      })
    ).accessToken;
    const profile = await call('/tenant/v1/me', jwt);
    const pack = api.industryPack(profile.industryCode);
    assert.equal(pack.id, industry);
    const skill = api.grantedIndustrySkills(profile)[0];
    assert.equal(
      skill,
      industry === 'industry.eyewear-mfg' ? 'psi-sales-quote' : 'psi-trade-quote',
    );
    const item = {
      itemId: 'A01',
      name: '演示商品',
      unit: pack.glossary.defaultUnit,
      category: '成品',
      type: 'sku',
      cost: '8',
      opening: '200',
    };
    const command = (op, input) =>
      call('/biz/v1/ledger', jwt, { op, input, source: 'ui', key: randomUUID() });
    await command(
      'master',
      industry === 'industry.eyewear-mfg'
        ? {
            items: [
              item,
              {
                itemId: 'L',
                type: 'material',
                unit: '片',
                category: '镜片',
                name: '镜片',
                cost: '2',
                opening: '240',
              },
            ],
            boms: [
              {
                itemId: 'A01',
                baseQty: '1',
                inhouse: '4',
                outside: '2',
                lines: [{ itemId: 'L', qtyPerBase: '2' }],
              },
            ],
          }
        : { items: [item] },
    );
    await call('/tenant/v1/budget', jwt, { monthly: null, task: 1, warning: null }, 'PUT');
    const replies = [],
      events = [],
      budgetRef = randomUUID(),
      token = randomUUID();
    const ledger = api.businessLedgerHost(
      () => ({ origin: 'https://biz.example.org', jwt }),
      (r) => replies.push(r),
      (_, init) => fetch(hub + '/biz/v1/ledger', init),
    );
    await ledger.start();
    let paused = false;
    const gateway = await listen(
      createServer(async (req, res) => {
        try {
          if (
            req.headers.authorization !== 'Bearer ' + token ||
            req.method !== 'POST' ||
            req.url !== '/v1/responses'
          ) {
            res.writeHead(403).end();
            return;
          }
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const raw = Buffer.concat(chunks).toString();
          const data = JSON.parse(raw);
          data.model = model;
          const outgoing = api.meteredBody(JSON.stringify(data), budgetRef);

          if (data.tools && paused) assert(raw.replace(/\s/g, '').includes('星屿光学'));
          const result = await api.forwardHosted({
            accessJwt: jwt,
            upstreamBaseUrl: origin,
            body: outgoing,
            budgetRef,
            billingApp: 'psi.sales-quote',
            callKey: api.billingCallKey(req.headers, budgetRef, outgoing),
          });
          console.log('Quota HTTP', result.status);
          if (result.status === 402) paused = true;
          res.writeHead(result.status, { 'content-type': result.contentType });
          if (result.body) for await (const buf of result.body) res.write(buf);
          res.end();
        } catch (e) {
          console.error(e.name);
          res.end();
        }
      }),
    );
    const kernelHome = join(home, industry);
    await mkdir(join(kernelHome, 'startup'), { recursive: true });
    const template = (await readFile(join(root, 'config/config.toml.template'), 'utf8'))
      .replace('http://127.0.0.1:8787/v1', gateway + '/v1')
      .replace('memories = true', 'memories = false');
    await writeFile(
      join(kernelHome, 'config.toml'),
      template +
        '\n[mcp_servers.business_ledger]\ncommand = ' +
        JSON.stringify(process.execPath) +
        '\nargs = [' +
        JSON.stringify(join(root, 'plugins/connectors/business-ledger-mcp/server.mjs')) +
        ']\nenv_vars = ["EVOWORK_LEDGER_ENDPOINT","EVOWORK_LEDGER_TOKEN"]\nenabled = true\n',
    );
    const store = api.openStore({ path: join(kernelHome, 'store.sqlite') });
    const instructions = await readFile(join(root, 'plugins/skills', skill, 'SKILL.md'), 'utf8');
    const start = () =>
      api.createAdapter({
        store,
        askApproval: async ({ mcpToolCall: m }) => ({
          decision:
            m?.server === 'business_ledger' && ['calc_quote', 'draft_quotation'].includes(m.tool)
              ? 'accept'
              : 'decline',
        }),
        scenarios: api.BUILTIN_SCENARIOS.map((s) => ({ ...s, model })),
        sessionOptions: {
          launcher: api.createSpawnLauncher({
            appServerPath: binary,
            kernelHome,
            extraEnv: { EVOWORK_GATEWAY_TOKEN: token, ...ledger.environment },
          }),
          clientInfo: { name: 'ew-qa', version: '0.0.0' },
        },
        readInstructions: () =>
          instructions +
          '。只使用 business_ledger 的 calc_quote 和 draft_quotation，不调用其他工具。',
        onUiEvent: (e) => {
          events.push(e);
          if (e.type === 'turn-completed') console.log('Turn', e.status);
        },
      });
    let adapter = start(),
      desktop;
    const attachments = attachmentOptions(api, kernelHome);
    const actions = () =>
      api.createRendererActions({
        ...attachments,
        adapter,
        store,
        appName: 'EvoWork',
        appVersion: '0.0.0',
        environments: api.createTaskEnvironments({
          store,
          home: kernelHome,
          dataDir: kernelHome,
          projectRoot: () => undefined,
        }),
      });
    try {
      await adapter.start();
      desktop = await dropQuote({
        actions,
        command,
        profile,
        model,
        image: industry === 'industry.eyewear-mfg' && process.argv.includes('--with-ocr'),
      });
      const { first } = desktop;
      const completed = () =>
        events.some((e) => e.type === 'turn-completed' && e.threadId === first.threadId);
      await wait(completed, '等待预算暂停');
      assert(paused);
      await call('/tenant/v1/budget/requests', jwt, { budgetRef, credits: 500000 });
      const [cap] = (await call('/tenant/v1/overview', jwt)).budgetRequests;
      await call('/tenant/v1/budget/requests/' + cap.id + '/approve', jwt, {});
      await adapter.stop();
      adapter = start();
      await adapter.start();
      events.length = 0;
      const approved = (await call('/tenant/v1/me', jwt)).pauses.find(
        (p) => p.budget_ref === budgetRef,
      );
      await desktop.resume(approved);
      await wait(completed, '等待智能草稿');
      assert(
        replies.some((r) => r.calculation?.canSubmit),
        '缺核价回填',
      );
      const drafts = (await command('snapshot', { app: 'psi.sales-quote' })).data.docs.filter(
        (d) => d.kind === 'quote',
      );
      assert.equal(drafts.length, 1);
      assert.equal(drafts[0].status, 'draft');
      assert.equal(drafts[0].qty, '100');
      assert.equal(drafts[0].partner, '星屿光学');
      assert(replies.some((r) => r.recordId === drafts[0].id));
      assert.equal(
        events.find((e) => e.type === 'turn-completed' && e.threadId === first.threadId)?.status,
        'completed',
      );
      const charges = (await call('/tenant/v1/billing/detail', jwt)).charges.filter(
        (c) => c.budget_ref === budgetRef,
      );
      assert(
        charges.length > 0 &&
          charges.every((c) => c.app_id === 'psi.sales-quote' && c.step_label === 'topup_resume'),
      );
      await desktop.verify(replies);
      console.log('KERNEL PASS', industry, skill, live ? 'live' : 'fixture');
    } finally {
      await desktop?.close();
      await adapter.stop();
      store.close();
      ledger.close();
    }
  }
} finally {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  await pool.end();
  await biz.end();
  await rootDb.query(
    'drop schema if exists ' +
      role +
      ' cascade;drop schema if exists ' +
      schema +
      ' cascade;drop role if exists ' +
      role,
  );
  await rootDb.end();
  await rm(home, { recursive: true, force: true, maxRetries: 5 });
}

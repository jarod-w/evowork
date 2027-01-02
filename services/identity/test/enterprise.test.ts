import { transaction } from '../src/enterprise/db.js';
import { receiptUsage } from '../src/enterprise/receipts.js';
import { releaseExpired, reconcileUnknown } from '../src/enterprise/reconcile.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Pool } from 'pg';
import { TOTP, Secret } from 'otpauth';
import { it, expect, vi } from 'vitest';
import { generateCodeVerifier, codeChallengeS256, verifyPolicyPack } from '@evowork/account';
import { memoryMailer, isTokenMail } from '../src/mailer.js';
import { enterpriseServer } from '../src/enterprise/server.js';

it.skipIf(!process.env.EVOWORK_TEST_PG)(
  'PostgreSQL · A1/A2 公司与授权隔离、A6 并发预占、追加与幂等结算',
  async () => {
    const schema = 'phase1a_' + randomBytes(8).toString('hex');
    const connectionString = process.env.EVOWORK_TEST_PG!;
    const admin = new Pool({ connectionString });
    await admin.query('CREATE SCHEMA ' + schema);
    const pool = new Pool({ connectionString, options: '-c search_path=' + schema, max: 20 });
    const mailer = memoryMailer();
    const otp = new TOTP({ secret: new Secret({ size: 20 }) });
    const password = 'TestOnly!' + randomUUID();
    const operator = { email: 'ops@example.com', password, secret: otp.secret.base32 };
    const internalToken = randomUUID();
    const consoleOrigin = 'https://console.example.com';
    let upstreamCalls = 0;
    const server = await enterpriseServer({
      modelFetch: async (_url, init) => {
        upstreamCalls++;
        expect(String(init?.body)).not.toContain('private-thread');
        return new Response(
          JSON.stringify({
            usage: {
              input_tokens: 9,
              input_tokens_details: { cached_tokens: 3 },
              output_tokens: 1,
            },
          }),
          { headers: { 'Content-Type': 'application/json' } },
        );
      },
      pool,
      master: randomBytes(32),
      internalToken,
      operator,
      mailer,
      consoleOrigin,
      businessHubUrl: 'https://biz.example.com',
    });
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error();
      const call = async (
        path: string,
        jwt = '',
        body?: unknown,
        expected = 200,
        method = body ? 'POST' : 'GET',
      ) => {
        const res = await fetch('http://127.0.0.1:' + addr.port + path, {
          method,
          headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + jwt },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const data = JSON.parse(await res.text());
        expect(res.status, path + ' ' + JSON.stringify(data?.error ?? data?.reason)).toBe(expected);
        return data;
      };
      const activate = async () => {
        const msg = mailer.sent.at(-1)!;
        if (!isTokenMail(msg)) throw new Error();
        await call('/auth/v1/activate', '', { password, token: msg.token });
      };
      const login = async (tenantId: string, email: string, consoleMode = false) => {
        const verifier = generateCodeVerifier();
        const redirect_uri = consoleMode
          ? consoleOrigin + '/callback'
          : 'http://127.0.0.1:4000/callback';
        const { code } = await call('/auth/v1/login', '', {
          tenantId,
          email,
          password,
          code_challenge: codeChallengeS256(verifier),
          redirect_uri,
        });
        const exchange = {
          code,
          device_id: 'browser',
          redirect_uri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        };
        const data = await call('/v1/oauth/token', '', exchange);
        await call('/v1/oauth/token', '', exchange, 401);
        return data.accessToken;
      };
      const opsLogin = { email: operator.email, password, otp: otp.generate() };
      const ops = (await call('/ops/v1/login', '', opsLogin)).accessToken;
      await call('/ops/v1/login', '', opsLogin, 401);
      await call('/biz/v1/items', ops, undefined, 403);
      const email = 'admin@example.com';
      const p = { name: '镜业', seats: 5, email, industry: 'industry.eyewear-mfg', psi: true };
      const { id: t } = await call('/ops/v1/companies', ops, p);
      await activate();
      const { id: t2 } = await call('/ops/v1/companies', ops, {
        ...p,
        name: '光学',
        industry: 'industry.general-psi',
      });
      await activate();
      const account = await login(t, email, true);
      const second = await login(t2, email, true);
      const overview = '/tenant/v1/overview';
      const settings = {
        version: (await call('/tenant/v1/me', account)).authz_version,
        margin: 19,
        increase: 4,
        loss: 1,
        risk: 20,
      };
      await call('/tenant/v1/redlines', account, settings);
      await call('/tenant/v1/redlines', account, settings, 409);
      expect((await call(overview, account)).company.redlines.margin).toBe(19);
      if (process.env.EVOWORK_TEST_BUSINESS_PG) {
        const { hubServer, identityReader } = await import('../../business-hub/src/server.js');
        const { migrate } = await import('../../business-hub/src/schema.js');
        const role = 'biz_' + randomBytes(8).toString('hex');
        const pg = new Pool({ connectionString: process.env.EVOWORK_TEST_BUSINESS_PG });
        await pg.query('create role ' + role + ' nologin nosuperuser nobypassrls');
        await pg.query('create schema ' + role + ' authorization ' + role);
        const business = new Pool({
          connectionString: process.env.EVOWORK_TEST_BUSINESS_PG,
          options: '-c role=' + role + ' -c search_path=' + role,
        });
        const hub = hubServer(
          business,
          identityReader('http://127.0.0.1:' + addr.port, internalToken),
        );
        try {
          await migrate(business);
          hub.listen(0, '127.0.0.1');
          await once(hub, 'listening');
          const address = hub.address();
          if (!address || typeof address === 'string') throw new Error();
          const biz = async (
            jwt: string,
            status: number,
            op = 'snapshot',
            input: unknown = { app: 'psi.inventory' },
          ) => {
            const res = await fetch('http://127.0.0.1:' + address.port + '/biz/v1/ledger', {
              method: 'POST',
              headers: { authorization: 'Bearer ' + jwt },
              body: JSON.stringify({ source: 'ui', op, input, key: randomUUID() }),
            });
            expect(res.status).toBe(status);
            return res.json() as Promise<{ data: { items: unknown[]; rules: { floor: string } } }>;
          };
          await biz(ops, 403);
          await biz(account, 400, 'snapshot', { app: 'psi.inventory', tenantId: t2 });
          await biz(account, 200, 'master', {
            items: [{ itemId: 'A', name: '成品', type: 'sku', unit: '副' }],
          });
          expect((await biz(account, 200)).data).toMatchObject({
            items: [{ id: 'A' }],
            rules: { floor: '19', industry: 'industry.eyewear-mfg' },
          });
          expect((await biz(second, 200)).data).toMatchObject({
            items: [],
            rules: { industry: 'industry.general-psi' },
          });
          const owner = await call('/tenant/v1/me', account);
          const rights = '/internal/v1/authz/' + t + '/' + owner.userId;
          const version = '?cachedVersion=' + owner.authz_version;
          const validate = rights + version + '&device=browser';
          expect(await call(validate, internalToken)).toEqual({
            unchanged: true,
            tenantId: t,
            userId: owner.userId,
            authz_version: owner.authz_version,
          });
          await call(rights + version + '&device=unknown', internalToken, undefined, 404);
          const path = '/ops/v1/companies/' + t + '/status';
          await call(path, ops, { status: 'suspended' }, 200, 'PATCH');
          await biz(account, 403);
          await biz(account, 403, 'master', {
            items: [{ itemId: 'B', name: '停用期间禁止写入', type: 'sku', unit: '副' }],
          });
          expect((await biz(second, 200)).data.items).toEqual([]);
          await call(path, ops, { status: 'active' }, 200, 'PATCH');
          const restored = await call(validate, internalToken);
          expect(restored.authz_version).toBeGreaterThan(owner.authz_version);
          expect(restored.companyStatus).toBe('active');
          expect((await biz(account, 200)).data.items).toMatchObject([{ id: 'A' }]);
        } finally {
          hub.close();
          await business.end();
          await pg.query('drop schema ' + role + ' cascade');
          await pg.query('drop role ' + role);
          await pg.end();
        }
      }
      const payment = { type: 'topup', refNo: 'bank-1', amount: 10000 };
      for (let i = 0; i < 2; i++) await call('/ops/v1/companies/' + t + '/credits', ops, payment);
      expect((await call(overview, account)).company.available).toBe('10000');
      expect((await call(overview, second)).company.available).toBe('0');
      await call('/tenant/v1/conversations/search', account, {}, 403);
      const state = () => call('/tenant/v1/governance', account);
      const g = await state();
      expect(g.devices.length).toBeGreaterThan(0);
      await call('/tenant/v1/backup', account, {});
      const snapshot = (await state()).backups[0];
      await call('/tenant/v1/restore', second, { id: snapshot.id }, 404);
      const policy = {
        version: g.version,
        settings: { ...g.settings, switches: { ...g.settings.switches, cloud: true } },
      };
      await call('/tenant/v1/policy', account, policy);
      await call('/tenant/v1/policy', account, policy, 409);
      await call('/tenant/v1/restore', account, { id: snapshot.id });
      expect((await state()).settings).toEqual(g.settings);
      await call('/tenant/v1/external', account, {
        partner: '审计服务商',
        scope: '配置复核',
        expires: new Date(Date.now() + 60000).toISOString(),
      });
      const externalGrant = (await state()).external[0];
      await call('/tenant/v1/external/revoke', second, { id: externalGrant.id }, 409);
      await call('/tenant/v1/external/revoke', account, { id: externalGrant.id });
      expect((await state()).external[0].status).toBe('已收回');
      expect((await call('/tenant/v1/billing/detail', account)).ledger[0].ref_no).toBe('bank-1');
      expect((await call('/tenant/v1/audit', account)).events.length).toBeGreaterThan(0);
      const manage = '/ops/v1/governance';
      await call(
        manage,
        ops,
        { action: 'channel', name: '区域', region: '华东', contact: '联系人', enabled: true },
        200,
        'PUT',
      );
      const ch = (await call(manage, ops)).channels[0];
      await call(manage, ops, { action: 'assign', channel: ch.id, company: t }, 200, 'PUT');
      expect(
        (await call('/ops/v1/overview', ops)).ranking.find((r: { id: string }) => r.id === t)
          .channel,
      ).toBe('区域');
      expect(JSON.stringify((await call(manage, ops)).events)).not.toContain(password);
      const spaces = await call('/auth/v1/login', '', { email, password });
      expect(spaces.spaces).toHaveLength(3);
      const mobileVerifier = generateCodeVerifier();
      const mobileLogin = {
        email,
        password,
        tenantId: spaces.spaces.find((s: { kind: string }) => s.kind === 'personal').id,
        device_id: 'mob_0123456789abcdef',
        redirect_uri: 'evowork-mobile://oauth/callback',
        code_challenge: codeChallengeS256(mobileVerifier),
      };
      const mobileCode = await call('/auth/v1/login', '', mobileLogin);
      const mobileTokens = await call('/v1/oauth/token', '', {
        grant_type: 'authorization_code',
        code: mobileCode.code,
        device_id: mobileLogin.device_id,
        redirect_uri: mobileLogin.redirect_uri,
        code_verifier: mobileVerifier,
      });
      expect(mobileTokens.accessToken).toBeTruthy();
      await call('/v1/oauth/token', '', {
        grant_type: 'revoke',
        refresh_token: mobileTokens.refreshToken,
      });
      for (const change of [
        { tenantId: t },
        { redirect_uri: mobileLogin.redirect_uri + '/extra' },
        { device_id: 'browser' },
      ]) {
        await call('/auth/v1/login', '', { ...mobileLogin, ...change }, 403);
      }
      const personal = await login(
        spaces.spaces.find((s: { kind: string }) => s.kind === 'personal').id,
        email,
      );
      await call(overview, personal, undefined, 403);
      await call('/ops/v1/models', ops, { personalFree: 100 }, 200, 'PUT');
      expect((await call('/v1/quota', personal)).available).toBe('100');
      const self = async (action: string, fields: Record<string, unknown> = {}, expected = 200) =>
        call('/auth/v1/account', '', { session: sessionId, action, ...fields }, expected);
      const sessionId = (await call('/auth/v1/login', '', { email, password, account: true }))
        .session;
      expect((await self('read')).available).toBe('100');
      expect((await self('alerts', { enabled: false })).alerts).toBe(false);
      await self('close', { email, password }, 409);
      await self('revoke', {
        tenant: spaces.spaces.find((s: { kind: string }) => s.kind === 'personal').id,
        device: 'browser',
      });
      await call('/v1/quota', personal, undefined, 401);
      await self('logout');
      await self('read', {}, 401);
      const employee = {
        email: 'sales@example.com',
        position: 'sales',
        departmentId: null,
        seat: true,
        role: 'member',
        dataScope: 'self',
        status: 'active',
        monthlyCap: null,
      };
      await call('/tenant/v1/members', account, employee);
      await activate();
      const sales = await login(t, employee.email);
      for (let i = 0; i < 4; i++)
        await call(
          '/tenant/v1/members',
          account,
          { ...employee, email: i + '@example.com' },
          i === 3 ? 409 : 200,
        );
      expect((await call(overview, account)).members).toHaveLength(5);
      await call(overview, sales, undefined, 403);
      const me = await call('/tenant/v1/me', sales);
      const authz = '/internal/v1/authz/' + t + '/' + me.userId;
      await call(authz, sales, undefined, 403);
      await call(authz + '?directory=1', sales, undefined, 403);
      expect((await call(authz + '?directory=1', internalToken)).memberNames).toEqual({
        [me.userId]: 'sales',
      });
      expect(await call(authz, internalToken)).not.toHaveProperty('memberNames');
      expect((await call(authz, internalToken)).grantedApps).toEqual([
        { appId: 'psi.sales-quote', level: 'operate' },
        { appId: 'psi.inventory', level: 'view' },
      ]);
      // 个人例外优先于部门，撤销两层后回到岗位模板。跨公司不能引用相同的部门 ID。
      const departments = '/tenant/v1/departments';
      const dept = { name: '销售部', parentId: null, type: 'dept', leadUserId: null };
      await call(departments, account, dept);
      const departmentId = (await call(departments, account))[0].id;
      await call(
        departments + '/' + departmentId,
        account,
        { ...dept, parentId: departmentId },
        409,
        'PUT',
      );
      await call('/tenant/v1/members', second, { ...employee, departmentId }, 403);
      await call(
        '/tenant/v1/members/' + me.userId,
        account,
        { ...employee, departmentId },
        200,
        'PUT',
      );
      const apply = async (scope: string, target: string, level: string) => {
        const body = { scope, target, level, appId: 'psi.inventory' };
        const { revision } = await call('/tenant/v1/grants/preview', account, body);
        await call('/tenant/v1/grants', account, { ...body, revision });
        return (await call(authz, internalToken)).grantedApps;
      };
      expect(await apply('department', departmentId, 'deny')).toHaveLength(1);
      expect(await apply('user', me.userId, 'operate')).toContainEqual({
        appId: 'psi.inventory',
        level: 'operate',
      });
      expect(await apply('user', me.userId, 'inherit')).toHaveLength(1);
      expect(await apply('department', departmentId, 'inherit')).toContainEqual({
        appId: 'psi.inventory',
        level: 'view',
      });
      const statusPath = '/ops/v1/companies/' + t + '/status';
      await call(statusPath, ops, { status: 'readonly' }, 200, 'PATCH');
      await call(
        '/tenant/v1/access-requests',
        sales,
        { appId: 'psi.purchase', level: 'view' },
        403,
      );
      await call(statusPath, ops, { status: 'active' }, 200, 'PATCH');
      const { pack } = await call('/v1/policy-pack', sales);
      const jwks = await call('/v1/jwks');
      expect(verifyPolicyPack(pack, { jwk: jwks.keys[0] }).ok).toBe(true);
      await call('/tenant/v1/access-requests', sales, { appId: 'psi.purchase', level: 'view' });
      const requestState = async () => (await call('/tenant/v1/me', sales)).accessRequests;
      expect(await requestState()).toContainEqual({ app_id: 'psi.purchase', status: 'pending' });
      const rejected = (await call(overview, account)).accessRequests[0];
      await call('/tenant/v1/access-requests/' + rejected.id + '/reject', account, {});
      expect(await requestState()).toContainEqual({ app_id: 'psi.purchase', status: 'rejected' });
      await call('/tenant/v1/access-requests', sales, { appId: 'psi.purchase', level: 'view' });
      const request = (await call(overview, account)).accessRequests[0];
      await call('/tenant/v1/access-requests/' + request.id + '/approve', account, {});
      const grant = {
        scope: 'user',
        target: me.userId,
        appId: 'psi.purchase',
        level: 'deny',
        canViewCost: false,
      };
      const preview = await call('/tenant/v1/grants/preview', account, grant);
      expect((await call(authz, internalToken)).grantedApps).toHaveLength(3);
      await call('/tenant/v1/grants', account, { ...grant, revision: preview.revision });
      await call('/tenant/v1/grants', account, { ...grant, revision: preview.revision }, 409);
      expect((await call(authz, internalToken)).can_view_cost).toBe(false);
      expect((await call(authz, internalToken)).grantedApps).toHaveLength(2);
      await call(
        '/ops/v1/models',
        ops,
        {
          id: 'model',
          provider: 'openai',
          kind: 'text',
          upstreamModel: 'text',
          displayName: '企业模型',
          baseUrl: 'https://1.1.1.1',
          apiKey: randomUUID(),
          rounding: 'ceil',
          prices: { token_in: '1', token_out: '2', token_cached: '0' },
          enabled: true,
        },
        200,
        'PUT',
      );
      await call(
        '/tenant/v1/budget',
        account,
        { monthly: null, task: 10, warning: 50 },
        200,
        'PUT',
      );
      const apiKey = randomUUID();
      await call('/tenant/v1/models/connect', account, {
        model: 'model',
        endpoint: 'https://1.1.1.1',
        upstream: 'custom',
        apiKey,
      });
      const remote = (await call('/v1/evowork/models', account)).data[0];
      expect(remote).toMatchObject({ upstreamModel: 'custom', capabilities: { streaming: true } });
      expect(remote).not.toHaveProperty('apiKey');
      expect(remote).not.toHaveProperty('baseUrl');
      expect((await call('/v1/catalog', account)).data[0].upstreamModel).toBe('custom');
      expect((await call('/v1/catalog', second)).data[0].upstreamModel).toBe('text');
      expect(JSON.stringify(await state())).not.toContain(apiKey);
      expect(JSON.stringify(await call('/tenant/v1/audit', account))).not.toContain(apiKey);
      await call('/tenant/v1/models/disconnect', account, { model: 'model' });
      const modelCall = (caller = sales, maxOutput = 32, retry?: string) =>
        fetch('http://127.0.0.1:' + addr.port + '/v1/responses', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + caller,
            ...(retry ? { 'x-client-request-id': retry } : {}),
            'x-evowork-budget-ref': randomUUID(),
          },
          body: JSON.stringify({
            model: 'model',
            input: [],
            max_output_tokens: maxOutput,
            client_metadata: { thread: 'private-thread' },
            prompt_cache_key: 'private-thread',
          }),
        });
      expect((await modelCall()).status).toBe(402);
      expect(upstreamCalls).toBe(0);
      const budgetRef = randomUUID();
      const args = {
        tenantId: t,
        userId: me.userId,
        modelId: 'model',
        requestId: randomUUID(),
        budgetRef,
        usage: { token_in: 11 },
      };
      const credits = '/internal/v1/credits/';
      expect((await call(credits + 'reserve', internalToken, args, 402)).reason).toBe('task_cap');
      await call('/tenant/v1/budget/requests', sales, { budgetRef, credits: 10 });
      const decision = async () =>
        (await call('/tenant/v1/me', sales)).pauses.find(
          (p: { budget_ref: string }) => p.budget_ref === budgetRef,
        )?.decision;
      expect(await decision()).toBe('pending');
      await pool.query(
        "update budget_topup_requests set period_month='2000-01' where budget_ref=$1",
        [budgetRef],
      );
      await pool.query("update credit_pauses set period_month='2000-01' where budget_ref=$1", [
        budgetRef,
      ]);
      const rollover = (await call('/tenant/v1/me', sales)).pauses.find(
        (p: { budget_ref: string }) => p.budget_ref === budgetRef,
      );
      expect.soft(rollover).toMatchObject({ reason: 'task_cap', decision: null });
      expect((await call(overview, account)).budgetRequests).toHaveLength(0);
      await call('/tenant/v1/budget/requests', sales, { budgetRef, credits: 10 });
      await call('/tenant/v1/budget/requests', sales, { budgetRef, credits: 10 }, 409);
      const denied = (await call(overview, account)).budgetRequests[0];
      await call('/tenant/v1/budget/requests/' + denied.id + '/reject', account, {});
      expect(await decision()).toBe('rejected');
      await call('/tenant/v1/budget/requests', sales, { budgetRef, credits: 10 });
      const cap = (await call(overview, account)).budgetRequests[0];
      await call('/tenant/v1/budget/requests/' + cap.id + '/approve', account, {});
      expect(await decision()).toBe('approved');
      await call(credits + 'reserve', internalToken, args);
      await call(credits + 'unknown', internalToken, args);
      const lookupUsage = vi.fn(async (requestId: string) =>
        requestId === args.requestId
          ? receiptUsage(requestId, {
              requestId,
              provider: 'deepseek',
              usage: { prompt_tokens: 1, prompt_cache_hit_tokens: 0, completion_tokens: 0 },
            })
          : undefined,
      );
      await reconcileUnknown({ pool, lookupUsage });
      expect(lookupUsage).toHaveBeenCalledWith(args.requestId);
      expect(
        (
          await pool.query('select status from credit_reservations where request_id=$1', [
            args.requestId,
          ])
        ).rows[0].status,
      ).toBe('settled');
      await reconcileUnknown({ pool, lookupUsage });
      expect(lookupUsage).toHaveBeenCalledTimes(1);
      for (let i = 0; i < 2; i++)
        await call(credits + 'settle', internalToken, { ...args, usage: { token_in: 1 } });
      await call(
        '/tenant/v1/budget',
        account,
        { monthly: null, task: null, warning: null },
        200,
        'PUT',
      );
      await pool.query(
        'update memberships set monthly_credit_cap=5 where tenant_id=$1 and user_id=$2',
        [t, me.userId],
      );
      const setTask = (task: number | null) =>
        call('/tenant/v1/budget', account, { monthly: null, task, warning: null }, 200, 'PUT');
      await setTask(5);
      const both = randomUUID();
      expect(
        (
          await call(
            credits + 'reserve',
            internalToken,
            { ...args, budgetRef: both, requestId: randomUUID() },
            402,
          )
        ).reason,
      ).toBe('member_monthly');
      await call('/tenant/v1/budget/requests', sales, { budgetRef: both, credits: 100 });
      const path =
        '/tenant/v1/budget/requests/' + (await call(overview, account)).budgetRequests[0].id;
      expect
        .soft((await call(path + '/approve', account, {}, 409)).error.message)
        .toContain('单任务');
      await call(path + '/reject', account, {});
      await setTask(null);
      await pool.query(
        'update memberships set monthly_credit_cap=null where tenant_id=$1 and user_id=$2',
        [t, me.userId],
      );
      const charges = (await call('/tenant/v1/billing/detail', account)).charges;
      expect(charges).toContainEqual(
        expect.objectContaining({
          budget_ref: budgetRef,
          step_label: 'topup_resume',
          payer_user_id: me.userId,
        }),
      );
      // 模拟进程崩溃，finally 没机会把 held 转到 unknown。活跃请求不能被扫走。
      const crashLookup = vi.fn(async (_id: string) => ({ token_in: 1 }));
      for (const appId of ['psi.inventory', 'psi.purchase']) {
        const requestId = randomUUID();
        await call(credits + 'reserve', internalToken, { ...args, requestId, appId });
        await reconcileUnknown({ pool, lookupUsage: crashLookup });
        expect(crashLookup).not.toHaveBeenCalledWith(requestId);
        await pool.query(
          "update credit_reservations set expires_at=now()-interval '1 second' where request_id=$1",
          [requestId],
        );
        await transaction(pool, releaseExpired);
        await reconcileUnknown({
          pool,
          lookupUsage: async () => {
            throw Error('测试回查超时');
          },
        });
        await transaction(pool, releaseExpired);
        expect(
          (
            await pool.query('select status from credit_reservations where request_id=$1', [
              requestId,
            ])
          ).rows[0].status,
        ).toBe('unknown');
        await pool.query(
          "update credit_reservations set lookup_after=now()-interval '1 second' where request_id=$1",
          [requestId],
        );
        await Promise.all([
          reconcileUnknown({ pool, lookupUsage: crashLookup }),
          reconcileUnknown({ pool, lookupUsage: crashLookup }),
        ]);
        expect(crashLookup.mock.calls.filter((values) => values[0] === requestId)).toHaveLength(1);
        expect(
          (
            await pool.query('select status from credit_reservations where request_id=$1', [
              requestId,
            ])
          ).rows[0].status,
        ).toBe('settled');
      }
      expect(
        (await call('/tenant/v1/billing/detail', account)).charges
          .filter((c: { budget_ref: string }) => c.budget_ref === budgetRef)
          .map((c: { app_id: string }) => c.app_id),
      ).toEqual([null, 'psi.inventory', 'psi.purchase']);
      const unresolved = { ...args, requestId: randomUUID(), budgetRef: randomUUID() };
      await call(credits + 'reserve', internalToken, unresolved);
      await call(credits + 'unknown', internalToken, unresolved);
      await reconcileUnknown({ pool, lookupUsage });
      expect(lookupUsage).toHaveBeenCalledWith(unresolved.requestId);
      const holdStatus = async () =>
        (
          await pool.query('select status from credit_reservations where request_id=$1', [
            unresolved.requestId,
          ])
        ).rows[0].status;
      await transaction(pool, releaseExpired);
      expect(await holdStatus()).toBe('unknown');
      await pool.query(
        "update credit_reservations set expires_at=now()-interval '1 second' where request_id=$1",
        [unresolved.requestId],
      );
      await pool.query(
        "update credit_reservations set lookup_after=now()-interval '1 second' where request_id=$1",
        [unresolved.requestId],
      );
      await reconcileUnknown({ pool, lookupUsage });
      expect(await holdStatus()).toBe('released');
      for (const withLookup of [false, true]) {
        const stalled = { ...args, requestId: randomUUID(), budgetRef: randomUUID() };
        await call(credits + 'reserve', internalToken, stalled);
        await pool.query(
          "update credit_reservations set expires_at=now()-interval '2 hours' where request_id=$1",
          [stalled.requestId],
        );
        if (withLookup)
          await reconcileUnknown({
            pool,
            lookupUsage: async () => {
              throw Error('超时');
            },
          });
        else await transaction(pool, releaseExpired);
        expect
          .soft(
            (
              await pool.query('select status from credit_reservations where request_id=$1', [
                stalled.requestId,
              ])
            ).rows[0].status,
          )
          .toBe('released');
      }
      const retryId = randomUUID(),
        task = randomUUID();
      const replayCall = () =>
        fetch('http://127.0.0.1:' + addr.port + '/v1/responses', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + sales,
            'x-evowork-budget-ref': task,
            'idempotency-key': retryId,
          },
          body: JSON.stringify({ model: 'model', input: [], max_output_tokens: 32 }),
        });
      const attempts = await Promise.all([replayCall(), replayCall()]);
      expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await replayCall()).status).toBe(409);
      const modelResponse = attempts.find((r) => r.ok)!;
      expect(modelResponse.status).toBe(200);
      await modelResponse.text();
      expect(upstreamCalls).toBe(1);
      // 同一用户在个人空间使用相同模型，缓存计费与企业一致，余额及账单各自隔离。
      const personalId = spaces.spaces.find((s: { kind: string }) => s.kind === 'personal').id;
      const individual = await login(personalId, email);
      const personalRun = await modelCall(individual, 4, retryId);
      expect(personalRun.status).toBe(200);
      await personalRun.text();
      expect((await modelCall(individual, 4, retryId)).status).toBe(409);
      expect(upstreamCalls).toBe(2);
      expect(await call('/v1/quota', individual)).toMatchObject({ available: '92', reserved: '0' });
      expect(
        (
          await pool.query('select credits_used from credit_charge_records where tenant_id=$1', [
            personalId,
          ])
        ).rows,
      ).toEqual([{ credits_used: '8' }]);
      expect(
        (await call('/ops/v1/companies', ops)).companies.some(
          (row: { id: string }) => row.id === personalId,
        ),
      ).toBe(false);
      expect((await call(overview, account)).company.available).toBe('9989');
      const requests = Array.from({ length: 20 }, () => ({
        ...args,
        requestId: randomUUID(),
        budgetRef: randomUUID(),
        usage: { token_in: 1000 },
      }));
      const results = await Promise.all(
        requests.map((r) =>
          fetch('http://127.0.0.1:' + addr.port + credits + 'reserve', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: 'Bearer ' + internalToken,
            },
            body: JSON.stringify(r),
          }).then(async (res) => JSON.parse(await res.text())),
        ),
      );
      expect(results.filter((r) => r.status === 'held')).toHaveLength(9);
      expect(results.filter((r) => r.reason === 'balance')).toHaveLength(11);
      expect((await call(overview, account)).company).toMatchObject({
        available: '989',
        reserved: '9000',
      });
      const held = requests[results.findIndex((r) => r.status === 'held')]!;
      expect(
        (await call(credits + 'settle', internalToken, { ...held, usage: { token_in: 2000 } }))
          .loss,
      ).toBe('11');
      expect((await call(overview, account)).company.available).toBe('0');
      await call(credits + 'settle', internalToken, { ...held, usage: { token_in: 2000 } });
      expect((await call('/ops/v1/companies/' + t, ops)).company.loss_credits).toBe('11');
      expect(
        (await call('/ops/v1/companies', ops)).companies.find((c: { id: string }) => c.id === t2)
          .loss_credits,
      ).toBe('0');
      const adminId = (await call(overview, account)).userId;
      const handover = '/tenant/v1/members/' + me.userId + '/handover';
      const input = { next: adminId, reason: '离职交接' };
      await call(handover, sales, input, 403);
      await call(handover, account, { ...input, next: me.userId }, 409);
      const originalFetch = globalThis.fetch;
      const transfers: string[] = [];
      vi.stubGlobal('fetch', async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        if (String(url) !== 'https://biz.example.com/biz/v1/ledger')
          return originalFetch(url, init);
        const body = JSON.parse(String(init?.body));
        transfers.push(body.input.transfer);
        return new Response('{}', { status: transfers.length === 1 ? 503 : 200 });
      });
      try {
        await call(handover, account, input, 503);
        expect((await state()).pending).toHaveLength(1);
        await call('/tenant/v1/me', sales, undefined, 401);
        await call(handover, account, input);
        expect(transfers).toEqual([transfers[0], transfers[0]]);
        expect((await state()).pending).toHaveLength(0);
      } finally {
        vi.unstubAllGlobals();
      }
      await call('/tenant/v1/devices/revoke', account, { user: adminId, device: 'browser' });
      await call(overview, account, undefined, 401);
      await call(overview, second);
      const personalEmail = 'personal@example.com';
      await call('/auth/v1/register', '', { email: personalEmail });
      await activate();
      const signIn = async (pw: string) =>
        (await call('/auth/v1/login', '', { email: personalEmail, password: pw, account: true }))
          .session;
      const sid = await signIn(password),
        next = password + '9';
      await call('/auth/v1/account', '', { session: sid, action: 'password', password, next });
      await call('/auth/v1/account', '', { session: sid, action: 'read' }, 401);
      await call('/auth/v1/account', '', {
        session: await signIn(next),
        action: 'close',
        password: next,
        email: personalEmail,
      });
      await call('/auth/v1/login', '', { email: personalEmail, password: next }, 401);
    } finally {
      server.close();
      await pool.end();
      await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
      await admin.end();
    }
  },
  90000,
);

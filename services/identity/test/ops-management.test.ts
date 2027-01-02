import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { Secret, TOTP } from 'otpauth';
import { it } from 'vitest';
import { memoryMailer } from '../src/mailer.js';
import { enterpriseServer } from '../src/enterprise/server.js';

it.skipIf(!process.env.EVOWORK_TEST_PG)(
  'Ops 运营账号全生命周期、自助改密、模型探针/删除与经营总盘汇总',
  async () => {
    const connectionString = process.env.EVOWORK_TEST_PG!;
    const schema = 'opsqa_' + randomBytes(8).toString('hex');
    const admin = new Pool({ connectionString });
    await admin.query('create schema ' + schema);
    const pool = new Pool({ connectionString, options: '-c search_path=' + schema });

    const password = 'OpsRoot9!' + randomUUID().slice(0, 8);
    const rootOtp = new TOTP({ secret: new Secret({ size: 20 }) });
    const operator = { email: 'root@example.org', password, secret: rootOtp.secret.base32 };

    let lastProbeAuth = '';
    const server = await enterpriseServer({
      pool,
      master: randomBytes(32),
      internalToken: randomUUID(),
      businessHubUrl: 'https://biz.example.org',
      consoleOrigin: 'https://console.example.com',
      operator,
      mailer: memoryMailer(),
      modelFetch: async (url, init) => {
        lastProbeAuth = new Headers(init?.headers).get('authorization') ?? '';
        assert.equal(String(url), 'https://93.184.216.34/v1/models');
        return Response.json({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] });
      },
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    assert(addr && typeof addr !== 'string');
    const base = 'http://127.0.0.1:' + addr.port;

    async function call(path: string, method = 'GET', body?: unknown, jwt = '', expected = 200) {
      const res = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(jwt ? { authorization: 'Bearer ' + jwt } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const data = JSON.parse(await res.text());
      assert.equal(
        res.status,
        expected,
        `${method} ${path} expected ${expected} got ${res.status}: ${JSON.stringify(data)}`,
      );
      return data;
    }

    try {
      const rootJwt = (
        await call('/ops/v1/login', 'POST', {
          email: operator.email,
          password,
          otp: rootOtp.generate(),
        })
      ).accessToken as string;

      // 1. /ops/v1/me
      const me = await call('/ops/v1/me', 'GET', undefined, rootJwt);
      assert.equal(me.email, operator.email);
      assert.equal(me.role, 'super_ops');

      // 2. 创建 sales_ops 账号并用返回的 TOTP 密钥完成登录
      const salesPwd = 'SalesPass9!1234';
      const created = await call(
        '/ops/v1/operators',
        'POST',
        { email: 'sales@example.org', role: 'sales_ops', password: salesPwd },
        rootJwt,
      );
      assert.match(created.totpSecret, /^[A-Z2-7]{32,}$/);
      assert(created.otpauthUri.includes('otpauth://totp/'));

      const salesTotp = new TOTP({ secret: created.totpSecret });
      const salesJwt = (
        await call('/ops/v1/login', 'POST', {
          email: 'sales@example.org',
          password: salesPwd,
          otp: salesTotp.generate(),
        })
      ).accessToken as string;

      // 非 super_ops 不能管理运营账号或探测模型
      await call('/ops/v1/operators', 'GET', undefined, salesJwt, 403);
      await call(
        '/ops/v1/models/probe',
        'POST',
        { baseUrl: 'https://93.184.216.34/v1', apiKey: 'sk-test' },
        salesJwt,
        403,
      );

      // 3. 禁止停用自己 / 禁止停用最后一位 super_ops
      await call(
        `/ops/v1/operators/${me.id}/status`,
        'PATCH',
        { status: 'disabled' },
        rootJwt,
        409,
      );

      // 4. 重置密码 & 重置 TOTP & 停用/启用
      const salesPwd2 = 'SalesPass9!5678';
      await call(
        `/ops/v1/operators/${created.id}/reset-password`,
        'POST',
        { password: salesPwd2 },
        rootJwt,
      );
      const resetTotpRes = await call(
        `/ops/v1/operators/${created.id}/reset-totp`,
        'POST',
        {},
        rootJwt,
      );
      assert.notEqual(resetTotpRes.totpSecret, created.totpSecret);
      const salesTotp2 = new TOTP({ secret: resetTotpRes.totpSecret });
      const salesJwt2 = (
        await call('/ops/v1/login', 'POST', {
          email: 'sales@example.org',
          password: salesPwd2,
          otp: salesTotp2.generate(),
        })
      ).accessToken as string;

      // 自助改密（必须校验当前密码 + 新鲜 TOTP）
      const salesPwd3 = 'SalesSelf9!9999';
      await call(
        '/ops/v1/me/password',
        'POST',
        { currentPassword: 'WrongPassword123', newPassword: salesPwd3, otp: salesTotp2.generate() },
        salesJwt2,
        403,
      );
      await call(
        '/ops/v1/me/password',
        'POST',
        { currentPassword: salesPwd2, newPassword: salesPwd3, otp: '000000' },
        salesJwt2,
        401,
      );
      // 推进一个 TOTP 周期验证成功改密
      await pool.query('UPDATE platform_ops_users SET last_counter=-1 WHERE id=$1', [created.id]);
      await call(
        '/ops/v1/me/password',
        'POST',
        { currentPassword: salesPwd2, newPassword: salesPwd3, otp: salesTotp2.generate() },
        salesJwt2,
      );

      // 停用后该运营令牌立即失效
      await call(
        `/ops/v1/operators/${created.id}/status`,
        'PATCH',
        { status: 'disabled' },
        rootJwt,
      );
      await call('/ops/v1/me', 'GET', undefined, salesJwt2, 403);

      // 5. 模型连通性探针（拦截内网 SSRF，允许公网 IP 探测并复用已存 Key）
      await call(
        '/ops/v1/models/probe',
        'POST',
        { baseUrl: 'https://127.0.0.1:8791/v1', apiKey: 'sk-test' },
        rootJwt,
        400,
      );
      const probed = await call(
        '/ops/v1/models/probe',
        'POST',
        { baseUrl: 'https://93.184.216.34/v1', apiKey: 'sk-live-secret' },
        rootJwt,
      );
      assert.equal(probed.ok, true);
      assert.deepEqual(probed.models, ['deepseek-chat', 'deepseek-reasoner']);
      assert.equal(lastProbeAuth, 'Bearer sk-live-secret');

      // 保存模型后可用 modelId 复用密钥探测，但改 URL 必须拒绝复用旧密钥
      await call(
        '/ops/v1/models',
        'PUT',
        {
          id: 'deepseek.chat',
          displayName: 'DeepSeek Chat',
          provider: 'deepseek',
          kind: 'text',
          upstreamModel: 'deepseek-chat',
          baseUrl: 'https://93.184.216.34/v1',
          apiKey: 'sk-saved-key',
          rounding: 'ceil',
          prices: { token_in: '1', token_cached: '0.5', token_out: '2' },
          enabled: true,
        },
        rootJwt,
      );
      const probedSaved = await call(
        '/ops/v1/models/probe',
        'POST',
        { baseUrl: 'https://93.184.216.34/v1', modelId: 'deepseek.chat' },
        rootJwt,
      );
      assert.equal(probedSaved.ok, true);
      assert.equal(lastProbeAuth, 'Bearer sk-saved-key');

      await call(
        '/ops/v1/models/probe',
        'POST',
        { baseUrl: 'https://1.1.1.1/v1', modelId: 'deepseek.chat' },
        rootJwt,
        400,
      );

      // 设为默认模型时禁止删除，取消默认后可删除
      await call('/ops/v1/models', 'PUT', { defaultModel: 'deepseek.chat' }, rootJwt);
      await call('/ops/v1/models/delete', 'POST', { id: 'deepseek.chat' }, rootJwt, 409);
      await call('/ops/v1/models', 'PUT', { defaultModel: null }, rootJwt);
      await call('/ops/v1/models/delete', 'POST', { id: 'deepseek.chat' }, rootJwt);

      // 6. Overview 返回 summary 经营总盘字段
      const overview = await call('/ops/v1/overview', 'GET', undefined, rootJwt);
      assert(overview.summary);
      assert.equal(overview.summary.totalTopupFen, '0');
      assert.equal(overview.summary.personalUsers, 0);
    } finally {
      server.close();
      server.closeAllConnections();
      await pool.end();
      await admin.query('drop schema ' + schema + ' cascade');
      await admin.end();
    }
  },
  30000,
);

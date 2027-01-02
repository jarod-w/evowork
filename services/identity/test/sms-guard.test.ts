import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { SMS_DDL } from '../src/enterprise/schema.js';
import { canReset, keyed, limit } from '../src/enterprise/sms.js';
import type { Context, Db } from '../src/enterprise/db.js';

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
it('认证域只开放短信状态、发码和验码及账号操作，运营因素仅走回环限制的运营入口且强制 HTTPS 转发头', () => {
  const conf = source('../../../build/enterprise-sites.conf');
  function site(host: string) {
    const block = conf
      .split('<VirtualHost')
      .find((s) => s.includes('ServerName ' + host + '.nucleant.cn'))!;
    const paths = Array.from(block.matchAll(/ProxyPassMatch "([^"]+)"/g), (m) => new RegExp(m[1]!));
    return { block, accepts: (path: string) => paths.some((pattern) => pattern.test(path)) };
  }
  const auth = site('auth'),
    ops = site('ops'),
    share = site('share');
  for (const path of [
    '/auth/v1/account',
    '/auth/v1/sms/status',
    '/auth/v1/sms/send',
    '/auth/v1/sms/verify',
  ]) {
    expect(auth.accepts(path)).toBe(true);
    expect(ops.accepts(path) || share.accepts(path)).toBe(false);
  }
  for (const path of ['/ops/v1/login/sms', '/ops/v1/login/bind', '/ops/v1/login/bind/verify']) {
    expect(ops.accepts(path)).toBe(true);
    expect(auth.accepts(path) || share.accepts(path)).toBe(false);
  }
  expect(ops.block).toMatch(/<Location \/>\s+Require ip 127\.0\.0\.1/);
  expect(ops.block).toContain('RequestHeader unset X-Forwarded-For');
  expect(ops.block).toContain('RequestHeader set X-Forwarded-Proto "https"');
  for (const blocked of [
    'sms/admin',
    'sms/bind',
    'sms/status/details',
    'account/bind',
    'account/admin',
  ])
    expect(auth.accepts('/auth/v1/' + blocked)).toBe(false);
});
it('验证码不进入数据库明文字段、日志、浏览器持久存储或分享入口', () => {
  expect(SMS_DDL).not.toMatch(
    /\b(?:phone|code|otp|request_body|message_body|template_param|plaintext)\s+(text|varchar|jsonb)/i,
  );
  for (const f of ['sms', 'ops-factor', 'sms-provider', 'invitations', 'phone-binding']) {
    const raw = source('../src/enterprise/' + f + '.ts');
    expect(raw).not.toMatch(/console\.|process\.(?:stdout|stderr)|\.log\(/);
  }
  for (const path of [
    'web/src/auth/sms',
    'web/src/auth/phone-binding',
    'web/src/auth/personal-account',
    'web/src/ops/factors',
    'enterprise-console/src/invitations',
  ]) {
    const raw = source('../../../apps/' + path + '.tsx');
    expect(raw).not.toMatch(
      /localStorage|sessionStorage|document\.cookie|dysmsapi|EVOWORK_SMS_|console\.log/,
    );
  }
});
it('不合规发码请求不消耗全局/租户/真实手机号配额，且 enterprise 与 ops 限流桶隔离', async () => {
  const ctx = {
    master: Buffer.alloc(32, 7),
    request: { ip: '198.51.100.1', session: 'sess-1', after: vi.fn() },
  } as unknown as Context;
  const inserted: string[] = [];
  const db = {
    query: vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('insert into sms_limits')) inserted.push(String(params?.[0]));
      return { rows: [{ total: '0', recent: '0' }], rowCount: 1 };
    }),
  } as unknown as Db;

  const phone = '+8613900000099';
  await limit(db, ctx, phone, 'tenant-1', false, 'enterprise', false);
  expect(inserted).not.toContain(keyed(ctx, 'rate', 'all'));
  expect(inserted).not.toContain(keyed(ctx, 'rate', 'company:tenant-1'));
  expect(inserted).not.toContain(keyed(ctx, 'rate', 'phone:enterprise:' + phone));
  expect(inserted).not.toContain(keyed(ctx, 'rate', 'cooldown:enterprise:' + phone));

  inserted.length = 0;
  await limit(db, ctx, phone, undefined, false, 'enterprise', true);
  const entBuckets = [...inserted];
  inserted.length = 0;
  await limit(db, ctx, phone, undefined, false, 'ops', true);
  const opsBuckets = [...inserted];
  expect(entBuckets).toContain(keyed(ctx, 'rate', 'phone:enterprise:' + phone));
  expect(opsBuckets).toContain(keyed(ctx, 'rate', 'phone:ops:' + phone));
  expect(entBuckets).not.toContain(keyed(ctx, 'rate', 'phone:ops:' + phone));
});
it('存在未激活的 admin/boss 邀请成员身份时禁止自助短信重置密码', async () => {
  const db = {
    query: vi
      .fn()
      .mockResolvedValueOnce({
        rows: [{ id: 't1', name: '公司A', kind: 'company', role: 'member' }],
        rowCount: 1,
      })
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }], rowCount: 1 }),
  } as unknown as Db;
  expect(await canReset(db, 'user-1')).toBe(false);
  const secondSql = String(vi.mocked(db.query).mock.calls[1]?.[0] ?? '');
  expect(secondSql).not.toContain('and activated');
});

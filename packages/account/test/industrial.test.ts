import { describe, it, expect } from 'vitest';
import {
  generateEs256KeyPair,
  signAccessToken,
  signOpsToken,
  verifyResourceToken,
  verifyAccessToken,
  parsePolicyPackPayload,
  signPolicyPack,
  verifyPolicyPack,
  creditsForPayment,
  calculateCredits,
  type AccessClaims,
  type PolicyPackPayload,
} from '../src/index.js';

const pair = generateEs256KeyPair();
const options = { publicPem: pair.publicPem, nowSec: 1000 };
const common = { sub: 'u', iat: 900, exp: 1100 };
const enterprise: AccessClaims = {
  ...common,
  aud: 'evowork-enterprise',
  tenant: 'T1',
  position: 'sales',
  data_scope: 'self',
  quotaClass: 'default',
  role: 'member',
  deviceId: 'D',
  scope: 'gateway',
};
const ops = signOpsToken(pair.privatePem, {
  ...common,
  aud: 'evowork-ops',
  scope: 'ops',
  role: 'support_ops',
});
const company = signAccessToken(pair.privatePem, enterprise);
const personal = signAccessToken(pair.privatePem, {
  ...enterprise,
  aud: 'evowork-personal',
  tenant: 'P1',
  position: 'general',
});
describe('三类 JWT 受众', () => {
  it.each([
    ['ops', ops, ['ops']],
    ['enterprise', company, ['tenant', 'biz', 'gateway']],
    ['personal', personal, ['account', 'gateway']],
  ] as const)('%s 只访问指定资源', (_, token, resources) => {
    for (const resource of ['ops', 'tenant', 'biz', 'gateway', 'account'] as const) {
      const result = verifyResourceToken(token, options, resource);
      if ((resources as readonly string[]).includes(resource)) expect(result.ok).toBe(true);
      else expect(result).toEqual({ ok: false, reason: 'forbidden' });
    }
  });
  it('普通账号入口拒绝运营令牌，网关单独检查 scope，签名载荷只保留白名单', () => {
    expect(verifyAccessToken(ops, options).ok).toBe(false);
    const fields = { ...enterprise, scope: 'tenant', title: 'unrelated' };
    const token = signAccessToken(pair.privatePem, fields);
    expect(verifyResourceToken(token, options, 'gateway').ok).toBe(false);
    const raw = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    expect(raw.tenant_id).toBe('T1');
    expect(raw.title).toBeUndefined();
    expect(raw.tenant).toBeUndefined();
  });
});
const ext = {
  roleCode: 'member',
  positionCode: 'sales',
  dataScope: 'self',
  entitledApps: ['psi.inventory'],
  grantedApps: [{ appId: 'psi.inventory', level: 'view' }],
  canViewCost: false,
  taskCreditLimit: 123,
  dataMatrixVersion: 1,
  businessHubUrl: 'https://biz.example',
  allowCostToModel: false,
  showAllGeneralTools: true,
} as const;
const pack: PolicyPackPayload = {
  schemaVer: 2,
  tenant: 'T1',
  issuedAt: 900,
  expiresAt: 1100,
  industrial: ext,
  models: { disabled: [], allowCustom: false },
  disabledProfiles: [],
  allowManagedHooksOnly: true,
  disableShare: true,
  disableSlots: true,
  forceAudit: false,
};
it('策略 v2 验签往返，拒绝旧版、缺失、越权及不安全的业务地址', () => {
  const envelope = signPolicyPack(pair.privatePem, pack, pair.kid);
  expect(verifyPolicyPack(envelope, options)).toMatchObject({ ok: true, payload: pack });
  expect(parsePolicyPackPayload(JSON.stringify({ ...pack, schemaVer: 1 }))).toBeUndefined();
  for (const industrial of [
    undefined,
    { ...ext, entitledApps: [] },
    { ...ext, showAllGeneralTools: false },
    { ...ext, businessHubUrl: 'http://biz.example' },
    { ...ext, taskCreditLimit: 1.2 },
    { ...ext, grantedApps: [...ext.grantedApps, ...ext.grantedApps] },
  ]) {
    expect(parsePolicyPackPayload(JSON.stringify({ ...pack, industrial }))).toBeUndefined();
  }
});
it('充值一元兑换 100 积分，计费单价最多八位，合计后只取整一次', () => {
  expect(creditsForPayment(100n)).toBe(100n);
  expect(creditsForPayment(12345n)).toBe(12345n);
  expect(() => creditsForPayment(-1n)).toThrow();
  const prices = { token_in: '0.00000001', token_out: '0.25' };
  const usage = { token_in: 25000000n, token_out: 1n };
  expect(calculateCredits(usage, prices, 'half_up')).toBe(1n);
  expect(calculateCredits(usage, prices, 'ceil')).toBe(1n);
  expect(calculateCredits(usage, prices, 'floor')).toBe(0n);
  expect(() => calculateCredits({ image: 1n }, prices, 'ceil')).toThrow();
});

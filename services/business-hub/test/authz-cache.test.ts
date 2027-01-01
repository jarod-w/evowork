import { afterEach, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { signAccessToken, type PublicJwk } from '@evowork/account';
import { identityReader } from '../src/server.js';
import { Fault } from '../src/domain.js';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const jwk: PublicJwk = {
  ...(publicKey.export({ format: 'jwk' }) as Record<string, string>),
  kid: 'k-test-1',
  alg: 'ES256',
  use: 'sig',
} as PublicJwk;

function makeJwt() {
  const iat = Math.floor(Date.now() / 1000);
  return signAccessToken(
    privatePem,
    {
      sub: 'user-1',
      tenant: 'tenant-1',
      deviceId: 'dev-1',
      role: 'boss',
      position: 'boss',
      data_scope: 'all',
      aud: 'evowork-enterprise',
      quotaClass: 'default',
      scope: 'gateway',
      iat,
      exp: iat + 900,
    },
    'k-test-1',
  );
}

const sampleAuth = {
  tenantId: 'tenant-1',
  userId: 'user-1',
  industryCode: 'industry.eyewear-mfg',
  companyStatus: 'active',
  licenseExpiresAt: null,
  memberStatus: 'active',
  roleCode: 'boss',
  departmentId: null,
  departmentIds: [],
  leadDepartmentIds: [],
  dataScope: 'all',
  grantedApps: [{ appId: 'psi.sales-quote', level: 'operate' }],
  can_view_cost: true,
  allow_cost_to_model: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it('读请求缓存授权 ≤30 秒，写请求每次实时取权，身份服务不可用返回 503', async () => {
  let jwksCalls = 0;
  let authzCalls = 0;
  let failAuthz = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL | string) => {
      const path = new URL(String(input)).pathname;
      if (path === '/v1/jwks') {
        jwksCalls++;
        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
      }
      if (path.startsWith('/internal/v1/authz/')) {
        authzCalls++;
        if (failAuthz) throw new Error('ECONNREFUSED');
        return new Response(JSON.stringify(sampleAuth), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }),
  );

  const reader = identityReader('https://id.example.com', 'a'.repeat(32), 30_000);
  const jwt = makeJwt();

  // 连续两次读请求：JWKS 与 authz 各命中一次缓存
  await reader(jwt, { read: true });
  await reader(jwt, { read: true });
  expect(jwksCalls).toBe(1);
  expect(authzCalls).toBe(1);

  // 写请求：绕过读缓存实时取权
  await reader(jwt, { read: false });
  await reader(jwt);
  expect(jwksCalls).toBe(1);
  expect(authzCalls).toBe(3);

  // 身份服务不可用时，写请求直接 503 拒绝（fail-closed）
  failAuthz = true;
  await expect(reader(jwt, { read: false })).rejects.toMatchObject({
    status: 503,
  } satisfies Partial<Fault>);
});

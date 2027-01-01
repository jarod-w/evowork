import { generateKeyPairSync } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  calculateCredits,
  evaluatePolicyPack,
  signPolicyPack,
  verifyPolicyPack,
  type PublicJwk,
} from '@evowork/account';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const jwk: PublicJwk = {
  ...(publicKey.export({ format: 'jwk' }) as Record<string, string>),
  kid: 'pp-k1',
  alg: 'ES256',
  use: 'sig',
} as PublicJwk;

it('PolicyPack v2 携带 24 小时离线宽限期 graceUntil 与云端脱敏摘要', () => {
  const issuedAt = 1_700_000_000;
  const envelope = signPolicyPack(
    privatePem,
    {
      schemaVer: 2,
      tenant: 't-1',
      issuedAt,
      expiresAt: issuedAt + 3600,
      graceUntil: issuedAt + 86400,
      models: { disabled: [], allowCustom: false },
      allowManagedHooksOnly: true,
      disableShare: false,
      disableSlots: false,
      forceAudit: false,
      disabledProfiles: [],
      sensitive: { enabled: true, executionMode: 'cloud', policyVersion: 3 },
      industrial: {
        roleCode: 'boss',
        positionCode: 'boss',
        dataScope: 'all',
        entitledApps: ['psi.sales-quote'],
        grantedApps: [{ appId: 'psi.sales-quote', level: 'operate' }],
        canViewCost: true,
        taskCreditLimit: 500,
        dataMatrixVersion: 3,
        businessHubUrl: 'https://auth.nucleant.cn',
        allowCostToModel: false,
        showAllGeneralTools: true,
      },
    },
    'pp-k1',
  );
  const verified = verifyPolicyPack(envelope, { jwk });
  expect(verified.ok).toBe(true);
  if (!verified.ok) return;
  expect(verified.payload.graceUntil).toBe(issuedAt + 86400);
  expect(verified.payload.sensitive).toEqual({
    enabled: true,
    executionMode: 'cloud',
    policyVersion: 3,
  });
  // 有效期内为 valid，过期至宽限期内为 expiring，超过宽限期才为 expired
  expect(evaluatePolicyPack(verified.payload, issuedAt + 100)).toBe('valid');
  expect(evaluatePolicyPack(verified.payload, issuedAt + 7200)).toBe('expiring');
  expect(evaluatePolicyPack(verified.payload, issuedAt + 90000)).toBe('expired');
});

it('图片、视频与语音按计价单位准确折算积分', () => {
  expect(calculateCredits({ image: 3n }, { image: '12' }, 'ceil')).toBe(36n);
  expect(calculateCredits({ token_out: 38880n }, { token_out: '0.0046' }, 'ceil')).toBe(179n);
  expect(calculateCredits({ tts_char: 1200n }, { tts_char: '0.01' }, 'ceil')).toBe(12n);
});

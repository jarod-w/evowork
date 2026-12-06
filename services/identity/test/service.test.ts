import {
  codeChallengeS256,
  generateCodeVerifier,
  generateEs256KeyPair,
  parseMeteringDay,
  verifyAccessToken,
  verifyPolicyPack,
} from '@evowork/account';
import { describe, expect, it } from 'vitest';

import { openIdentityDb } from '../src/db.js';
import { isTokenMail, memoryMailer, type MailMessage } from '../src/mailer.js';
import { TEST_ARGON } from '../src/password.js';
import { parseMasterKey } from '../src/secret-box.js';
import { createIdentity, IdentityError } from '../src/service.js';

const MASTER = parseMasterKey('ab'.repeat(32));

/**
 * 从邮件里取 token。
 *
 * `MailMessage` 现在是个联合：带 token 的（verify / reset / invite）与
 * 只带数字的额度提醒（quota-warn / quota-exhausted）。额度提醒**故意没有 token**
 * 也没有正文 —— 所以这里必须先收窄，裸 `.token` 不再编译得过。
 */
function mailToken(message: MailMessage | undefined): string {
  if (!message || !isTokenMail(message)) throw new Error('这封邮件里没有 token');
  return message.token;
}

function id() {
  const db = openIdentityDb(':memory:');
  const keys = generateEs256KeyPair();
  const mail = memoryMailer();
  const identity = createIdentity({
    db,
    keys,
    masterKey: MASTER,
    mailer: mail,
    argon: TEST_ARGON,
    publicOrigin: 'http://127.0.0.1:8788',
    now: () => 1_700_000_000_000,
  });
  return { identity, mail, keys, db };
}

describe('Q38 种子管理员', () => {
  it('0 个 admin 时用配置创建；已有 admin 时忽略明文密码，不覆盖', () => {
    const { identity, db } = id();
    const first = identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    expect(first.created).toBe(true);
    const second = identity.bootstrap({
      email: 'admin@example.com',
      password: 'a-different-password',
      tenantName: 'default',
    });
    expect(second.created).toBe(false);
    const hash = (db.prepare(`SELECT password_hash FROM users`).get() as { password_hash: string })
      .password_hash;
    // 第二次引导没改哈希：用原密码仍能登，新密码不能
    const login = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_1',
    });
    expect(login.role).toBe('admin');
    expect(login.mustChangePassword).toBe(true);
    expect(() =>
      identity.login({
        identifier: 'admin@example.com',
        password: 'a-different-password',
        deviceId: 'dev_1',
      }),
    ).toThrow(IdentityError);
    expect(hash.startsWith('$argon2id$')).toBe(true);
  });
});

describe('自助注册加入种子租户', () => {
  it('邮箱还没验证时不进成员列表；验证通过后是成员，但不是管理员', () => {
    const { identity, mail } = id();
    const boot = identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const { userId } = identity.signup({ email: 'user@example.com', password: 'user-pass-1234' });
    expect(mail.sent[0]?.template).toBe('verify');
    expect(identity.listMembers(admin.userId).some((m) => m.id === userId)).toBe(false);

    identity.verifyEmail(mailToken(mail.sent[0]));
    const login = identity.login({
      identifier: 'user@example.com',
      password: 'user-pass-1234',
      deviceId: 'dev_u',
    });
    expect(login.tenantId).toBe(boot.tenantId);
    expect(login.role).toBe('member');
    expect(identity.me(userId).role).toBe('member');
    expect(identity.listMembers(admin.userId).map((m) => m.id)).toContain(userId);
  });

  it('已经验证、但还没有成员关系的旧账号，打开成员列表时补进租户', () => {
    const { identity, mail, db } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const { userId } = identity.signup({ email: 'old@example.com', password: 'old-pass-12345' });
    identity.verifyEmail(mailToken(mail.sent.find((m) => m.to === 'old@example.com')));
    db.prepare(`DELETE FROM memberships WHERE user_id = ?`).run(userId);

    expect(identity.listMembers(admin.userId).map((m) => m.id)).toContain(userId);
    expect(identity.me(userId).role).toBe('member');
  });

  it('被移出的人不会因为再次登录或刷新成员列表回到租户', () => {
    const { identity, mail } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const { userId } = identity.signup({ email: 'gone@example.com', password: 'gone-pass-1234' });
    identity.verifyEmail(mailToken(mail.sent.find((m) => m.to === 'gone@example.com')));
    identity.removeMember(admin.userId, userId);

    expect(identity.listMembers(admin.userId).some((m) => m.id === userId)).toBe(false);
    const again = identity.login({
      identifier: 'gone@example.com',
      password: 'gone-pass-1234',
      deviceId: 'dev_g',
    });
    expect(again.tenantId).toBeNull();
    expect(identity.listMembers(admin.userId).some((m) => m.id === userId)).toBe(false);
  });

  it('验证时若有未接受的邀请，沿用邀请的角色并结束邀请', () => {
    const { identity, mail } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.createInvite(admin.userId, { email: 'lead@example.com', role: 'admin' });
    identity.signup({ email: 'lead@example.com', password: 'lead-pass-1234' });
    const verify = mail.sent.find((m) => m.to === 'lead@example.com' && m.template === 'verify');
    identity.verifyEmail(mailToken(verify));

    expect(
      identity.listMembers(admin.userId).find((m) => m.email === 'lead@example.com')?.role,
    ).toBe('admin');
    expect(identity.listInvites(admin.userId)).toHaveLength(0);
  });
});

describe('授予 / 收回管理员', () => {
  it('不能收回最后一名；跨租户拒绝；未注册拒绝', () => {
    const { identity, mail } = id();
    const boot = identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.changePassword(admin.userId, 'change-me', 'new-pass-1234');

    expect(() => identity.revokeAdmin(admin.userId, admin.userId)).toThrow(/最后一名/);
    expect(() => identity.grantAdmin(admin.userId, 'usr_nope')).toThrow(/还没有注册/);

    identity.signup({ email: 'user@example.com', password: 'user-pass-1234' });
    identity.verifyEmail(mailToken(mail.sent.find((m) => m.to === 'user@example.com')));
    const user = identity.login({
      identifier: 'user@example.com',
      password: 'user-pass-1234',
      deviceId: 'dev_u',
    });
    identity.grantAdmin(admin.userId, user.userId);
    expect(identity.me(user.userId).role).toBe('admin');
    expect(identity.me(user.userId).tenantId).toBe(boot.tenantId);

    identity.revokeAdmin(admin.userId, user.userId);
    expect(identity.me(user.userId).role).toBe('member');
  });
});

describe('Q39 / Q40', () => {
  it('注销只清云端身份；最后一名 admin 不能注销', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    expect(() => identity.deleteAccount(admin.userId, 'change-me')).toThrow(/最后一名/);
  });

  it('注销要再输密码；密码对了才清云端身份', () => {
    const { identity, mail } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    identity.signup({ email: 'user@example.com', password: 'user-pass-1234' });
    identity.verifyEmail(mailToken(mail.sent.find((m) => m.to === 'user@example.com')));
    const user = identity.login({
      identifier: 'user@example.com',
      password: 'user-pass-1234',
      deviceId: 'dev_u',
    });
    expect(() => identity.deleteAccount(user.userId, 'wrong')).toThrow(/密码不对/);
    identity.deleteAccount(user.userId, 'user-pass-1234');
    expect(() =>
      identity.login({
        identifier: 'user@example.com',
        password: 'user-pass-1234',
        deviceId: 'dev_u',
      }),
    ).toThrow(/邮箱或密码/);
  });

  it('吊销设备后 refresh 立刻失效', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.revokeDevice(admin.userId, 'dev_a');
    expect(() => identity.refresh(admin.refreshToken)).toThrow(/过期/);
  });
});

describe('默认模型目录类型没有 key', () => {
  it('publicCatalog 没有 apiKey / baseUrl；internal 才有', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.changePassword(admin.userId, 'change-me', 'new-pass-1234');
    identity.upsertHostedModel(admin.userId, {
      modelId: 'evowork/hosted-flash',
      displayName: '托管 Flash',
      provider: 'deepseek',
      upstreamModel: 'deepseek-v4-flash',
      adapter: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-secret-tenant-key',
    });
    const pub = identity.publicCatalog(admin.tenantId!);
    expect(pub).toHaveLength(1);
    expect(pub[0]).not.toHaveProperty('apiKey');
    expect(pub[0]).not.toHaveProperty('baseUrl');
    expect(pub[0]?.credentialSource).toBe('hosted');
    const inner = identity.internalUpstream(admin.tenantId!, 'evowork/hosted-flash');
    expect(inner).toEqual({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-secret-tenant-key',
    });
  });
});

describe('计量没有 threadId', () => {
  it('带 threadId 的载荷进不了 recordMetering 的参数类型', () => {
    const parsed = parseMeteringDay({
      day: '2026-09-08',
      tenant: 'ten_1',
      model: 'evowork/hosted-flash',
      provider: 'deepseek',
      tokensIn: 1,
      tokensOut: 2,
      tokensCached: 0,
      durationMs: 10,
      threadId: 'thr_x',
    });
    expect(parsed).not.toHaveProperty('threadId');
  });
});

describe('JWT claims', () => {
  it('登录签发的 access 能被同一把公钥验过，且没有密码字段', () => {
    const { identity, keys } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const verified = verifyAccessToken(admin.accessToken, {
      publicPem: keys.publicPem,
      nowSec: 1_700_000_000,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.claims.role).toBe('admin');
      expect(verified.claims).not.toHaveProperty('password');
      expect(verified.claims).not.toHaveProperty('threadId');
    }
  });
});

describe('PKCE', () => {
  it('对的 verifier 换得到 token；错的不行', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const verifier = generateCodeVerifier();
    const challenge = codeChallengeS256(verifier);
    const { code } = identity.startAuthorize({
      userId: admin.userId,
      deviceId: 'dev_a',
      challenge,
      redirectUri: 'http://127.0.0.1:4390/callback',
    });
    const tokens = identity.exchangeCode({
      code,
      verifier,
      redirectUri: 'http://127.0.0.1:4390/callback',
      deviceId: 'dev_a',
    });
    expect(tokens.accessToken.length).toBeGreaterThan(20);
    expect(() =>
      identity.exchangeCode({
        code,
        verifier,
        redirectUri: 'http://127.0.0.1:4390/callback',
        deviceId: 'dev_a',
      }),
    ).toThrow();
  });
});

describe('额度闸门', () => {
  it('用尽后 checkQuota 拒绝，且不自动换成别的模型（调用方只能看到这句话）', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.setQuota(admin.userId, admin.userId, 10);
    expect(identity.checkQuota(admin.userId).ok).toBe(true);
    identity.addQuotaUsage(admin.userId, 10);
    const denied = identity.checkQuota(admin.userId);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toContain('不会自动换成');
  });

  it('配额班级用尽同样拒绝，JWT 带真实 quotaClass，不自动换模型', () => {
    const { identity, keys } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.upsertQuotaClass(admin.userId, 'staff', 5);
    identity.assignQuotaClass(admin.userId, admin.userId, 'staff');
    expect(identity.checkQuota(admin.userId).ok).toBe(true);
    identity.addQuotaUsage(admin.userId, 5);
    const denied = identity.checkQuota(admin.userId);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.reason).toContain('不会自动换成');
    const token = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_b',
    }).accessToken;
    const claims = verifyAccessToken(token, {
      publicPem: keys.publicPem,
      nowSec: 1_700_000_010,
    });
    expect(claims.ok).toBe(true);
    if (claims.ok) expect(claims.claims.quotaClass).toBe('staff');
  });

  it('default 班级上限 0 = 不限，没有每人覆盖时放行', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.addQuotaUsage(admin.userId, 1_000_000);
    expect(identity.checkQuota(admin.userId).ok).toBe(true);
    expect(identity.quota(admin.userId)?.quotaClass).toBe('default');
  });
});

describe('签名策略包', () => {
  it('管理员签发后成员能拿到信封，里面没有 apiKey', () => {
    const { identity, keys } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const envelope = identity.issuePolicyPack(admin.userId, {
      expiresInDays: 30,
      allowCustom: false,
      disabledModels: ['evowork/kimi-k3'],
      reason: '企业锁定',
    });
    expect(JSON.stringify(envelope)).not.toMatch(/apiKey/);
    const verified = verifyPolicyPack(envelope, { publicPem: keys.publicPem });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.payload.models.allowCustom).toBe(false);
      expect(verified.payload.models.disabled).toEqual(['evowork/kimi-k3']);
    }
    expect(identity.currentPolicyPack(admin.tenantId ?? '')?.payloadJson).toBe(
      envelope.payloadJson,
    );
  });

  it('签发历史可回读，撤销后成员拿不到包', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.issuePolicyPack(admin.userId, {
      expiresInDays: 30,
      allowCustom: false,
      disabledModels: ['evowork/kimi-k3'],
    });
    identity.issuePolicyPack(admin.userId, {
      expiresInDays: 7,
      allowCustom: true,
      disabledProfiles: ['danger-full-access'],
    });
    const listed = identity.listPolicyPacks(admin.userId);
    expect(listed.history).toHaveLength(2);
    expect(listed.current?.allowCustom).toBe(true);
    expect(listed.current?.disabledProfiles).toEqual(['danger-full-access']);
    expect(listed.current?.disabledModels).toEqual([]);
    identity.revokePolicyPack(admin.userId);
    expect(identity.currentPolicyPack(admin.tenantId ?? '')).toBeUndefined();
    expect(identity.listPolicyPacks(admin.userId).current).toBeNull();
    expect(identity.listPolicyPacks(admin.userId).history).toHaveLength(2);
    expect(identity.listPolicyPacks(admin.userId).history.every((row) => row.revoked)).toBe(true);
  });
});

describe('按邮箱加人（Q38）', () => {
  it('已注册用户能按邮箱进租户；未注册拒绝', () => {
    const { identity, mail } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    expect(() => identity.addMemberByEmail(admin.userId, 'nope@example.com')).toThrow(/还没有注册/);
    identity.signup({ email: 'user@example.com', password: 'user-pass-1234' });
    identity.verifyEmail(mailToken(mail.sent.find((m) => m.to === 'user@example.com')));
    const user = identity.login({
      identifier: 'user@example.com',
      password: 'user-pass-1234',
      deviceId: 'dev_u',
    });
    identity.addMemberByEmail(admin.userId, 'user@example.com');
    expect(identity.me(user.userId).tenantId).toBe(admin.tenantId);
    expect(identity.me(user.userId).role).toBe('member');
  });
});

describe('身份面审计', () => {
  it('授予 admin、改默认模型 key、签发策略包都有记录，且没有任务字段', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    const signed = identity.signup({ email: 'peer@example.com', password: 'peer-pass-1234' });
    identity.grantAdmin(admin.userId, signed.userId);
    identity.upsertHostedModel(admin.userId, {
      modelId: 'evowork/hosted-flash',
      displayName: '托管',
      provider: 'deepseek',
      upstreamModel: 'deepseek-v4-flash',
      adapter: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-secret',
    });
    identity.issuePolicyPack(admin.userId, { expiresInDays: 30 });
    const events = identity.listAudit(admin.userId);
    expect(events.map((row) => row.action)).toEqual(
      expect.arrayContaining(['issue-policy-pack', 'update-model-key', 'grant-admin']),
    );
    expect(events).toHaveLength(3);
    const grant = events.find((row) => row.action === 'grant-admin');
    expect(grant?.actorEmail).toBe('admin@example.com');
    expect(grant?.targetEmail).toBe('peer@example.com');
    expect(JSON.stringify(events)).not.toMatch(/threadId|prompt|artifact/);
  });
});

describe('管理端用量（Q43=A）', () => {
  it('只给租户总量与按人当期累计，即使 metering 有多天也不按天分组', () => {
    const { identity } = id();
    identity.bootstrap({
      email: 'admin@example.com',
      password: 'change-me',
      tenantName: 'default',
    });
    const admin = identity.login({
      identifier: 'admin@example.com',
      password: 'change-me',
      deviceId: 'dev_a',
    });
    identity.setQuota(admin.userId, admin.userId, 100);
    identity.addQuotaUsage(admin.userId, 40);
    identity.recordMetering({
      day: '2026-09-01',
      tenant: admin.tenantId ?? '',
      model: 'evowork/hosted-flash',
      provider: 'deepseek',
      tokensIn: 1,
      tokensOut: 2,
      tokensCached: 0,
      durationMs: 10,
    });
    identity.recordMetering({
      day: '2026-09-02',
      tenant: admin.tenantId ?? '',
      model: 'evowork/hosted-flash',
      provider: 'deepseek',
      tokensIn: 3,
      tokensOut: 4,
      tokensCached: 0,
      durationMs: 10,
    });
    const usage = identity.adminUsage(admin.userId);
    expect(usage.tenantUsed).toBe(40);
    expect(usage.members).toHaveLength(1);
    expect(usage.members[0]?.used).toBe(40);
    expect(usage.members[0]?.limit).toBe(100);
    expect(usage.members[0]?.exhausted).toBe(false);
    expect(usage).not.toHaveProperty('days');
    expect(usage).not.toHaveProperty('series');
    expect(usage.members[0]).not.toHaveProperty('byDay');
    expect(JSON.stringify(usage)).not.toMatch(/2026-09-0/);
  });
});

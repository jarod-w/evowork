/**
 * identity 用例。HTTP 层只做路由，决策都在这里，所以测试可以不起服务器。
 */
import {
  ACCESS_TTL_SEC,
  POLICY_PACK_SCHEMA_VER,
  REFRESH_TTL_SEC,
  parsePolicyPackPayload,
  signAccessToken,
  signPolicyPack,
  verifyCodeChallenge,
  type AccessClaims,
  type Es256KeyPair,
  type PolicyPackEnvelope,
  type PolicyPackSensitive,
  type Role,
} from '@evowork/account';
import {
  createDefaultSensitivePolicy,
  deriveSensitiveMasterKey,
  parseSensitivePolicyConfig,
  SensitivePolicyValidationError,
  type SensitivePolicyConfig,
  type SensitiveStatsIncrement,
} from '@evowork/sensitive';

import type { BootstrapConfig } from './config.js';
import type { SqliteLike } from './db.js';
import {
  formatInviteCode,
  inviteCodeIsWellFormed,
  newId,
  normalizeInviteCode,
  randomInviteCode,
  randomSecret,
  sha256Hex,
} from './ids.js';
import { desktopContinuation, sendMail, type Mailer } from './mailer.js';
import {
  hashPassword,
  hashPasswordAsync,
  validatePasswordStrength,
  verifyPassword,
  verifyPasswordAsync,
  type ArgonParams,
} from './password.js';
import { decryptSecret, encryptSecret } from './secret-box.js';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;
const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** 邀请链接的有效期。短到过期了要重发，长到够一个假期。 */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type IdentityErrorCode =
  | 'invalid-credentials'
  | 'locked'
  | 'unverified'
  | 'must-change-password'
  | 'not-found'
  | 'conflict'
  | 'forbidden'
  | 'last-admin'
  | 'other-tenant'
  | 'not-registered'
  | 'bad-challenge'
  | 'expired'
  | 'invalid-redirect'
  | 'no-sms'
  | 'needs-password'
  | 'invalid';

export class IdentityError extends Error {
  override readonly name = 'IdentityError';
  constructor(
    readonly code: IdentityErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface IdentityDeps {
  readonly db: SqliteLike;
  readonly keys: Es256KeyPair;
  readonly masterKey: Buffer;
  /** 可选独立敏感信息仿真主密钥（32 字节）；缺省时从 masterKey 域分离派生（26 §6.2）。 */
  readonly sensitiveMasterKey?: Buffer | undefined;
  readonly mailer: Mailer;
  readonly argon: ArgonParams;
  readonly now?: () => number;
  readonly publicOrigin: string;
}

interface UserRow {
  id: string;
  email: string | null;
  phone: string | null;
  password_hash: string;
  email_verified: number;
  must_change_password: number;
}

interface MembershipRow {
  user_id: string;
  tenant_id: string;
  role: Role;
  quota_class: string;
  warn_opt_out?: number;
}

export function createIdentity(deps: IdentityDeps) {
  const now = () => deps.now?.() ?? Date.now();

  function adminCount(tenantId: string): number {
    const row = deps.db
      .prepare(`SELECT COUNT(*) AS n FROM memberships WHERE tenant_id = ? AND role = 'admin'`)
      .get(tenantId) as { n: number };
    return Number(row.n);
  }

  function assertPasswordStrength(password: string): void {
    const checked = validatePasswordStrength(password);
    if (!checked.ok) throw new IdentityError('invalid', checked.message);
  }

  function normalizeIdentifier(identifier: string): string {
    return identifier.trim().toLowerCase();
  }

  function findUserByIdentifier(identifier: string): UserRow | undefined {
    const trimmed = identifier.trim();
    return deps.db
      .prepare(`SELECT * FROM users WHERE lower(email) = lower(?) OR phone = ?`)
      .get(trimmed, trimmed) as UserRow | undefined;
  }

  function membership(userId: string): MembershipRow | undefined {
    return deps.db
      .prepare(
        `SELECT user_id, tenant_id, role, quota_class, warn_opt_out FROM memberships WHERE user_id = ?`,
      )
      .get(userId) as MembershipRow | undefined;
  }

  /**
   * 一套 identity 只有一个种子租户。邮箱验证通过的人应出现在成员列表里，
   * 否则管理员看到的永远是「这个租户里只有你」。
   *
   * 不新开租户，也不升成 admin。被移出过的人保持在外，打开列表或再次登录都不会加回去。
   * 还没验证邮箱的人不进：邀请仍可以按邮箱指定角色，验证通过时再沿用那份邀请。
   */
  function soleTenantId(): string | undefined {
    const tenants = deps.db.prepare(`SELECT id FROM tenants`).all() as { id: string }[];
    return tenants.length === 1 ? tenants[0]?.id : undefined;
  }

  function wasRemovedFromTenant(userId: string): boolean {
    const row = deps.db
      .prepare(
        `SELECT 1 AS hit FROM identity_audit
         WHERE action = 'remove-member' AND target_user_id = ? LIMIT 1`,
      )
      .get(userId) as { hit: number } | undefined;
    return row !== undefined;
  }

  function attachToSoleTenant(userId: string): void {
    if (membership(userId) || wasRemovedFromTenant(userId)) return;
    const tenantId = soleTenantId();
    if (!tenantId) return;
    const user = deps.db
      .prepare(`SELECT id, email, email_verified FROM users WHERE id = ?`)
      .get(userId) as { id: string; email: string | null; email_verified: number } | undefined;
    if (!user || user.email_verified !== 1) return;
    const invite = user.email
      ? (deps.db
          .prepare(
            `SELECT id, role, quota_class, invited_by FROM invites
             WHERE tenant_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL
               AND expires_at > ?`,
          )
          .get(tenantId, user.email, now()) as
          { id: string; role: Role; quota_class: string; invited_by: string } | undefined)
      : undefined;
    // 点名邀请优先于邀请码：邮箱是管理员写死的，码只是同一段时间里谁先来。
    const codeJoin = user.email && !invite ? pendingCodeJoin(tenantId, user.email) : undefined;
    deps.db
      .prepare(
        `INSERT INTO memberships (user_id, tenant_id, role, quota_class, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        userId,
        tenantId,
        invite?.role ?? codeJoin?.role ?? 'member',
        invite?.quota_class || codeJoin?.quota_class || 'default',
        now(),
      );
    if (invite) {
      deps.db.prepare(`UPDATE invites SET accepted_at = ? WHERE id = ?`).run(now(), invite.id);
      recordAudit(invite.invited_by, 'add-member', { targetUserId: userId });
    } else if (codeJoin) {
      deps.db
        .prepare(`UPDATE invite_code_redemptions SET accepted_at = ? WHERE id = ?`)
        .run(now(), codeJoin.id);
      recordAudit(codeJoin.invited_by, 'add-member', { targetUserId: userId });
    }
  }

  function attachVerifiedUsers(): void {
    if (!soleTenantId()) return;
    const rows = deps.db
      .prepare(
        `SELECT u.id FROM users u
         WHERE u.email_verified = 1
           AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)
           AND NOT EXISTS (
             SELECT 1 FROM identity_audit a
             WHERE a.action = 'remove-member' AND a.target_user_id = u.id
           )`,
      )
      .all() as { id: string }[];
    for (const row of rows) attachToSoleTenant(row.id);
  }

  function sessionMembership(userId: string): MembershipRow | undefined {
    attachToSoleTenant(userId);
    return membership(userId);
  }

  function effectiveQuota(userId: string): { used: number; limit: number } | undefined {
    const mem = membership(userId);
    if (!mem) return undefined;
    const row = deps.db
      .prepare(
        `SELECT tokens_used, tokens_limit, quota_override, period_month
         FROM quota_accounts WHERE tenant_id = ? AND user_id = ?`,
      )
      .get(mem.tenant_id, userId) as
      | {
          tokens_used: number;
          tokens_limit: number;
          quota_override: number;
          period_month: string | null;
        }
      | undefined;
    const classRow = deps.db
      .prepare(`SELECT tokens_limit FROM quota_classes WHERE tenant_id = ? AND name = ?`)
      .get(mem.tenant_id, mem.quota_class || 'default') as { tokens_limit: number } | undefined;
    const classLimit = classRow?.tokens_limit ?? 0;
    const currentPeriod = periodKey(now());
    const rolledOver =
      row !== undefined && row.period_month !== null && row.period_month !== currentPeriod;
    const used = rolledOver ? 0 : (row?.tokens_used ?? 0);
    const limit = row && Number(row.quota_override) === 1 ? row.tokens_limit : classLimit;
    return { used, limit };
  }

  /**
   * 计费周期键（UTC YYYY-MM）。`quota_accounts.tokens_used` 与 `quota_notices` 共用此键：
   * 跨自然月自动滚零，提醒也随之重新可发。
   */
  function periodKey(at: number): string {
    return new Date(at).toISOString().slice(0, 7);
  }

  function tenantSettingsRow(tenantId: string): {
    warn_member: number;
    warn_percent: number;
    warn_admin: number;
  } {
    const row = deps.db
      .prepare(
        `SELECT warn_member, warn_percent, warn_admin FROM tenant_settings WHERE tenant_id = ?`,
      )
      .get(tenantId) as
      { warn_member: number; warn_percent: number; warn_admin: number } | undefined;
    if (row) return row;
    deps.db
      .prepare(
        `INSERT OR IGNORE INTO tenant_settings (tenant_id, warn_member, warn_percent, warn_admin)
         VALUES (?, 1, 80, 1)`,
      )
      .run(tenantId);
    return { warn_member: 1, warn_percent: 80, warn_admin: 1 };
  }

  /** 这一期里这条提醒发过没有。发过返回 false，没发过就**占位并返回 true**。 */
  function claimNotice(tenantId: string, userId: string, kind: 'warn' | 'exhausted'): boolean {
    const period = periodKey(now());
    const seen = deps.db
      .prepare(
        `SELECT 1 AS hit FROM quota_notices
         WHERE tenant_id = ? AND user_id = ? AND kind = ? AND period = ?`,
      )
      .get(tenantId, userId, kind, period) as { hit: number } | undefined;
    if (seen) return false;
    deps.db
      .prepare(
        `INSERT INTO quota_notices (tenant_id, user_id, kind, period, sent_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(tenantId, userId, kind, period, now());
    return true;
  }

  function adminEmails(tenantId: string): readonly string[] {
    const rows = deps.db
      .prepare(
        `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
         WHERE m.tenant_id = ? AND m.role = 'admin' AND u.email IS NOT NULL`,
      )
      .all(tenantId) as { email: string }[];
    return rows.map((row) => row.email);
  }

  /**
   * 额度提醒（11 §13.10 B'）。**用尽不会自动换便宜模型（Q11），所以必须提前说**——
   * 否则用户的第一感知是任务跑一半停住。
   *
   * 邮件里只有 used / limit 两个数字，没有任务、产物或 prompt。
   */
  function maybeWarnQuota(tenantId: string, userId: string): void {
    const q = effectiveQuota(userId);
    if (!q || q.limit <= 0) return;
    const settings = tenantSettingsRow(tenantId);
    const user = deps.db.prepare(`SELECT email FROM users WHERE id = ?`).get(userId) as
      { email: string | null } | undefined;
    const mem = membership(userId);
    const optedOut = Number(mem?.warn_opt_out ?? 0) === 1;

    if (q.used >= q.limit) {
      if (!claimNotice(tenantId, userId, 'exhausted')) return;
      if (user?.email && !optedOut) {
        sendMail(deps.mailer, {
          to: user.email,
          template: 'quota-exhausted',
          used: q.used,
          limit: q.limit,
        });
      }
      if (settings.warn_admin === 1) {
        for (const to of adminEmails(tenantId)) {
          sendMail(deps.mailer, {
            to,
            template: 'quota-exhausted',
            used: q.used,
            limit: q.limit,
            ...(user?.email ? { subject: user.email } : {}),
          });
        }
      }
      return;
    }

    if (settings.warn_member !== 1 || optedOut || !user?.email) return;
    if (q.used * 100 < q.limit * settings.warn_percent) return;
    if (!claimNotice(tenantId, userId, 'warn')) return;
    sendMail(deps.mailer, {
      to: user.email,
      template: 'quota-warn',
      used: q.used,
      limit: q.limit,
    });
  }

  function tenantName(tenantId: string): string {
    const row = deps.db.prepare(`SELECT name FROM tenants WHERE id = ?`).get(tenantId) as
      { name: string } | undefined;
    return row?.name ?? tenantId;
  }

  function inviteView(id: string): AdminInvite {
    const row = deps.db
      .prepare(
        `SELECT i.id, i.email, i.role, i.quota_class, i.created_at, i.expires_at,
                u.email AS by_email
         FROM invites i LEFT JOIN users u ON u.id = i.invited_by
         WHERE i.id = ?`,
      )
      .get(id) as {
      id: string;
      email: string;
      role: Role;
      quota_class: string;
      created_at: number;
      expires_at: number;
      by_email: string | null;
    };
    return {
      id: row.id,
      channel: 'email',
      email: row.email,
      role: row.role,
      quotaClass: row.quota_class || 'default',
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      ...(row.by_email ? { invitedByEmail: row.by_email } : {}),
    };
  }

  interface InviteRow {
    id: string;
    tenant_id: string;
    email: string;
    role: Role;
    quota_class: string;
    invited_by: string;
    expires_at: number;
    accepted_at: number | null;
    revoked_at: number | null;
  }

  function requireLiveInvite(token: string): InviteRow {
    const row = deps.db
      .prepare(
        `SELECT id, tenant_id, email, role, quota_class, invited_by, expires_at, accepted_at, revoked_at
         FROM invites WHERE token_hash = ?`,
      )
      .get(sha256Hex(token)) as InviteRow | undefined;
    if (!row || row.revoked_at !== null) {
      throw new IdentityError('not-found', '邀请链接无效或已被撤回。');
    }
    if (row.accepted_at !== null) throw new IdentityError('conflict', '这条邀请已经被接受了。');
    if (row.expires_at < now())
      throw new IdentityError('expired', '邀请链接已过期，请让管理员重发。');
    return row;
  }

  interface InviteCodeRow {
    id: string;
    tenant_id: string;
    role: Role;
    quota_class: string;
    max_uses: number;
    use_count: number;
    invited_by: string;
    expires_at: number;
    revoked_at: number | null;
  }

  function changesOf(res: unknown): number {
    return Number((res as { changes?: number | bigint } | undefined)?.changes ?? 0);
  }

  function requireMailbox(raw: string): string {
    const email = raw.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new IdentityError('invalid', '请输入有效的邮箱地址。');
    }
    return email;
  }

  function parseMaxUses(value: number | undefined): number {
    if (value === undefined) return 1;
    if (!Number.isInteger(value) || value < 0 || value > 10_000) {
      throw new IdentityError('invalid', '可用次数要是 0 到 10000 的整数，0 表示不限。');
    }
    return value;
  }

  function loadInviteCode(raw: string): InviteCodeRow {
    const normalized = normalizeInviteCode(raw);
    if (!inviteCodeIsWellFormed(normalized)) {
      throw new IdentityError('invalid', '邀请码是 8 位，形如 ABCD-2345。');
    }
    const row = deps.db
      .prepare(
        `SELECT id, tenant_id, role, quota_class, max_uses, use_count, invited_by, expires_at, revoked_at
         FROM invite_codes WHERE code_hash = ?`,
      )
      .get(sha256Hex(normalized)) as InviteCodeRow | undefined;
    if (!row || row.revoked_at !== null) {
      throw new IdentityError('not-found', '邀请码无效或已被撤回。');
    }
    if (row.expires_at < now()) {
      throw new IdentityError('expired', '邀请码已过期，请让管理员换一个。');
    }
    return row;
  }

  function codeRedemption(
    codeId: string,
    email: string,
  ): { id: string; accepted_at: number | null } | undefined {
    return deps.db
      .prepare(
        `SELECT id, accepted_at FROM invite_code_redemptions WHERE code_id = ? AND email = ?`,
      )
      .get(codeId, email) as { id: string; accepted_at: number | null } | undefined;
  }

  /** 这个邮箱已经占过名额时，次数用完也允许把验证走完。 */
  function codeHasRoom(row: InviteCodeRow, email?: string): boolean {
    if (email && codeRedemption(row.id, email)) return true;
    return row.max_uses === 0 || row.use_count < row.max_uses;
  }

  function claimCodeUse(codeId: string): void {
    const changed = changesOf(
      deps.db
        .prepare(
          `UPDATE invite_codes SET use_count = use_count + 1
           WHERE id = ? AND revoked_at IS NULL AND expires_at > ?
             AND (max_uses = 0 OR use_count < max_uses)`,
        )
        .run(codeId, now()),
    );
    if (changed !== 1) throw new IdentityError('conflict', '这个邀请码已经用完了。');
  }

  function releaseCodeUse(codeId: string): void {
    deps.db
      .prepare(`UPDATE invite_codes SET use_count = use_count - 1 WHERE id = ? AND use_count > 0`)
      .run(codeId);
  }

  function reserveRedemption(
    row: InviteCodeRow,
    email: string,
    userId: string | undefined,
    accepted: boolean,
  ): { id: string; created: boolean } {
    const prior = codeRedemption(row.id, email);
    if (prior) {
      if (userId) {
        deps.db
          .prepare(
            `UPDATE invite_code_redemptions SET user_id = ? WHERE id = ? AND user_id IS NULL`,
          )
          .run(userId, prior.id);
      }
      if (accepted && prior.accepted_at === null) {
        deps.db
          .prepare(`UPDATE invite_code_redemptions SET accepted_at = ? WHERE id = ?`)
          .run(now(), prior.id);
      }
      return { id: prior.id, created: false };
    }
    claimCodeUse(row.id);
    const id = newId('ivr');
    try {
      deps.db
        .prepare(
          `INSERT INTO invite_code_redemptions
             (id, code_id, email, user_id, created_at, accepted_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, row.id, email, userId ?? null, now(), accepted ? now() : null);
    } catch (err) {
      releaseCodeUse(row.id);
      throw err;
    }
    return { id, created: true };
  }

  function pendingCodeJoin(
    tenantId: string,
    email: string,
  ): { id: string; role: Role; quota_class: string; invited_by: string } | undefined {
    return deps.db
      .prepare(
        `SELECT r.id AS id, c.role AS role, c.quota_class AS quota_class, c.invited_by AS invited_by
         FROM invite_code_redemptions r
         JOIN invite_codes c ON c.id = r.code_id
         WHERE r.email = ? AND r.accepted_at IS NULL
           AND c.tenant_id = ? AND c.revoked_at IS NULL AND c.expires_at > ?
         ORDER BY r.created_at DESC
         LIMIT 1`,
      )
      .get(email, tenantId, now()) as
      { id: string; role: Role; quota_class: string; invited_by: string } | undefined;
  }

  function assertCanJoinByCode(userId: string, tenantId: string): void {
    if (wasRemovedFromTenant(userId)) {
      throw new IdentityError('forbidden', '你已被移出这个租户，邀请码不能把你加回来。');
    }
    const other = membership(userId);
    if (other && other.tenant_id !== tenantId) {
      throw new IdentityError('other-tenant', '你已经属于另一个租户，要换租户得先退出。');
    }
    if (other) throw new IdentityError('conflict', '你已经是本租户成员了。');
  }

  function codeInviteView(id: string): AdminInvite {
    const row = deps.db
      .prepare(
        `SELECT c.id, c.role, c.quota_class, c.max_uses, c.use_count, c.code_enc,
                c.created_at, c.expires_at, u.email AS by_email,
                (SELECT COUNT(*) FROM invite_code_redemptions r
                  WHERE r.code_id = c.id AND r.accepted_at IS NULL) AS pending
         FROM invite_codes c LEFT JOIN users u ON u.id = c.invited_by
         WHERE c.id = ?`,
      )
      .get(id) as {
      id: string;
      role: Role;
      quota_class: string;
      max_uses: number;
      use_count: number;
      code_enc: string;
      created_at: number;
      expires_at: number;
      by_email: string | null;
      pending: number;
    };
    let code: string | undefined;
    try {
      code = formatInviteCode(decryptSecret(deps.masterKey, row.code_enc));
    } catch {
      code = undefined;
    }
    return {
      id: row.id,
      channel: 'code',
      ...(code ? { code } : {}),
      role: row.role,
      quotaClass: row.quota_class || 'default',
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      maxUses: Number(row.max_uses),
      useCount: Number(row.use_count),
      pendingCount: Number(row.pending),
      ...(row.by_email ? { invitedByEmail: row.by_email } : {}),
    };
  }

  function insertFreshCode(
    tenantId: string,
    role: Role,
    quotaClass: string,
    maxUses: number,
    actorId: string,
  ): string {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const raw = randomInviteCode();
      const id = newId('ivc');
      try {
        deps.db
          .prepare(
            `INSERT INTO invite_codes
               (id, tenant_id, code_hash, code_enc, role, quota_class, max_uses, use_count,
                invited_by, created_at, expires_at, revoked_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL)`,
          )
          .run(
            id,
            tenantId,
            sha256Hex(raw),
            encryptSecret(deps.masterKey, raw),
            role,
            quotaClass,
            maxUses,
            actorId,
            now(),
            now() + INVITE_TTL_MS,
          );
        return id;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!/UNIQUE/i.test(message)) throw err;
      }
    }
    throw new IdentityError('conflict', '邀请码没有生成成功，请再试一次。');
  }

  function resendVerificationMail(email: string, continuation?: string): void {
    const user = findUserByIdentifier(email);
    if (!user || user.email_verified) return;
    const recent = deps.db
      .prepare(
        `SELECT expires_at FROM email_tokens WHERE user_id = ? AND purpose = 'verify' ORDER BY expires_at DESC LIMIT 1`,
      )
      .get(user.id) as { expires_at: number } | undefined;
    if (recent && recent.expires_at - EMAIL_TOKEN_TTL_MS > now() - 60_000) {
      throw new IdentityError('locked', '请稍等一分钟再重发验证邮件。');
    }
    const token = randomSecret();
    deps.db
      .prepare(
        `UPDATE email_tokens SET consumed_at = ? WHERE user_id = ? AND purpose = 'verify' AND consumed_at IS NULL`,
      )
      .run(now(), user.id);
    deps.db
      .prepare(
        `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at) VALUES (?, ?, 'verify', ?, ?, NULL)`,
      )
      .run(newId('em'), user.id, sha256Hex(token), now() + EMAIL_TOKEN_TTL_MS);
    const next = desktopContinuation(continuation);
    sendMail(deps.mailer, {
      to: user.email!,
      template: 'verify',
      token,
      ...(next ? { continuation: next } : {}),
    });
  }

  function completeCodeRedeemNew(
    row: InviteCodeRow,
    email: string,
    passwordHash: string,
    continuation?: string,
  ): InviteCodeRedeemResult {
    if (findUserByIdentifier(email)) {
      throw new IdentityError('conflict', '这个邮箱已经注册过。');
    }
    const reserved = reserveRedemption(row, email, undefined, false);
    const userId = newId('usr');
    try {
      deps.db
        .prepare(
          `INSERT INTO users (id, email, phone, password_hash, email_verified, must_change_password, created_at)
           VALUES (?, ?, NULL, ?, 0, 0, ?)`,
        )
        .run(userId, email, passwordHash, now());
      deps.db
        .prepare(`UPDATE invite_code_redemptions SET user_id = ? WHERE id = ?`)
        .run(userId, reserved.id);
      const token = randomSecret();
      deps.db
        .prepare(
          `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at)
           VALUES (?, ?, 'verify', ?, ?, NULL)`,
        )
        .run(newId('em'), userId, sha256Hex(token), now() + EMAIL_TOKEN_TTL_MS);
      const next = desktopContinuation(continuation);
      sendMail(deps.mailer, {
        to: email,
        template: 'verify',
        token,
        ...(next ? { continuation: next } : {}),
      });
    } catch (err) {
      deps.db.prepare(`DELETE FROM email_tokens WHERE user_id = ?`).run(userId);
      deps.db.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
      if (reserved.created) {
        deps.db.prepare(`DELETE FROM invite_code_redemptions WHERE id = ?`).run(reserved.id);
        releaseCodeUse(row.id);
      }
      throw err;
    }
    return {
      status: 'verify-email',
      undo: {
        userId,
        redemptionId: reserved.id,
        codeId: row.id,
        createdUser: true,
      },
    };
  }

  function completeCodeRedeemExisting(
    row: InviteCodeRow,
    user: UserRow,
    email: string,
    continuation?: string,
  ): InviteCodeRedeemResult {
    assertCanJoinByCode(user.id, row.tenant_id);
    if (user.email_verified === 1) {
      reserveRedemption(row, email, user.id, true);
      deps.db
        .prepare(
          `INSERT INTO memberships (user_id, tenant_id, role, quota_class, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(user.id, row.tenant_id, row.role, row.quota_class || 'default', now());
      recordAudit(row.invited_by, 'add-member', { targetUserId: user.id });
      return { status: 'joined' };
    }
    const reserved = reserveRedemption(row, email, user.id, false);
    try {
      resendVerificationMail(email, continuation);
    } catch (err) {
      if (!(err instanceof IdentityError) || err.code !== 'locked') throw err;
    }
    return {
      status: 'verify-email',
      ...(reserved.created
        ? {
            undo: {
              userId: user.id,
              redemptionId: reserved.id,
              codeId: row.id,
              createdUser: false,
            },
          }
        : {}),
    };
  }

  function redeemInviteCodePrepared(
    input: { code: string; email: string; password?: string; continuation?: string },
    hashNew: (password: string) => string,
    passwordMatches: (password: string, passwordHash: string) => boolean,
  ): InviteCodeRedeemResult {
    const email = requireMailbox(input.email);
    const row = loadInviteCode(input.code);
    if (!codeHasRoom(row, email)) {
      throw new IdentityError('conflict', '这个邀请码已经用完了。');
    }
    const password = input.password ?? '';
    if (!password) {
      throw new IdentityError(
        'needs-password',
        '请填写密码。新账号用它设置密码，已有账号填当前密码。邀请码不会改掉已有密码。',
      );
    }
    const existing = findUserByIdentifier(email);
    if (!existing) {
      assertPasswordStrength(password);
      return completeCodeRedeemNew(row, email, hashNew(password), input.continuation);
    }
    if (!passwordMatches(password, existing.password_hash)) {
      throw new IdentityError('invalid-credentials', '邮箱或密码不对。');
    }
    return completeCodeRedeemExisting(row, existing, email, input.continuation);
  }

  function requireAdmin(actorId: string): MembershipRow {
    const actor = membership(actorId);
    if (actor?.role !== 'admin') {
      throw new IdentityError('forbidden', '只有管理员能做这个操作。');
    }
    return actor;
  }

  function recordAudit(
    actorId: string,
    action: IdentityAuditAction,
    extras?: { readonly targetUserId?: string; readonly targetRef?: string },
  ): void {
    deps.db
      .prepare(
        `INSERT INTO identity_audit (id, at, actor_user_id, action, target_user_id, target_ref)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId('aud'),
        now(),
        actorId,
        action,
        extras?.targetUserId ?? null,
        extras?.targetRef ?? null,
      );
  }

  function readSensitiveSummary(tenantId: string): PolicyPackSensitive | undefined {
    const row = deps.db
      .prepare(
        `SELECT version, enabled, execution_mode FROM tenant_sensitive_policies WHERE tenant_id = ?`,
      )
      .get(tenantId) as { version: number; enabled: number; execution_mode: string } | undefined;
    if (!row) return undefined;
    return {
      enabled: row.enabled === 1,
      executionMode: row.execution_mode === 'local' ? 'local' : 'cloud',
      policyVersion: row.version,
    };
  }

  function isoWeekBucket(ms: number): string {
    const d = new Date(ms);
    const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
    return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function recentIsoWeekBuckets(ms: number, count: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const b = isoWeekBucket(ms - i * 7 * 86_400_000);
      if (!out.includes(b)) out.push(b);
    }
    return out;
  }

  function packRowToView(row: {
    id: string;
    payload_json: string;
    kid: string;
    issued_at: number;
    expires_at: number;
    revoked_at: number | null;
    actor_email: string | null;
    actor_phone: string | null;
  }): AdminPolicyPackView {
    const payload = parsePolicyPackPayload(row.payload_json);
    return {
      id: row.id,
      kid: row.kid,
      issuedAt: row.issued_at,
      expiresAt: row.expires_at,
      ...(payload?.graceUntil !== undefined ? { graceUntil: payload.graceUntil } : {}),
      disabledModels: payload?.models.disabled ?? [],
      disabledProfiles: payload?.disabledProfiles ?? [],
      allowCustom: payload?.models.allowCustom ?? true,
      ...(payload?.models.reason ? { reason: payload.models.reason } : {}),
      allowManagedHooksOnly: payload?.allowManagedHooksOnly ?? false,
      disableShare: payload?.disableShare ?? false,
      disableSlots: payload?.disableSlots ?? false,
      forceAudit: payload?.forceAudit ?? false,
      disableOfficialHub: payload?.disableOfficialHub ?? false,
      revoked: row.revoked_at !== null,
      ...(row.actor_email ? { actorEmail: row.actor_email } : {}),
      ...(row.actor_phone ? { actorPhone: row.actor_phone } : {}),
    };
  }

  function issueAccess(user: UserRow, deviceId: string, role: Role, tenant: string): string {
    const iat = Math.floor(now() / 1000);
    const claims: AccessClaims = {
      aud: tenant === 'none' ? 'evowork-personal' : 'evowork-enterprise',
      position: 'general',
      data_scope: 'self',
      sub: user.id,
      tenant,
      iat,
      exp: iat + ACCESS_TTL_SEC,
      scope: 'gateway',
      quotaClass: membership(user.id)?.quota_class ?? 'default',
      deviceId,
      role,
    };
    return signAccessToken(deps.keys.privatePem, claims, deps.keys.kid);
  }

  function issueRefresh(userId: string, deviceId: string): string {
    const raw = randomSecret();
    deps.db
      .prepare(
        `INSERT INTO refresh_tokens (id, user_id, device_id, token_hash, expires_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, NULL)`,
      )
      .run(newId('rt'), userId, deviceId, sha256Hex(raw), now() + REFRESH_TTL_SEC * 1000);
    return raw;
  }

  function touchDevice(
    userId: string,
    deviceId: string,
    meta: { name?: string; platform?: string },
  ): void {
    const existing = deps.db
      .prepare(`SELECT id FROM devices WHERE user_id = ? AND id = ?`)
      .get(userId, deviceId) as { id: string } | undefined;
    if (existing) {
      deps.db
        .prepare(
          `UPDATE devices SET last_seen_at = ?, revoked_at = NULL WHERE user_id = ? AND id = ?`,
        )
        .run(now(), userId, deviceId);
      return;
    }
    deps.db
      .prepare(
        `INSERT INTO devices (id, user_id, name, platform, last_seen_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, NULL)`,
      )
      .run(deviceId, userId, meta.name ?? 'device', meta.platform ?? 'unknown', now());
  }

  function failLogin(identifier: string): never {
    const key = normalizeIdentifier(identifier);
    deps.db
      .prepare(`INSERT INTO login_attempts (identifier, at, ok) VALUES (?, ?, 0)`)
      .run(key, now());
    throw new IdentityError('invalid-credentials', '邮箱或密码不对。');
  }

  function locked(identifier: string): boolean {
    const key = normalizeIdentifier(identifier);
    const since = now() - LOGIN_WINDOW_MS;
    const row = deps.db
      .prepare(
        `SELECT COUNT(*) AS n FROM login_attempts WHERE identifier = ? AND at >= ? AND ok = 0`,
      )
      .get(key, since) as { n: number };
    return Number(row.n) >= LOGIN_MAX_FAILS;
  }

  function completeSignup(
    input: { email: string; continuation?: string },
    passwordHash: string,
  ): { userId: string } {
    const email = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new IdentityError('invalid', '请输入有效的邮箱地址。');
    if (findUserByIdentifier(email)) {
      throw new IdentityError('conflict', '这个邮箱已经注册过。');
    }
    const userId = newId('usr');
    deps.db
      .prepare(
        `INSERT INTO users (id, email, phone, password_hash, email_verified, must_change_password, created_at)
       VALUES (?, ?, NULL, ?, 0, 0, ?)`,
      )
      .run(userId, email, passwordHash, now());
    const token = randomSecret();
    deps.db
      .prepare(
        `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at)
       VALUES (?, ?, 'verify', ?, ?, NULL)`,
      )
      .run(newId('em'), userId, sha256Hex(token), now() + EMAIL_TOKEN_TTL_MS);
    sendMail(deps.mailer, {
      to: email,
      template: 'verify',
      token,
      ...(desktopContinuation(input.continuation)
        ? { continuation: desktopContinuation(input.continuation)! }
        : {}),
    });
    return { userId };
  }

  function completeLogin(
    user: UserRow,
    input: {
      identifier: string;
      deviceId: string;
      deviceName?: string;
      platform?: string;
    },
  ): {
    userId: string;
    accessToken: string;
    refreshToken: string;
    mustChangePassword: boolean;
    role: Role;
    tenantId: string | null;
  } {
    if (!user.email_verified) {
      throw new IdentityError('unverified', '请先验证邮箱。');
    }
    deps.db
      .prepare(`INSERT INTO login_attempts (identifier, at, ok) VALUES (?, ?, 1)`)
      .run(normalizeIdentifier(input.identifier), now());
    const mem = sessionMembership(user.id);
    const role: Role = mem?.role ?? 'member';
    const tenantId = mem?.tenant_id ?? null;
    touchDevice(user.id, input.deviceId, {
      ...(input.deviceName !== undefined ? { name: input.deviceName } : {}),
      ...(input.platform !== undefined ? { platform: input.platform } : {}),
    });
    return {
      userId: user.id,
      accessToken: issueAccess(user, input.deviceId, role, tenantId ?? 'none'),
      refreshToken: issueRefresh(user.id, input.deviceId),
      mustChangePassword: user.must_change_password === 1,
      role,
      tenantId,
    };
  }

  function completeResetPassword(token: string, passwordHash: string): void {
    const row = deps.db
      .prepare(
        `SELECT id, user_id, expires_at, consumed_at FROM email_tokens WHERE token_hash = ? AND purpose = 'reset'`,
      )
      .get(sha256Hex(token)) as
      { id: string; user_id: string; expires_at: number; consumed_at: number | null } | undefined;
    if (!row || row.consumed_at !== null) throw new IdentityError('not-found', '重置链接无效。');
    if (row.expires_at < now()) throw new IdentityError('expired', '重置链接已过期。');
    deps.db.prepare(`UPDATE email_tokens SET consumed_at = ? WHERE id = ?`).run(now(), row.id);
    deps.db
      .prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`)
      .run(passwordHash, row.user_id);
    deps.db
      .prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`)
      .run(now(), row.user_id);
    deps.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(row.user_id);
    deps.db
      .prepare(
        `UPDATE email_tokens SET consumed_at = ? WHERE user_id = ? AND purpose = 'reset' AND consumed_at IS NULL`,
      )
      .run(now(), row.user_id);
  }

  function completeChangePassword(userId: string, passwordHash: string): void {
    deps.db
      .prepare(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`)
      .run(passwordHash, userId);
    deps.db
      .prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`)
      .run(now(), userId);
    deps.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  }

  function completeDeleteAccount(userId: string): void {
    const mem = membership(userId);
    if (mem?.role === 'admin' && adminCount(mem.tenant_id) <= 1) {
      throw new IdentityError('last-admin', '最后一名管理员不能注销自己。请先把管理员授给别人。');
    }
    deps.db
      .prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ?`)
      .run(now(), userId);
    deps.db.prepare(`UPDATE devices SET revoked_at = ? WHERE user_id = ?`).run(now(), userId);
    deps.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
    deps.db.prepare(`DELETE FROM auth_codes WHERE user_id = ?`).run(userId);
    deps.db.prepare(`DELETE FROM email_tokens WHERE user_id = ?`).run(userId);
    deps.db.prepare(`DELETE FROM memberships WHERE user_id = ?`).run(userId);
    deps.db.prepare(`DELETE FROM quota_accounts WHERE user_id = ?`).run(userId);
    deps.db.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
  }

  function completeAcceptInvite(token: string, passwordHash?: string): { userId: string } {
    const row = requireLiveInvite(token);
    let user = findUserByIdentifier(row.email);
    if (!user) {
      if (!passwordHash) {
        throw new IdentityError('needs-password', '这个邮箱还没有账号，请设置一个密码。');
      }
      const userId = newId('usr');
      deps.db
        .prepare(
          `INSERT INTO users (id, email, phone, password_hash, email_verified, must_change_password, created_at)
           VALUES (?, ?, NULL, ?, 1, 0, ?)`,
        )
        .run(userId, row.email, passwordHash, now());
      user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as UserRow;
    }
    // 注册过但一直没验邮箱的人，点开邀请信同样证明了对这个邮箱的控制权。
    // 不在这里把 email_verified 翻过来，就会出现一个**管理员看得到、本人登不进**
    // 的成员：signup 的"未验证"是对的，acceptInvite 的"加进租户"也是对的，
    // 合起来才是错的（CLAUDE.md §9.1）。
    if (user.email_verified !== 1) {
      deps.db.prepare(`UPDATE users SET email_verified = 1 WHERE id = ?`).run(user.id);
    }
    const other = membership(user.id);
    if (other && other.tenant_id !== row.tenant_id) {
      throw new IdentityError('other-tenant', '你已经属于另一个租户，要换租户得先退出。');
    }
    if (!other) {
      deps.db
        .prepare(
          `INSERT INTO memberships (user_id, tenant_id, role, quota_class, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(user.id, row.tenant_id, row.role, row.quota_class || 'default', now());
    }
    deps.db.prepare(`UPDATE invites SET accepted_at = ? WHERE id = ?`).run(now(), row.id);
    recordAudit(row.invited_by, 'add-member', { targetUserId: user.id });
    return { userId: user.id };
  }

  return {
    /**
     * Q38：库里 0 个 admin 时才消费明文密码。已有 admin 时忽略，不重置。
     */
    bootstrap(config: BootstrapConfig): { created: boolean; tenantId: string } {
      const existing = deps.db
        .prepare(`SELECT tenant_id FROM memberships WHERE role = 'admin' LIMIT 1`)
        .get() as { tenant_id: string } | undefined;
      if (existing) {
        return { created: false, tenantId: existing.tenant_id };
      }
      if (!config.password || (!config.email && !config.phone)) {
        throw new IdentityError('not-found', '引导配置缺少密码，以及邮箱或手机号。');
      }
      const tenantId = newId('ten');
      deps.db
        .prepare(`INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)`)
        .run(tenantId, config.tenantName, now());
      const userId = newId('usr');
      deps.db
        .prepare(
          `INSERT INTO users (id, email, phone, password_hash, email_verified, must_change_password, created_at)
         VALUES (?, ?, ?, ?, 1, 1, ?)`,
        )
        .run(
          userId,
          config.email ?? null,
          config.phone ?? null,
          hashPassword(config.password, deps.argon),
          now(),
        );
      deps.db
        .prepare(
          `INSERT INTO memberships (user_id, tenant_id, role, created_at) VALUES (?, ?, 'admin', ?)`,
        )
        .run(userId, tenantId, now());
      deps.db
        .prepare(
          `INSERT OR IGNORE INTO quota_classes (tenant_id, name, tokens_limit) VALUES (?, 'default', 0)`,
        )
        .run(tenantId);
      return { created: true, tenantId };
    },

    signup(input: { email: string; password: string; continuation?: string }): { userId: string } {
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        throw new IdentityError('invalid', '请输入有效的邮箱地址。');
      assertPasswordStrength(input.password);
      if (findUserByIdentifier(email)) {
        throw new IdentityError('conflict', '这个邮箱已经注册过。');
      }
      return completeSignup(input, hashPassword(input.password, deps.argon));
    },

    async signupAsync(input: {
      email: string;
      password: string;
      continuation?: string;
    }): Promise<{ userId: string }> {
      const email = input.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        throw new IdentityError('invalid', '请输入有效的邮箱地址。');
      assertPasswordStrength(input.password);
      if (findUserByIdentifier(email)) {
        throw new IdentityError('conflict', '这个邮箱已经注册过。');
      }
      const passwordHash = await hashPasswordAsync(input.password, deps.argon);
      return completeSignup(input, passwordHash);
    },

    resendVerification(email: string, continuation?: string): void {
      resendVerificationMail(email, continuation);
    },

    verifyEmail(token: string): void {
      const row = deps.db
        .prepare(
          `SELECT id, user_id, expires_at, consumed_at FROM email_tokens WHERE token_hash = ? AND purpose = 'verify'`,
        )
        .get(sha256Hex(token)) as
        { id: string; user_id: string; expires_at: number; consumed_at: number | null } | undefined;
      if (!row || row.consumed_at !== null) throw new IdentityError('not-found', '验证链接无效。');
      if (row.expires_at < now()) throw new IdentityError('expired', '验证链接已过期。');
      deps.db.prepare(`UPDATE email_tokens SET consumed_at = ? WHERE id = ?`).run(now(), row.id);
      deps.db.prepare(`UPDATE users SET email_verified = 1 WHERE id = ?`).run(row.user_id);
      attachToSoleTenant(row.user_id);
    },

    requestPasswordReset(email: string, continuation?: string): void {
      const user = findUserByIdentifier(email);
      // 不暴露「这个邮箱在不在」—— 没用户也假装发出去了
      if (!user?.email) return;
      const recent = deps.db
        .prepare(
          `SELECT expires_at FROM email_tokens WHERE user_id = ? AND purpose = 'reset' ORDER BY expires_at DESC LIMIT 1`,
        )
        .get(user.id) as { expires_at: number } | undefined;
      // 60 秒冷却：静默跳过重复发信，既防 SMTP 轰炸也不泄露邮箱存在性
      if (recent && recent.expires_at - EMAIL_TOKEN_TTL_MS > now() - 60_000) {
        return;
      }
      const token = randomSecret();
      deps.db
        .prepare(
          `INSERT INTO email_tokens (id, user_id, purpose, token_hash, expires_at, consumed_at)
         VALUES (?, ?, 'reset', ?, ?, NULL)`,
        )
        .run(newId('em'), user.id, sha256Hex(token), now() + EMAIL_TOKEN_TTL_MS);
      sendMail(deps.mailer, {
        to: user.email,
        template: 'reset',
        token,
        ...(desktopContinuation(continuation)
          ? { continuation: desktopContinuation(continuation)! }
          : {}),
      });
    },

    resetPassword(token: string, next: string): void {
      assertPasswordStrength(next);
      const row = deps.db
        .prepare(
          `SELECT id, expires_at, consumed_at FROM email_tokens WHERE token_hash = ? AND purpose = 'reset'`,
        )
        .get(sha256Hex(token)) as
        { id: string; expires_at: number; consumed_at: number | null } | undefined;
      if (!row || row.consumed_at !== null) throw new IdentityError('not-found', '重置链接无效。');
      if (row.expires_at < now()) throw new IdentityError('expired', '重置链接已过期。');
      completeResetPassword(token, hashPassword(next, deps.argon));
    },

    async resetPasswordAsync(token: string, next: string): Promise<void> {
      assertPasswordStrength(next);
      const row = deps.db
        .prepare(
          `SELECT id, expires_at, consumed_at FROM email_tokens WHERE token_hash = ? AND purpose = 'reset'`,
        )
        .get(sha256Hex(token)) as
        { id: string; expires_at: number; consumed_at: number | null } | undefined;
      if (!row || row.consumed_at !== null) throw new IdentityError('not-found', '重置链接无效。');
      if (row.expires_at < now()) throw new IdentityError('expired', '重置链接已过期。');
      const passwordHash = await hashPasswordAsync(next, deps.argon);
      completeResetPassword(token, passwordHash);
    },

    changePassword(userId: string, current: string, next: string): void {
      assertPasswordStrength(next);
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
        UserRow | undefined;
      if (!user || !verifyPassword(current, user.password_hash)) {
        throw new IdentityError('invalid-credentials', '当前密码不对。');
      }
      completeChangePassword(userId, hashPassword(next, deps.argon));
    },

    async changePasswordAsync(userId: string, current: string, next: string): Promise<void> {
      assertPasswordStrength(next);
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
        UserRow | undefined;
      if (!user || !(await verifyPasswordAsync(current, user.password_hash))) {
        throw new IdentityError('invalid-credentials', '当前密码不对。');
      }
      const passwordHash = await hashPasswordAsync(next, deps.argon);
      completeChangePassword(userId, passwordHash);
    },

    rotateSessionTokens(
      userId: string,
      deviceId: string,
    ): { accessToken: string; refreshToken: string } {
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
        UserRow | undefined;
      if (!user) throw new IdentityError('not-found', '账号不存在。');
      const mem = sessionMembership(user.id);
      touchDevice(user.id, deviceId, {});
      return {
        accessToken: issueAccess(user, deviceId, mem?.role ?? 'member', mem?.tenant_id ?? 'none'),
        refreshToken: issueRefresh(user.id, deviceId),
      };
    },

    login(input: {
      identifier: string;
      password: string;
      deviceId: string;
      deviceName?: string;
      platform?: string;
    }): {
      userId: string;
      accessToken: string;
      refreshToken: string;
      mustChangePassword: boolean;
      role: Role;
      tenantId: string | null;
    } {
      if (locked(input.identifier)) {
        throw new IdentityError('locked', '尝试次数过多，请稍后再试。');
      }
      const user = findUserByIdentifier(input.identifier);
      if (!user || !verifyPassword(input.password, user.password_hash)) failLogin(input.identifier);
      return completeLogin(user, input);
    },

    async loginAsync(input: {
      identifier: string;
      password: string;
      deviceId: string;
      deviceName?: string;
      platform?: string;
    }): Promise<{
      userId: string;
      accessToken: string;
      refreshToken: string;
      mustChangePassword: boolean;
      role: Role;
      tenantId: string | null;
    }> {
      if (locked(input.identifier)) {
        throw new IdentityError('locked', '尝试次数过多，请稍后再试。');
      }
      const user = findUserByIdentifier(input.identifier);
      if (!user || !(await verifyPasswordAsync(input.password, user.password_hash))) {
        failLogin(input.identifier);
      }
      return completeLogin(user, input);
    },

    createSession(userId: string): string {
      const raw = randomSecret();
      deps.db
        .prepare(`INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)`)
        .run(sha256Hex(raw), userId, now() + SESSION_TTL_MS);
      return raw;
    },

    userIdFromSession(sessionId: string): string | undefined {
      const row = deps.db
        .prepare(`SELECT user_id, expires_at FROM sessions WHERE id = ?`)
        .get(sha256Hex(sessionId)) as { user_id: string; expires_at: number } | undefined;
      if (!row || row.expires_at < now()) return undefined;
      return row.user_id;
    },

    revokeSession(sessionId: string): void {
      if (!sessionId) return;
      deps.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sha256Hex(sessionId));
    },

    revokeRefreshToken(refreshToken: string, userId?: string): void {
      if (!refreshToken) return;
      if (userId) {
        deps.db
          .prepare(
            `UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND user_id = ? AND revoked_at IS NULL`,
          )
          .run(now(), sha256Hex(refreshToken), userId);
        return;
      }
      deps.db
        .prepare(
          `UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL`,
        )
        .run(now(), sha256Hex(refreshToken));
    },

    startAuthorize(input: {
      userId: string;
      deviceId: string;
      challenge: string;
      redirectUri: string;
    }): { code: string } {
      if (
        !desktopContinuation(
          new URLSearchParams({
            code_challenge: input.challenge,
            redirect_uri: input.redirectUri,
            state: 'validate',
            device_id: input.deviceId,
          }).toString(),
        )
      ) {
        throw new IdentityError('invalid-redirect', '桌面登录只能回调到本机 loopback。');
      }
      const code = randomSecret();
      deps.db
        .prepare(
          `INSERT INTO auth_codes (id, user_id, device_id, challenge, redirect_uri, expires_at, consumed_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(
          sha256Hex(code),
          input.userId,
          input.deviceId,
          input.challenge,
          input.redirectUri,
          now() + AUTH_CODE_TTL_MS,
        );
      return { code };
    },

    exchangeCode(input: {
      code: string;
      verifier: string;
      redirectUri: string;
      deviceId: string;
    }): { accessToken: string; refreshToken: string } {
      const row = deps.db
        .prepare(
          `SELECT user_id, device_id, challenge, redirect_uri, expires_at, consumed_at FROM auth_codes WHERE id = ?`,
        )
        .get(sha256Hex(input.code)) as
        | {
            user_id: string;
            device_id: string;
            challenge: string;
            redirect_uri: string;
            expires_at: number;
            consumed_at: number | null;
          }
        | undefined;
      if (!row || row.consumed_at !== null) throw new IdentityError('not-found', '授权码无效。');
      if (row.expires_at < now()) throw new IdentityError('expired', '授权码已过期。');
      if (row.redirect_uri !== input.redirectUri || row.device_id !== input.deviceId) {
        throw new IdentityError('invalid-redirect', 'redirect_uri 或 device 不匹配。');
      }
      if (!verifyCodeChallenge(input.verifier, row.challenge)) {
        throw new IdentityError('bad-challenge', 'PKCE 校验失败。');
      }
      deps.db
        .prepare(`UPDATE auth_codes SET consumed_at = ? WHERE id = ?`)
        .run(now(), sha256Hex(input.code));
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(row.user_id) as
        UserRow | undefined;
      if (!user) throw new IdentityError('not-found', '账号不存在。');
      const mem = sessionMembership(user.id);
      touchDevice(user.id, input.deviceId, {});
      return {
        accessToken: issueAccess(
          user,
          input.deviceId,
          mem?.role ?? 'member',
          mem?.tenant_id ?? 'none',
        ),
        refreshToken: issueRefresh(user.id, input.deviceId),
      };
    },

    refresh(refreshToken: string): { accessToken: string; refreshToken: string } {
      const row = deps.db
        .prepare(
          `SELECT id, user_id, device_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = ?`,
        )
        .get(sha256Hex(refreshToken)) as
        | {
            id: string;
            user_id: string;
            device_id: string;
            expires_at: number;
            revoked_at: number | null;
          }
        | undefined;
      if (!row || row.revoked_at !== null) {
        throw new IdentityError(
          'expired',
          '登录已过期，请重新登录。这台电脑上的任务和产物不受影响。',
        );
      }
      if (row.expires_at < now()) {
        throw new IdentityError(
          'expired',
          '登录已过期，请重新登录。这台电脑上的任务和产物不受影响。',
        );
      }
      const device = deps.db
        .prepare(`SELECT revoked_at FROM devices WHERE user_id = ? AND id = ?`)
        .get(row.user_id, row.device_id) as { revoked_at: number | null } | undefined;
      if (device?.revoked_at !== null && device?.revoked_at !== undefined) {
        throw new IdentityError(
          'expired',
          '登录已过期，请重新登录。这台电脑上的任务和产物不受影响。',
        );
      }
      deps.db.prepare(`UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?`).run(now(), row.id);
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(row.user_id) as
        UserRow | undefined;
      if (!user) {
        throw new IdentityError(
          'expired',
          '登录已过期，请重新登录。这台电脑上的任务和产物不受影响。',
        );
      }
      const mem = sessionMembership(user.id);
      touchDevice(user.id, row.device_id, {});
      return {
        accessToken: issueAccess(
          user,
          row.device_id,
          mem?.role ?? 'member',
          mem?.tenant_id ?? 'none',
        ),
        refreshToken: issueRefresh(user.id, row.device_id),
      };
    },

    revokeDevice(actorId: string, deviceId: string): void {
      const device = deps.db
        .prepare(`SELECT user_id FROM devices WHERE user_id = ? AND id = ?`)
        .get(actorId, deviceId) as { user_id: string } | undefined;
      if (!device || device.user_id !== actorId)
        throw new IdentityError('not-found', '没有这个设备。');
      deps.db
        .prepare(`UPDATE devices SET revoked_at = ? WHERE user_id = ? AND id = ?`)
        .run(now(), actorId, deviceId);
      deps.db
        .prepare(
          `UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL`,
        )
        .run(now(), actorId, deviceId);
    },

    /**
     * 吊销除 `keepDeviceId` 之外的全部设备（Q40，11 §13.9 写了但一直没实现）。
     *
     * 不合并进 `revokeDevice`：那个是"这一台"，这个是"除了我这台之外的所有台"。
     * 合成一个按钮会让"我在网吧登过"这件事没有单独的出口。
     */
    revokeOtherDevices(actorId: string, keepDeviceId?: string): { revoked: number } {
      const rows = deps.db
        .prepare(`SELECT id FROM devices WHERE user_id = ? AND revoked_at IS NULL`)
        .all(actorId) as { id: string }[];
      const targets = rows.map((row) => row.id).filter((id) => id !== keepDeviceId);
      for (const id of targets) {
        deps.db
          .prepare(`UPDATE devices SET revoked_at = ? WHERE user_id = ? AND id = ?`)
          .run(now(), actorId, id);
        deps.db
          .prepare(
            `UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL`,
          )
          .run(now(), actorId, id);
      }
      return { revoked: targets.length };
    },

    listDevices(userId: string): readonly {
      readonly id: string;
      readonly name: string;
      readonly platform: string;
      readonly lastSeenAt: number;
      readonly revoked: boolean;
    }[] {
      const rows = deps.db
        .prepare(
          `SELECT id, name, platform, last_seen_at, revoked_at FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC`,
        )
        .all(userId) as {
        id: string;
        name: string;
        platform: string;
        last_seen_at: number;
        revoked_at: number | null;
      }[];
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        platform: row.platform,
        lastSeenAt: row.last_seen_at,
        revoked: row.revoked_at !== null,
      }));
    },

    deleteAccount(userId: string, password: string): void {
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
        UserRow | undefined;
      if (!user || !verifyPassword(password, user.password_hash)) {
        throw new IdentityError('invalid-credentials', '密码不对。');
      }
      completeDeleteAccount(userId);
    },

    async deleteAccountAsync(userId: string, password: string): Promise<void> {
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
        UserRow | undefined;
      if (!user || !(await verifyPasswordAsync(password, user.password_hash))) {
        throw new IdentityError('invalid-credentials', '密码不对。');
      }
      completeDeleteAccount(userId);
    },

    grantAdmin(actorId: string, targetUserId: string): void {
      const actor = membership(actorId);
      if (actor?.role !== 'admin') throw new IdentityError('forbidden', '只有管理员能授予管理员。');
      const target = deps.db.prepare(`SELECT id FROM users WHERE id = ?`).get(targetUserId) as
        { id: string } | undefined;
      if (!target) throw new IdentityError('not-registered', '对方还没有注册。');
      const other = membership(targetUserId);
      if (other && other.tenant_id !== actor.tenant_id) {
        throw new IdentityError('other-tenant', '不能把其他租户的成员授为管理员。');
      }
      if (other) {
        deps.db
          .prepare(`UPDATE memberships SET role = 'admin' WHERE user_id = ? AND tenant_id = ?`)
          .run(targetUserId, actor.tenant_id);
      } else {
        deps.db
          .prepare(
            `INSERT INTO memberships (user_id, tenant_id, role, created_at) VALUES (?, ?, 'admin', ?)`,
          )
          .run(targetUserId, actor.tenant_id, now());
      }
      recordAudit(actorId, 'grant-admin', { targetUserId });
    },

    revokeAdmin(actorId: string, targetUserId: string): void {
      const actor = membership(actorId);
      if (actor?.role !== 'admin') throw new IdentityError('forbidden', '只有管理员能收回管理员。');
      const target = membership(targetUserId);
      if (!target || target.tenant_id !== actor.tenant_id) {
        throw new IdentityError('not-found', '对方不是本租户成员。');
      }
      if (target.role === 'admin' && adminCount(actor.tenant_id) <= 1) {
        throw new IdentityError('last-admin', '不能收回最后一名管理员。');
      }
      deps.db
        .prepare(`UPDATE memberships SET role = 'member' WHERE user_id = ? AND tenant_id = ?`)
        .run(targetUserId, actor.tenant_id);
      recordAudit(actorId, 'revoke-admin', { targetUserId });
    },

    addMember(actorId: string, targetUserId: string): void {
      const actor = membership(actorId);
      if (actor?.role !== 'admin') throw new IdentityError('forbidden', '只有管理员能加成员。');
      const target = deps.db.prepare(`SELECT id FROM users WHERE id = ?`).get(targetUserId) as
        { id: string } | undefined;
      if (!target) throw new IdentityError('not-registered', '对方还没有注册。');
      const other = membership(targetUserId);
      if (other && other.tenant_id !== actor.tenant_id) {
        throw new IdentityError('other-tenant', '对方属于其他租户。');
      }
      if (!other) {
        deps.db
          .prepare(
            `INSERT INTO memberships (user_id, tenant_id, role, created_at) VALUES (?, ?, 'member', ?)`,
          )
          .run(targetUserId, actor.tenant_id, now());
      }
    },

    addMemberByEmail(actorId: string, email: string): void {
      const target = findUserByIdentifier(email);
      if (!target) throw new IdentityError('not-registered', '对方还没有注册。');
      this.addMember(actorId, target.id);
    },

    /** 管理员将离职或违规成员移出租户，并立即作废其全部会话与 refresh 令牌。 */
    removeMember(actorId: string, targetUserId: string): void {
      const actor = requireAdmin(actorId);
      const target = membership(targetUserId);
      if (!target || target.tenant_id !== actor.tenant_id) {
        throw new IdentityError('not-found', '对方不是本租户成员。');
      }
      if (target.role === 'admin' && adminCount(actor.tenant_id) <= 1) {
        throw new IdentityError('last-admin', '不能移出最后一名管理员。');
      }
      deps.db
        .prepare(`DELETE FROM memberships WHERE user_id = ? AND tenant_id = ?`)
        .run(targetUserId, actor.tenant_id);
      deps.db
        .prepare(`DELETE FROM quota_accounts WHERE user_id = ? AND tenant_id = ?`)
        .run(targetUserId, actor.tenant_id);
      deps.db
        .prepare(
          `UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`,
        )
        .run(now(), targetUserId);
      deps.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(targetUserId);
      recordAudit(actorId, 'remove-member', { targetUserId });
    },

    /** SMTP 投递失败时回滚刚插入的未送达邀请，避免管理员重试时撞 409。 */
    rollbackUnsentInvite(inviteId: string): void {
      deps.db.prepare(`DELETE FROM invites WHERE id = ? AND accepted_at IS NULL`).run(inviteId);
    },

    /**
     * 邀请一个**还没注册**的人进租户（11 §13.10 B'）。
     *
     * Q38 只解决了"已注册用户怎么加进来"，而企业部署第一天遇到的是反过来的情形：
     * 管理员手上是一串公司邮箱，人还没注册。原先的做法是口头让对方先去注册、
     * 再回来填邮箱 —— 那一步没有任何系统记录，也没人知道谁还没接受。
     *
     * 邀请链接里的 token 只存哈希，和验证 / 重置邮件同一条纪律。
     */
    createInvite(
      actorId: string,
      input: { email: string; role?: Role; quotaClass?: string },
    ): AdminInvite {
      const actor = requireAdmin(actorId);
      const email = input.email.trim().toLowerCase();
      if (!email.includes('@')) throw new IdentityError('invalid', '邀请需要一个邮箱地址。');

      const existing = findUserByIdentifier(email);
      if (existing) {
        const other = membership(existing.id);
        if (other?.tenant_id === actor.tenant_id) {
          throw new IdentityError('conflict', '这个人已经是本租户成员了。');
        }
        if (other) throw new IdentityError('other-tenant', '对方属于其他租户，要换租户得先退出。');
      }
      const pending = deps.db
        .prepare(
          `SELECT id FROM invites
           WHERE tenant_id = ? AND email = ? AND accepted_at IS NULL AND revoked_at IS NULL
             AND expires_at > ?`,
        )
        .get(actor.tenant_id, email, now()) as { id: string } | undefined;
      if (pending) throw new IdentityError('conflict', '已经邀请过这个邮箱，还没被接受。');

      const id = newId('inv');
      const token = randomSecret();
      deps.db
        .prepare(
          `INSERT INTO invites
             (id, tenant_id, email, role, quota_class, token_hash, invited_by, created_at, expires_at, accepted_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
        )
        .run(
          id,
          actor.tenant_id,
          email,
          input.role ?? 'member',
          input.quotaClass ?? 'default',
          sha256Hex(token),
          actorId,
          now(),
          now() + INVITE_TTL_MS,
        );
      sendMail(deps.mailer, {
        to: email,
        template: 'invite',
        token,
        tenantName: tenantName(actor.tenant_id),
      });
      recordAudit(actorId, 'invite-member', { targetRef: email });
      return inviteView(id);
    },

    listInvites(actorId: string): readonly AdminInvite[] {
      const actor = requireAdmin(actorId);
      const emails = deps.db
        .prepare(
          `SELECT id FROM invites
           WHERE tenant_id = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?
           ORDER BY created_at DESC`,
        )
        .all(actor.tenant_id, now()) as { id: string }[];
      const codes = deps.db
        .prepare(
          `SELECT id FROM invite_codes
           WHERE tenant_id = ? AND revoked_at IS NULL AND expires_at > ?
             AND (
               max_uses = 0
               OR use_count < max_uses
               OR EXISTS (
                 SELECT 1 FROM invite_code_redemptions r
                 WHERE r.code_id = invite_codes.id AND r.accepted_at IS NULL
               )
             )
           ORDER BY created_at DESC`,
        )
        .all(actor.tenant_id, now()) as { id: string }[];
      return [
        ...emails.map((row) => inviteView(row.id)),
        ...codes.map((row) => codeInviteView(row.id)),
      ].sort((a, b) => b.createdAt - a.createdAt);
    },

    revokeInvite(actorId: string, inviteId: string): void {
      const actor = requireAdmin(actorId);
      const row = deps.db
        .prepare(`SELECT id, tenant_id, email FROM invites WHERE id = ?`)
        .get(inviteId) as { id: string; tenant_id: string; email: string } | undefined;
      if (row && row.tenant_id === actor.tenant_id) {
        deps.db.prepare(`UPDATE invites SET revoked_at = ? WHERE id = ?`).run(now(), inviteId);
        recordAudit(actorId, 'revoke-invite', { targetRef: row.email });
        return;
      }
      const code = deps.db
        .prepare(`SELECT id, tenant_id FROM invite_codes WHERE id = ?`)
        .get(inviteId) as { id: string; tenant_id: string } | undefined;
      if (!code || code.tenant_id !== actor.tenant_id) {
        throw new IdentityError('not-found', '没有这条邀请。');
      }
      deps.db.prepare(`UPDATE invite_codes SET revoked_at = ? WHERE id = ?`).run(now(), inviteId);
      recordAudit(actorId, 'revoke-invite', { targetRef: code.id });
    },

    /** 重发 = **换一个 token**，旧链接立刻失效。不换的话"撤回"就形同虚设。 */
    resendInvite(actorId: string, inviteId: string): AdminInvite {
      const actor = requireAdmin(actorId);
      const row = deps.db
        .prepare(`SELECT id, tenant_id, email, accepted_at, revoked_at FROM invites WHERE id = ?`)
        .get(inviteId) as
        | {
            id: string;
            tenant_id: string;
            email: string;
            accepted_at: number | null;
            revoked_at: number | null;
          }
        | undefined;
      if (!row || row.tenant_id !== actor.tenant_id) {
        const code = deps.db
          .prepare(`SELECT id, tenant_id FROM invite_codes WHERE id = ?`)
          .get(inviteId) as { id: string; tenant_id: string } | undefined;
        if (code && code.tenant_id === actor.tenant_id) {
          throw new IdentityError('invalid', '这是邀请码，不会发邮件。要让旧码失效，请换一个码。');
        }
        throw new IdentityError('not-found', '没有这条邀请。');
      }
      if (row.accepted_at !== null) throw new IdentityError('conflict', '这条邀请已经被接受了。');
      if (row.revoked_at !== null) throw new IdentityError('conflict', '这条邀请已经撤回了。');
      const token = randomSecret();
      deps.db
        .prepare(`UPDATE invites SET token_hash = ?, expires_at = ? WHERE id = ?`)
        .run(sha256Hex(token), now() + INVITE_TTL_MS, inviteId);
      sendMail(deps.mailer, {
        to: row.email,
        template: 'invite',
        token,
        tenantName: tenantName(actor.tenant_id),
      });
      return inviteView(inviteId);
    },

    /**
     * 邀请码：管理员不必先知道客户邮箱。明文只加密后给管理端复制，
     * 查找走哈希。码不证明邮箱控制权，所以新账号仍要验证邮件。
     */
    createInviteCode(
      actorId: string,
      input: { role?: Role; quotaClass?: string; maxUses?: number },
    ): AdminInvite {
      const actor = requireAdmin(actorId);
      const maxUses = parseMaxUses(input.maxUses);
      const quotaClass = (input.quotaClass ?? 'default').trim() || 'default';
      if (quotaClass.length > 64) throw new IdentityError('invalid', '配额班级名称过长。');
      const role: Role = input.role === 'admin' ? 'admin' : 'member';
      const id = insertFreshCode(actor.tenant_id, role, quotaClass, maxUses, actorId);
      recordAudit(actorId, 'issue-invite-code', { targetRef: id });
      return codeInviteView(id);
    },

    /** 换码 = 换秘密并重新计 7 天。已占的名额不退，否则撤回换个皮就能无限加人。 */
    rotateInviteCode(actorId: string, inviteId: string): AdminInvite {
      const actor = requireAdmin(actorId);
      const row = deps.db
        .prepare(`SELECT id, tenant_id, revoked_at FROM invite_codes WHERE id = ?`)
        .get(inviteId) as { id: string; tenant_id: string; revoked_at: number | null } | undefined;
      if (!row || row.tenant_id !== actor.tenant_id) {
        throw new IdentityError('not-found', '没有这条邀请码。');
      }
      if (row.revoked_at !== null) throw new IdentityError('conflict', '这条邀请码已经撤回了。');
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const raw = randomInviteCode();
        try {
          deps.db
            .prepare(
              `UPDATE invite_codes SET code_hash = ?, code_enc = ?, expires_at = ? WHERE id = ?`,
            )
            .run(
              sha256Hex(raw),
              encryptSecret(deps.masterKey, raw),
              now() + INVITE_TTL_MS,
              inviteId,
            );
          recordAudit(actorId, 'rotate-invite-code', { targetRef: inviteId });
          return codeInviteView(inviteId);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (!/UNIQUE/i.test(message)) throw err;
        }
      }
      throw new IdentityError('conflict', '邀请码没有生成成功，请再试一次。');
    },

    /** 加入页在客户登录前就要看租户名。不返回码、不返回成员名单。 */
    inviteCodeInfo(code: string): InviteCodeInfo {
      const row = loadInviteCode(code);
      if (!codeHasRoom(row)) {
        throw new IdentityError('conflict', '这个邀请码已经用完了。');
      }
      return {
        tenantName: tenantName(row.tenant_id),
        expiresAt: row.expires_at,
        role: row.role,
        quotaClass: row.quota_class || 'default',
      };
    },

    redeemInviteCode(input: {
      code: string;
      email: string;
      password?: string;
      continuation?: string;
    }): InviteCodeRedeemResult {
      return redeemInviteCodePrepared(
        input,
        (password) => hashPassword(password, deps.argon),
        (password, passwordHash) => verifyPassword(password, passwordHash),
      );
    },

    async redeemInviteCodeAsync(input: {
      code: string;
      email: string;
      password?: string;
      continuation?: string;
    }): Promise<InviteCodeRedeemResult> {
      const email = requireMailbox(input.email);
      const row = loadInviteCode(input.code);
      if (!codeHasRoom(row, email)) {
        throw new IdentityError('conflict', '这个邀请码已经用完了。');
      }
      const password = input.password ?? '';
      if (!password) {
        throw new IdentityError(
          'needs-password',
          '请填写密码。新账号用它设置密码，已有账号填当前密码。邀请码不会改掉已有密码。',
        );
      }
      const existing = findUserByIdentifier(email);
      if (!existing) {
        assertPasswordStrength(password);
        return completeCodeRedeemNew(
          row,
          email,
          await hashPasswordAsync(password, deps.argon),
          input.continuation,
        );
      }
      if (!(await verifyPasswordAsync(password, existing.password_hash))) {
        throw new IdentityError('invalid-credentials', '邮箱或密码不对。');
      }
      return completeCodeRedeemExisting(row, existing, email, input.continuation);
    },

    /** 验证邮件没发出去时把刚占的名额退回。已进租户的不退。 */
    rollbackCodeRedeem(undo: InviteCodeRedeemUndo): void {
      const redemption = deps.db
        .prepare(`SELECT accepted_at FROM invite_code_redemptions WHERE id = ?`)
        .get(undo.redemptionId) as { accepted_at: number | null } | undefined;
      if (redemption && redemption.accepted_at === null) {
        deps.db.prepare(`DELETE FROM invite_code_redemptions WHERE id = ?`).run(undo.redemptionId);
        releaseCodeUse(undo.codeId);
      }
      if (!undo.createdUser) return;
      const user = deps.db
        .prepare(`SELECT email_verified FROM users WHERE id = ?`)
        .get(undo.userId) as { email_verified: number } | undefined;
      if (!user || user.email_verified === 1 || membership(undo.userId)) return;
      deps.db.prepare(`DELETE FROM email_tokens WHERE user_id = ?`).run(undo.userId);
      deps.db.prepare(`DELETE FROM users WHERE id = ?`).run(undo.userId);
    },

    /**
     * 邀请页在收件人还没登录时就要渲染，所以这一条**不鉴权** —— 它只认 token。
     * 返回里没有租户成员名单、没有额度、没有任何内容面字段：拿到链接的人
     * 只能看到"谁邀请我、进哪个租户、我这个邮箱注册过没有"。
     */
    inviteInfo(token: string): {
      email: string;
      tenantName: string;
      registered: boolean;
      expiresAt: number;
    } {
      const row = requireLiveInvite(token);
      return {
        email: row.email,
        tenantName: tenantName(row.tenant_id),
        registered: findUserByIdentifier(row.email) !== undefined,
        expiresAt: row.expires_at,
      };
    },

    /**
     * 接受邀请。两种情形：
     *   · 邮箱已注册 → 只是加进租户，不碰密码
     *   · 邮箱没注册 → 用这里的密码建号，并且**直接算邮箱已验证**
     *     （能点开这封信本身就证明了对这个邮箱的控制权，再发一封验证信是多余的一步）
     */
    acceptInvite(token: string, password?: string): { userId: string } {
      const row = requireLiveInvite(token);
      const existing = findUserByIdentifier(row.email);
      let passwordHash: string | undefined;
      if (!existing) {
        if (!password) {
          throw new IdentityError('needs-password', '这个邮箱还没有账号，请设置一个密码。');
        }
        assertPasswordStrength(password);
        passwordHash = hashPassword(password, deps.argon);
      }
      return completeAcceptInvite(token, passwordHash);
    },

    async acceptInviteAsync(token: string, password?: string): Promise<{ userId: string }> {
      const row = requireLiveInvite(token);
      const existing = findUserByIdentifier(row.email);
      let passwordHash: string | undefined;
      if (!existing) {
        if (!password) {
          throw new IdentityError('needs-password', '这个邮箱还没有账号，请设置一个密码。');
        }
        assertPasswordStrength(password);
        passwordHash = await hashPasswordAsync(password, deps.argon);
      }
      return completeAcceptInvite(token, passwordHash);
    },

    listMembers(actorId: string): readonly AdminMember[] {
      const actor = membership(actorId);
      if (actor?.role !== 'admin') throw new IdentityError('forbidden', '只有管理员能看成员。');
      attachVerifiedUsers();
      const rows = deps.db
        .prepare(
          `SELECT u.id, u.email, u.phone, m.role, m.quota_class
           FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.tenant_id = ?`,
        )
        .all(actor.tenant_id) as {
        id: string;
        email: string | null;
        phone: string | null;
        role: Role;
        quota_class: string;
      }[];
      return rows.map((row) => ({
        id: row.id,
        ...(row.email ? { email: row.email } : {}),
        ...(row.phone ? { phone: row.phone } : {}),
        role: row.role,
        quotaClass: row.quota_class || 'default',
      }));
    },

    upsertHostedModel(
      actorId: string,
      input: {
        createOnly?: boolean;
        modelId: string;
        displayName: string;
        provider: string;
        upstreamModel: string;
        adapter: string;
        kind?: HostedModelKind | undefined;
        baseUrl: string;
        apiKey: string;
      },
    ): { id: string } {
      const actor = membership(actorId);
      if (actor?.role !== 'admin') throw new IdentityError('forbidden', '只有管理员能配默认模型。');
      const kind: HostedModelKind = input.kind ?? inferHostedModelKind(input.provider);
      const existing = deps.db
        .prepare(`SELECT id FROM hosted_models WHERE tenant_id = ? AND model_id = ?`)
        .get(actor.tenant_id, input.modelId) as { id: string } | undefined;
      if (existing && input.createOnly) {
        throw new IdentityError(
          'conflict',
          '这个模型已经配置过了。要更换密钥，请使用「替换密钥」。',
        );
      }
      const enc = encryptSecret(deps.masterKey, input.apiKey);
      if (existing) {
        deps.db
          .prepare(
            `UPDATE hosted_models SET display_name = ?, provider = ?, upstream_model = ?, adapter = ?, kind = ?, base_url = ?, api_key_enc = ?
           WHERE id = ?`,
          )
          .run(
            input.displayName,
            input.provider,
            input.upstreamModel,
            input.adapter,
            kind,
            input.baseUrl,
            enc,
            existing.id,
          );
        recordAudit(actorId, 'update-model-key', { targetRef: input.modelId });
        return { id: existing.id };
      }
      const id = newId('mdl');
      deps.db
        .prepare(
          `INSERT INTO hosted_models (id, tenant_id, model_id, display_name, provider, upstream_model, adapter, kind, base_url, api_key_enc, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          actor.tenant_id,
          input.modelId,
          input.displayName,
          input.provider,
          input.upstreamModel,
          input.adapter,
          kind,
          input.baseUrl,
          enc,
          now(),
        );
      recordAudit(actorId, 'update-model-key', { targetRef: input.modelId });
      return { id };
    },

    /** 客户端 / 本机网关看到的目录：**没有 apiKey，也没有上游 baseUrl** */
    publicCatalog(tenantId: string): readonly PublicModel[] {
      const rows = deps.db
        .prepare(
          `SELECT model_id, display_name, provider, upstream_model, adapter, kind FROM hosted_models WHERE tenant_id = ?`,
        )
        .all(tenantId) as {
        model_id: string;
        display_name: string;
        provider: string;
        upstream_model: string;
        adapter: string;
        kind?: string | null;
      }[];
      return rows.map((row) => ({
        id: row.model_id,
        displayName: row.display_name,
        provider: row.provider,
        upstreamModel: row.upstream_model,
        adapter: row.adapter,
        kind: normalizeHostedModelKind(row.kind, row.provider),
        credentialSource: 'hosted',
        layer: 'tenant',
      }));
    },

    /** 云端网关内部：带上游。不进客户端契约。 */
    internalUpstream(
      tenantId: string,
      modelId: string,
    ): { baseUrl: string; apiKey: string } | undefined {
      const row = deps.db
        .prepare(
          `SELECT base_url, api_key_enc FROM hosted_models WHERE tenant_id = ? AND model_id = ?`,
        )
        .get(tenantId, modelId) as { base_url: string; api_key_enc: string } | undefined;
      if (!row) return undefined;
      return { baseUrl: row.base_url, apiKey: decryptSecret(deps.masterKey, row.api_key_enc) };
    },

    /** 云端转发内部读取完整模型元信息（含 upstreamModel、adapter 与 kind）。 */
    hostedModelConfig(tenantId: string, modelId: string): HostedModelConfig | undefined {
      const row = deps.db
        .prepare(
          `SELECT model_id, display_name, base_url, api_key_enc, provider, upstream_model, adapter, kind
           FROM hosted_models WHERE tenant_id = ? AND model_id = ?`,
        )
        .get(tenantId, modelId) as
        | {
            model_id: string;
            display_name: string;
            base_url: string;
            api_key_enc: string;
            provider: string;
            upstream_model: string;
            adapter: string;
            kind?: string | null;
          }
        | undefined;
      if (!row) return undefined;
      return {
        modelId: row.model_id,
        displayName: row.display_name,
        baseUrl: row.base_url,
        apiKey: decryptSecret(deps.masterKey, row.api_key_enc),
        provider: row.provider,
        upstreamModel: row.upstream_model,
        adapter: row.adapter,
        kind: normalizeHostedModelKind(row.kind, row.provider),
      };
    },

    /** 云端媒体转发内部按类型列出租户托管模型。绝不向客户端直接返回。 */
    listHostedModelsByKind(tenantId: string, kind: HostedModelKind): readonly HostedModelConfig[] {
      const rows = deps.db
        .prepare(
          `SELECT model_id, display_name, base_url, api_key_enc, provider, upstream_model, adapter, kind
           FROM hosted_models WHERE tenant_id = ?`,
        )
        .all(tenantId) as {
        model_id: string;
        display_name: string;
        base_url: string;
        api_key_enc: string;
        provider: string;
        upstream_model: string;
        adapter: string;
        kind?: string | null;
      }[];
      const matched: HostedModelConfig[] = [];
      for (const row of rows) {
        const resolvedKind = normalizeHostedModelKind(row.kind, row.provider);
        if (resolvedKind !== kind) continue;
        matched.push({
          modelId: row.model_id,
          displayName: row.display_name,
          baseUrl: row.base_url,
          apiKey: decryptSecret(deps.masterKey, row.api_key_enc),
          provider: row.provider,
          upstreamModel: row.upstream_model,
          adapter: row.adapter,
          kind: resolvedKind,
        });
      }
      return matched;
    },

    deleteHostedModel(actorId: string, modelId: string): void {
      const actor = membership(actorId);
      if (actor?.role !== 'admin') throw new IdentityError('forbidden', '只有管理员能删默认模型。');
      deps.db
        .prepare(`DELETE FROM hosted_models WHERE tenant_id = ? AND model_id = ?`)
        .run(actor.tenant_id, modelId);
      recordAudit(actorId, 'delete-model', { targetRef: modelId });
    },

    hostedProvider(tenantId: string, modelId: string): string | undefined {
      const row = deps.db
        .prepare(`SELECT provider FROM hosted_models WHERE tenant_id = ? AND model_id = ?`)
        .get(tenantId, modelId) as { provider: string } | undefined;
      return row?.provider;
    },

    /**
     * 托管模型转发前的实时权限核验：确认设备未被吊销、成员仍在目标租户中，
     * 避免被移出租户或被踢设备在 access JWT 剩余有效期内继续消耗托管额度。
     */
    checkHostedAccess(
      userId: string,
      tenantId: string,
      deviceId?: string,
    ):
      | { ok: true }
      | { ok: false; status: 401 | 403; code: 'revoked' | 'forbidden'; reason: string } {
      if (deviceId) {
        const dev = deps.db
          .prepare(`SELECT revoked_at FROM devices WHERE user_id = ? AND id = ?`)
          .get(userId, deviceId) as { revoked_at: number | null } | undefined;
        if (dev && dev.revoked_at !== null) {
          return {
            ok: false,
            status: 401,
            code: 'revoked',
            reason: '这台设备的登录已被吊销，请重新登录。',
          };
        }
      }
      if (tenantId !== 'none') {
        const mem = membership(userId);
        if (!mem || mem.tenant_id !== tenantId) {
          return {
            ok: false,
            status: 403,
            code: 'forbidden',
            reason: '你已不是该租户成员，无法继续使用托管模型。',
          };
        }
      }
      return { ok: true };
    },

    /** 定时清理过期的会话、一次性令牌、refresh token 与陈旧登录尝试，防止 SQLite 长期膨胀。 */
    sweepExpired(): {
      readonly sessions: number;
      readonly emailTokens: number;
      readonly authCodes: number;
      readonly refreshTokens: number;
      readonly loginAttempts: number;
    } {
      const ts = now();
      const staleConsumedBefore = ts - 24 * 60 * 60 * 1000;
      const changesOf = (res: unknown): number =>
        Number((res as { changes?: number | bigint } | undefined)?.changes ?? 0);
      const sessions = changesOf(
        deps.db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(ts),
      );
      const emailTokens = changesOf(
        deps.db
          .prepare(
            `DELETE FROM email_tokens WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at <= ?)`,
          )
          .run(ts, staleConsumedBefore),
      );
      const authCodes = changesOf(
        deps.db
          .prepare(
            `DELETE FROM auth_codes WHERE expires_at <= ? OR (consumed_at IS NOT NULL AND consumed_at <= ?)`,
          )
          .run(ts, staleConsumedBefore),
      );
      const refreshTokens = changesOf(
        deps.db.prepare(`DELETE FROM refresh_tokens WHERE expires_at <= ?`).run(ts),
      );
      const loginAttempts = changesOf(
        deps.db.prepare(`DELETE FROM login_attempts WHERE at <= ?`).run(staleConsumedBefore),
      );
      return { sessions, emailTokens, authCodes, refreshTokens, loginAttempts };
    },

    checkQuota(userId: string): { ok: true } | { ok: false; reason: string } {
      const q = effectiveQuota(userId);
      if (!q || q.limit <= 0) return { ok: true };
      if (q.used >= q.limit) {
        return { ok: false, reason: '托管额度已用完。不会自动换成其他模型。' };
      }
      return { ok: true };
    },

    addQuotaUsage(userId: string, tokens: number): void {
      if (tokens <= 0) return;
      const mem = membership(userId);
      if (!mem) return;
      const currentPeriod = periodKey(now());
      deps.db
        .prepare(
          `INSERT INTO quota_accounts (tenant_id, user_id, tokens_limit, tokens_used, quota_override, period_month)
           VALUES (?, ?, 0, ?, 0, ?)
           ON CONFLICT(tenant_id, user_id) DO UPDATE SET
             tokens_used = CASE
               WHEN quota_accounts.period_month IS NOT NULL AND quota_accounts.period_month != excluded.period_month
                 THEN excluded.tokens_used
               ELSE quota_accounts.tokens_used + excluded.tokens_used
             END,
             period_month = excluded.period_month`,
        )
        .run(mem.tenant_id, userId, tokens, currentPeriod);
      maybeWarnQuota(mem.tenant_id, userId);
    },

    recordMetering(day: {
      day: string;
      tenant: string;
      model: string;
      provider: string;
      tokensIn: number;
      tokensOut: number;
      tokensCached: number;
      durationMs: number;
    }): void {
      deps.db
        .prepare(
          `INSERT INTO metering (day, tenant, model, provider, tokens_in, tokens_out, tokens_cached, duration_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(day, tenant, model, provider) DO UPDATE SET
           tokens_in = tokens_in + excluded.tokens_in,
           tokens_out = tokens_out + excluded.tokens_out,
           tokens_cached = tokens_cached + excluded.tokens_cached,
           duration_ms = duration_ms + excluded.duration_ms`,
        )
        .run(
          day.day,
          day.tenant,
          day.model,
          day.provider,
          day.tokensIn,
          day.tokensOut,
          day.tokensCached,
          day.durationMs,
        );
    },

    quota(userId: string): { used: number; limit: number; quotaClass: string } | undefined {
      const mem = membership(userId);
      if (!mem) return undefined;
      const q = effectiveQuota(userId) ?? { used: 0, limit: 0 };
      return { ...q, quotaClass: mem.quota_class ?? 'default' };
    },

    setQuota(actorId: string, targetUserId: string, limit: number): void {
      const actor = requireAdmin(actorId);
      const target = membership(targetUserId);
      if (!target || target.tenant_id !== actor.tenant_id) {
        throw new IdentityError('not-found', '对方不是本租户成员。');
      }
      if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 0) {
        throw new IdentityError('invalid', '额度上限必须是 ≥ 0 的整数。0 = 不限。');
      }
      const currentPeriod = periodKey(now());
      deps.db
        .prepare(
          `INSERT INTO quota_accounts (tenant_id, user_id, tokens_limit, tokens_used, quota_override, period_month)
           VALUES (?, ?, ?, 0, 1, ?)
           ON CONFLICT(tenant_id, user_id) DO UPDATE SET
             tokens_limit = excluded.tokens_limit,
             quota_override = 1,
             tokens_used = CASE
               WHEN quota_accounts.period_month IS NOT NULL AND quota_accounts.period_month != excluded.period_month
                 THEN 0
               ELSE quota_accounts.tokens_used
             END,
             period_month = excluded.period_month`,
        )
        .run(actor.tenant_id, targetUserId, limit, currentPeriod);
      recordAudit(actorId, 'set-quota', { targetUserId, targetRef: String(limit) });
    },

    me(userId: string): {
      id: string;
      email?: string;
      phone?: string;
      role: Role;
      tenantId: string | null;
      mustChangePassword: boolean;
    } {
      const user = deps.db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as
        UserRow | undefined;
      if (!user) throw new IdentityError('not-found', '账号不存在。');
      const mem = sessionMembership(userId);
      return {
        id: user.id,
        ...(user.email ? { email: user.email } : {}),
        ...(user.phone ? { phone: user.phone } : {}),
        role: mem?.role ?? 'member',
        tenantId: mem?.tenant_id ?? null,
        mustChangePassword: user.must_change_password === 1,
      };
    },

    membership,
    listQuotaClasses(actorId: string): readonly { name: string; tokensLimit: number }[] {
      const actor = requireAdmin(actorId);
      const rows = deps.db
        .prepare(`SELECT name, tokens_limit FROM quota_classes WHERE tenant_id = ? ORDER BY name`)
        .all(actor.tenant_id) as { name: string; tokens_limit: number }[];
      return rows.map((row) => ({ name: row.name, tokensLimit: row.tokens_limit }));
    },

    upsertQuotaClass(actorId: string, name: string, tokensLimit: number): void {
      const actor = requireAdmin(actorId);
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(name)) {
        throw new IdentityError('invalid', '配额班级名不合法。');
      }
      if (!Number.isFinite(tokensLimit) || !Number.isInteger(tokensLimit) || tokensLimit < 0) {
        throw new IdentityError('invalid', '额度上限必须是 ≥ 0 的整数。0 = 不限。');
      }
      deps.db
        .prepare(
          `INSERT INTO quota_classes (tenant_id, name, tokens_limit) VALUES (?, ?, ?)
           ON CONFLICT(tenant_id, name) DO UPDATE SET tokens_limit = excluded.tokens_limit`,
        )
        .run(actor.tenant_id, name, tokensLimit);
    },

    deleteQuotaClass(actorId: string, name: string): void {
      const actor = requireAdmin(actorId);
      if (name === 'default') {
        throw new IdentityError('invalid', '默认班级 default 不能删除。');
      }
      const existing = deps.db
        .prepare(`SELECT name FROM quota_classes WHERE tenant_id = ? AND name = ?`)
        .get(actor.tenant_id, name) as { name: string } | undefined;
      if (!existing) {
        throw new IdentityError('not-found', '没有这个配额班级。');
      }
      const memberRefs = deps.db
        .prepare(`SELECT COUNT(*) AS n FROM memberships WHERE tenant_id = ? AND quota_class = ?`)
        .get(actor.tenant_id, name) as { n: number };
      const inviteRefs = deps.db
        .prepare(
          `SELECT COUNT(*) AS n FROM invites
           WHERE tenant_id = ? AND quota_class = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
        )
        .get(actor.tenant_id, name, now()) as { n: number };
      if (Number(memberRefs.n) > 0 || Number(inviteRefs.n) > 0) {
        throw new IdentityError(
          'conflict',
          '仍有成员或待接受邀请使用这个班级，请先调整他们的班级再删除。',
        );
      }
      deps.db
        .prepare(`DELETE FROM quota_classes WHERE tenant_id = ? AND name = ?`)
        .run(actor.tenant_id, name);
      recordAudit(actorId, 'delete-quota-class', { targetRef: name });
    },

    assignQuotaClass(actorId: string, targetUserId: string, quotaClass: string): void {
      const actor = requireAdmin(actorId);
      const target = membership(targetUserId);
      if (!target || target.tenant_id !== actor.tenant_id) {
        throw new IdentityError('not-found', '对方不是本租户成员。');
      }
      const cls = deps.db
        .prepare(`SELECT name FROM quota_classes WHERE tenant_id = ? AND name = ?`)
        .get(actor.tenant_id, quotaClass) as { name: string } | undefined;
      if (!cls) throw new IdentityError('not-found', '没有这个配额班级。');
      deps.db
        .prepare(`UPDATE memberships SET quota_class = ? WHERE user_id = ? AND tenant_id = ?`)
        .run(quotaClass, targetUserId, actor.tenant_id);
      recordAudit(actorId, 'assign-quota-class', { targetUserId, targetRef: quotaClass });
    },

    issuePolicyPack(
      actorId: string,
      input: {
        expiresInDays: number;
        graceInDays?: number | undefined;
        disabledModels?: readonly string[] | undefined;
        allowCustom?: boolean | undefined;
        reason?: string | undefined;
        allowManagedHooksOnly?: boolean | undefined;
        disableShare?: boolean | undefined;
        disableSlots?: boolean | undefined;
        forceAudit?: boolean | undefined;
        disabledProfiles?: readonly string[] | undefined;
        disableOfficialHub?: boolean | undefined;
      },
    ): PolicyPackEnvelope {
      const actor = requireAdmin(actorId);
      if (
        !Number.isFinite(input.expiresInDays) ||
        !Number.isInteger(input.expiresInDays) ||
        input.expiresInDays < 1 ||
        input.expiresInDays > 3650
      ) {
        throw new IdentityError('invalid', '有效期天数必须是 1–3650。');
      }
      const issuedAtBase = Math.floor(now() / 1000);
      const latest = deps.db
        .prepare(`SELECT MAX(issued_at) AS m FROM policy_packs WHERE tenant_id = ?`)
        .get(actor.tenant_id) as { m: number | null } | undefined;
      const issuedAt =
        latest?.m !== null && latest?.m !== undefined && latest.m >= issuedAtBase
          ? latest.m + 1
          : issuedAtBase;
      const expiresAt = issuedAt + input.expiresInDays * 86_400;
      const graceUntil =
        input.graceInDays !== undefined &&
        Number.isInteger(input.graceInDays) &&
        input.graceInDays > 0
          ? expiresAt + input.graceInDays * 86_400
          : undefined;
      const sensitiveSummary = readSensitiveSummary(actor.tenant_id);
      const envelope = signPolicyPack(
        deps.keys.privatePem,
        {
          schemaVer: POLICY_PACK_SCHEMA_VER,
          industrial: null,
          tenant: actor.tenant_id,
          issuedAt,
          expiresAt,
          ...(graceUntil !== undefined ? { graceUntil } : {}),
          models: {
            disabled: [...(input.disabledModels ?? [])],
            allowCustom: input.allowCustom !== false,
            ...(input.reason ? { reason: input.reason } : {}),
          },
          allowManagedHooksOnly: input.allowManagedHooksOnly === true,
          disableShare: input.disableShare === true,
          disableSlots: input.disableSlots === true,
          forceAudit: input.forceAudit === true,
          disabledProfiles: [...(input.disabledProfiles ?? [])],
          disableOfficialHub: input.disableOfficialHub === true,
          ...(sensitiveSummary !== undefined ? { sensitive: sensitiveSummary } : {}),
        },
        deps.keys.kid,
      );
      const packId = newId('ppk');
      deps.db
        .prepare(
          `UPDATE policy_packs SET revoked_at = ? WHERE tenant_id = ? AND revoked_at IS NULL`,
        )
        .run(now(), actor.tenant_id);
      deps.db
        .prepare(
          `INSERT INTO policy_packs
             (id, tenant_id, payload_json, signature, kid, issued_at, expires_at, actor_user_id, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(
          packId,
          actor.tenant_id,
          envelope.payloadJson,
          envelope.signature,
          envelope.kid,
          issuedAt,
          expiresAt,
          actorId,
        );
      recordAudit(actorId, 'issue-policy-pack', { targetRef: packId });
      return envelope;
    },

    currentPolicyPack(tenantId: string): PolicyPackEnvelope | undefined {
      const row = deps.db
        .prepare(
          `SELECT payload_json, signature, kid FROM policy_packs
           WHERE tenant_id = ? AND revoked_at IS NULL
           ORDER BY issued_at DESC, rowid DESC LIMIT 1`,
        )
        .get(tenantId) as { payload_json: string; signature: string; kid: string } | undefined;
      if (!row) return undefined;
      return { payloadJson: row.payload_json, signature: row.signature, kid: row.kid };
    },

    /**
     * 设备拉到了哪一份包（11 §13.10 B'）。
     *
     * 签发之后管理员最想知道的是"生效了没有"，而下发是**拉取不是推送** ——
     * 一台一周没开机的设备会一直停在旧包上。不记这一笔的话，管理端只能
     * 显示"已签发"，而那句话在 12 台里有 2 台没拿到的时候是误导。
     */
    markPolicyPulled(deviceId: string, packId: string | undefined, userId?: string): void {
      if (!deviceId) return;
      if (userId) {
        deps.db
          .prepare(
            `UPDATE devices SET policy_pack_id = ?, policy_pulled_at = ? WHERE user_id = ? AND id = ?`,
          )
          .run(packId ?? null, now(), userId, deviceId);
        return;
      }
      deps.db
        .prepare(`UPDATE devices SET policy_pack_id = ?, policy_pulled_at = ? WHERE id = ?`)
        .run(packId ?? null, now(), deviceId);
    },

    /** 当前包的 id（`currentPolicyPack` 只给信封，签名面不带 id）。 */
    currentPolicyPackId(tenantId: string): string | undefined {
      const row = deps.db
        .prepare(
          `SELECT id FROM policy_packs
           WHERE tenant_id = ? AND revoked_at IS NULL
           ORDER BY issued_at DESC, rowid DESC LIMIT 1`,
        )
        .get(tenantId) as { id: string } | undefined;
      return row?.id;
    },

    policyReach(actorId: string): PolicyReach {
      const actor = requireAdmin(actorId);
      const current = this.currentPolicyPackId(actor.tenant_id);
      const rows = deps.db
        .prepare(
          `SELECT d.id, d.name, d.platform, d.last_seen_at, d.policy_pack_id, d.policy_pulled_at,
                  u.email AS owner_email
           FROM devices d
           JOIN memberships m ON m.user_id = d.user_id
           LEFT JOIN users u ON u.id = d.user_id
           WHERE m.tenant_id = ? AND d.revoked_at IS NULL
           ORDER BY d.last_seen_at DESC`,
        )
        .all(actor.tenant_id) as {
        id: string;
        name: string;
        platform: string;
        last_seen_at: number;
        policy_pack_id: string | null;
        policy_pulled_at: number | null;
        owner_email: string | null;
      }[];
      const stale = rows
        .filter((row) => current === undefined || row.policy_pack_id !== current)
        .map((row) => ({
          deviceId: row.id,
          name: row.name,
          platform: row.platform,
          lastSeenAt: row.last_seen_at,
          ...(row.owner_email ? { ownerEmail: row.owner_email } : {}),
          ...(row.policy_pulled_at !== null ? { pulledAt: row.policy_pulled_at } : {}),
        }));
      return {
        ...(current !== undefined ? { packId: current } : {}),
        total: rows.length,
        pulled: rows.length - stale.length,
        stale,
      };
    },

    tenantSettings(actorId: string): TenantSettings {
      const actor = requireAdmin(actorId);
      const row = tenantSettingsRow(actor.tenant_id);
      return {
        warnMember: row.warn_member === 1,
        warnPercent: row.warn_percent,
        warnAdmin: row.warn_admin === 1,
      };
    },

    setTenantSettings(actorId: string, patch: Partial<TenantSettings>): TenantSettings {
      const actor = requireAdmin(actorId);
      const current = tenantSettingsRow(actor.tenant_id);
      const percent = patch.warnPercent ?? current.warn_percent;
      if (!Number.isInteger(percent) || percent < 1 || percent > 99) {
        throw new IdentityError('invalid', '提醒阈值要在 1–99 之间。');
      }
      deps.db
        .prepare(
          `UPDATE tenant_settings SET warn_member = ?, warn_percent = ?, warn_admin = ?
           WHERE tenant_id = ?`,
        )
        .run(
          (patch.warnMember ?? current.warn_member === 1) ? 1 : 0,
          percent,
          (patch.warnAdmin ?? current.warn_admin === 1) ? 1 : 0,
          actor.tenant_id,
        );
      return this.tenantSettings(actorId);
    },

    /** 成员自己的「别提醒我」。管理员开关在租户设置里，两个都开才发。 */
    setWarnOptOut(userId: string, optOut: boolean): void {
      const mem = membership(userId);
      if (!mem) return;
      deps.db
        .prepare(`UPDATE memberships SET warn_opt_out = ? WHERE user_id = ? AND tenant_id = ?`)
        .run(optOut ? 1 : 0, userId, mem.tenant_id);
    },

    warnOptOut(userId: string): boolean {
      return Number(membership(userId)?.warn_opt_out ?? 0) === 1;
    },

    listPolicyPacks(actorId: string): {
      current: AdminPolicyPackView | null;
      history: readonly AdminPolicyPackView[];
    } {
      const actor = requireAdmin(actorId);
      const rows = deps.db
        .prepare(
          `SELECT p.id, p.payload_json, p.kid, p.issued_at, p.expires_at, p.revoked_at,
                  p.rowid AS pack_rowid,
                  u.email AS actor_email, u.phone AS actor_phone
           FROM policy_packs p
           LEFT JOIN users u ON u.id = p.actor_user_id
           WHERE p.tenant_id = ?
           ORDER BY p.issued_at DESC, p.rowid DESC`,
        )
        .all(actor.tenant_id) as {
        id: string;
        payload_json: string;
        kid: string;
        issued_at: number;
        expires_at: number;
        revoked_at: number | null;
        pack_rowid: number;
        actor_email: string | null;
        actor_phone: string | null;
      }[];
      const history = rows.map(packRowToView);
      const current = history.find((row) => !row.revoked) ?? null;
      return { current, history };
    },

    revokePolicyPack(actorId: string): void {
      const actor = requireAdmin(actorId);
      const row = deps.db
        .prepare(
          `SELECT id FROM policy_packs
           WHERE tenant_id = ? AND revoked_at IS NULL
           ORDER BY issued_at DESC, rowid DESC LIMIT 1`,
        )
        .get(actor.tenant_id) as { id: string } | undefined;
      if (!row) throw new IdentityError('not-found', '没有可撤销的策略包。');
      deps.db.prepare(`UPDATE policy_packs SET revoked_at = ? WHERE id = ?`).run(now(), row.id);
      recordAudit(actorId, 'revoke-policy-pack', { targetRef: row.id });
    },

    listAudit(actorId: string): readonly IdentityAuditRow[] {
      const actor = requireAdmin(actorId);
      const rows = deps.db
        .prepare(
          `SELECT a.at, a.action, a.target_ref,
                  actor.email AS actor_email, actor.phone AS actor_phone,
                  target.email AS target_email, target.phone AS target_phone
           FROM identity_audit a
           JOIN users actor ON actor.id = a.actor_user_id
           LEFT JOIN users target ON target.id = a.target_user_id
           WHERE a.actor_user_id IN (SELECT user_id FROM memberships WHERE tenant_id = ?)
           ORDER BY a.at DESC, a.rowid DESC
           LIMIT 200`,
        )
        .all(actor.tenant_id) as {
        at: number;
        action: IdentityAuditAction;
        target_ref: string | null;
        actor_email: string | null;
        actor_phone: string | null;
        target_email: string | null;
        target_phone: string | null;
      }[];
      return rows.map((row) => ({
        at: row.at,
        action: row.action,
        ...(row.actor_email ? { actorEmail: row.actor_email } : {}),
        ...(row.actor_phone ? { actorPhone: row.actor_phone } : {}),
        ...(row.target_email ? { targetEmail: row.target_email } : {}),
        ...(row.target_phone ? { targetPhone: row.target_phone } : {}),
        ...(row.target_ref ? { targetRef: row.target_ref } : {}),
      }));
    },

    /**
     * 管理端用量：租户当期总量 + 按人当期累计。
     * **不**查 metering、**不**按天分组（Q43=A）。
     */
    adminUsage(actorId: string): AdminUsage {
      const members = this.listMembers(actorId);
      const rows: AdminUsageMember[] = members.map((member) => {
        const q = effectiveQuota(member.id) ?? { used: 0, limit: 0 };
        return {
          id: member.id,
          ...(member.email ? { email: member.email } : {}),
          ...(member.phone ? { phone: member.phone } : {}),
          used: q.used,
          limit: q.limit,
          quotaClass: member.quotaClass,
          exhausted: q.limit > 0 && q.used >= q.limit,
        };
      });
      return {
        tenantUsed: rows.reduce((sum, row) => sum + row.used, 0),
        members: rows,
      };
    },

    /** 返回租户当前敏感信息保护策略摘要（客户端只读状态展示）。 */
    sensitiveSummary(tenantId: string): PolicyPackSensitive | undefined {
      return readSensitiveSummary(tenantId);
    },

    /** 服务端/云端执行内部读取：返回解密后的完整敏感策略。 */
    internalSensitivePolicy(tenantId: string): SensitivePolicyConfig | undefined {
      const row = deps.db
        .prepare(
          `SELECT version, enabled, execution_mode, fail_mode, block_images, config_enc
           FROM tenant_sensitive_policies WHERE tenant_id = ?`,
        )
        .get(tenantId) as
        | {
            version: number;
            enabled: number;
            execution_mode: string;
            fail_mode: string;
            block_images: number;
            config_enc: string;
          }
        | undefined;
      if (!row) return undefined;
      const decrypted = JSON.parse(decryptSecret(deps.masterKey, row.config_enc)) as unknown;
      return parseSensitivePolicyConfig({
        ...(decrypted as Record<string, unknown>),
        version: row.version,
        enabled: row.enabled === 1,
        executionMode: row.execution_mode,
        failMode: row.fail_mode,
        blockImages: row.block_images === 1,
      });
    },

    /** 派生或返回本实例使用的敏感信息仿真主密钥（32 字节）。 */
    sensitiveMasterKey(): Uint8Array {
      if (deps.sensitiveMasterKey) return new Uint8Array(deps.sensitiveMasterKey);
      return deriveSensitiveMasterKey(new Uint8Array(deps.masterKey));
    },

    /** 管理端读取数据保护配置 + 当前策略包是否允许 BYOK（SD-Q2 补充）。 */
    getSensitivePolicy(actorId: string): AdminSensitivePolicyView {
      const actor = requireAdmin(actorId);
      const row = deps.db
        .prepare(
          `SELECT p.version, p.enabled, p.execution_mode, p.fail_mode, p.block_images,
                  p.config_enc, p.updated_at, u.email AS updated_by_email
           FROM tenant_sensitive_policies p
           LEFT JOIN users u ON u.id = p.updated_by
           WHERE p.tenant_id = ?`,
        )
        .get(actor.tenant_id) as
        | {
            version: number;
            enabled: number;
            execution_mode: string;
            fail_mode: string;
            block_images: number;
            config_enc: string;
            updated_at: number;
            updated_by_email: string | null;
          }
        | undefined;

      const currentPack = deps.db
        .prepare(
          `SELECT payload_json FROM policy_packs
           WHERE tenant_id = ? AND revoked_at IS NULL
           ORDER BY issued_at DESC, rowid DESC LIMIT 1`,
        )
        .get(actor.tenant_id) as { payload_json: string } | undefined;
      const parsedPack = currentPack ? parsePolicyPackPayload(currentPack.payload_json) : undefined;
      const allowCustomModels = parsedPack ? parsedPack.models.allowCustom : true;

      if (!row) {
        return {
          policy: createDefaultSensitivePolicy(),
          allowCustomModels,
        };
      }

      const decrypted = JSON.parse(decryptSecret(deps.masterKey, row.config_enc)) as Record<
        string,
        unknown
      >;
      const policy = parseSensitivePolicyConfig({
        ...decrypted,
        version: row.version,
        enabled: row.enabled === 1,
        executionMode: row.execution_mode,
        failMode: row.fail_mode,
        blockImages: row.block_images === 1,
      });
      return {
        policy,
        allowCustomModels,
        updatedAt: row.updated_at,
        ...(row.updated_by_email ? { updatedByEmail: row.updated_by_email } : {}),
      };
    },

    /** 管理端保存并即时发布数据保护策略（词典加密入库，管理审计不记词条原文）。 */
    saveSensitivePolicy(actorId: string, rawInput: unknown): AdminSensitivePolicyView {
      const actor = requireAdmin(actorId);
      let validated: SensitivePolicyConfig;
      try {
        validated = parseSensitivePolicyConfig(rawInput);
      } catch (err) {
        if (err instanceof SensitivePolicyValidationError) {
          throw new IdentityError('invalid', err.message);
        }
        throw err;
      }

      // 首版固定方案 C（云端执行）；预留 local 仅在未来开启方案 A 后放开
      const existing = deps.db
        .prepare(`SELECT version FROM tenant_sensitive_policies WHERE tenant_id = ?`)
        .get(actor.tenant_id) as { version: number } | undefined;
      const nextVersion = (existing?.version ?? 0) + 1;
      const normalized: SensitivePolicyConfig = {
        ...validated,
        version: nextVersion,
        executionMode: 'cloud',
      };
      const enc = encryptSecret(deps.masterKey, JSON.stringify(normalized));
      const ts = now();

      deps.db
        .prepare(
          `INSERT INTO tenant_sensitive_policies
             (tenant_id, version, enabled, execution_mode, fail_mode, block_images, config_enc, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_id) DO UPDATE SET
             version = excluded.version,
             enabled = excluded.enabled,
             execution_mode = excluded.execution_mode,
             fail_mode = excluded.fail_mode,
             block_images = excluded.block_images,
             config_enc = excluded.config_enc,
             updated_at = excluded.updated_at,
             updated_by = excluded.updated_by`,
        )
        .run(
          actor.tenant_id,
          nextVersion,
          normalized.enabled ? 1 : 0,
          normalized.executionMode,
          normalized.failMode,
          normalized.blockImages ? 1 : 0,
          enc,
          ts,
          actorId,
        );

      // 管理动作审计只记版本与开关状态，绝不记录词条或正则原文（26 §10.3）
      recordAudit(actorId, 'update-sensitive-policy', {
        targetRef: `v${nextVersion}:${normalized.enabled ? 'enabled' : 'disabled'}`,
      });
      return this.getSensitivePolicy(actorId);
    },

    /** 写入周期聚合统计增量（ISO 周桶，无人员与按天维度，SD-Q10=A / Q43）。 */
    recordSensitiveStats(tenantId: string, increments: readonly SensitiveStatsIncrement[]): void {
      if (increments.length === 0) return;
      const bucket = isoWeekBucket(now());
      const stmt = deps.db.prepare(
        `INSERT INTO tenant_sensitive_stats
           (tenant_id, policy_version, period_bucket, rule_type, action, hit_count)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, policy_version, period_bucket, rule_type, action)
         DO UPDATE SET hit_count = hit_count + excluded.hit_count`,
      );
      for (const item of increments) {
        if (!Number.isInteger(item.count) || item.count <= 0) continue;
        stmt.run(tenantId, item.policyVersion, bucket, item.category, item.action, item.count);
      }
    },

    /** 管理端查询近 7 天 / 30 天按类型与版本的周期聚合命中计数（SD-Q10=A）。 */
    getSensitiveStats(actorId: string, window: '7d' | '30d'): AdminSensitiveStats {
      const actor = requireAdmin(actorId);
      const weeks = window === '7d' ? 2 : 5;
      const buckets = recentIsoWeekBuckets(now(), weeks);
      const placeholders = buckets.map(() => '?').join(', ');
      const rows = deps.db
        .prepare(
          `SELECT policy_version, rule_type, action, SUM(hit_count) AS total
           FROM tenant_sensitive_stats
           WHERE tenant_id = ? AND period_bucket IN (${placeholders})
           GROUP BY policy_version, rule_type, action
           ORDER BY total DESC, rule_type ASC`,
        )
        .all(actor.tenant_id, ...buckets) as {
        policy_version: number;
        rule_type: string;
        action: string;
        total: number;
      }[];
      const items = rows.map((r) => ({
        policyVersion: r.policy_version,
        ruleType: r.rule_type,
        action: r.action,
        count: Number(r.total ?? 0),
      }));
      return {
        window,
        totalHits: items.reduce((sum, item) => sum + item.count, 0),
        items,
      };
    },
  };
}

export type Identity = ReturnType<typeof createIdentity>;

/** 管理端成员。没有任务 / 产物 / prompt。 */
export interface AdminMember {
  readonly id: string;
  readonly email?: string | undefined;
  readonly phone?: string | undefined;
  readonly role: Role;
  readonly quotaClass: string;
}

/** 策略包的人类可读投影。没有任务 / 产物 / prompt。 */
export interface AdminPolicyPackView {
  readonly id: string;
  readonly kid: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly graceUntil?: number | undefined;
  readonly disabledModels: readonly string[];
  readonly disabledProfiles: readonly string[];
  readonly allowCustom: boolean;
  readonly reason?: string | undefined;
  readonly allowManagedHooksOnly: boolean;
  readonly disableShare: boolean;
  readonly disableSlots: boolean;
  readonly forceAudit: boolean;
  readonly disableOfficialHub: boolean;
  readonly revoked: boolean;
  readonly actorEmail?: string | undefined;
  readonly actorPhone?: string | undefined;
}

export type IdentityAuditAction =
  | 'grant-admin'
  | 'revoke-admin'
  | 'update-model-key'
  | 'delete-model'
  | 'issue-policy-pack'
  | 'revoke-policy-pack'
  | 'invite-member'
  | 'issue-invite-code'
  | 'rotate-invite-code'
  | 'revoke-invite'
  | 'add-member'
  | 'remove-member'
  | 'set-quota'
  | 'assign-quota-class'
  | 'delete-quota-class'
  | 'update-sensitive-policy';

/** 身份面审计。没有任务 / 产物 / prompt。 */
export interface IdentityAuditRow {
  readonly at: number;
  readonly action: IdentityAuditAction;
  readonly actorEmail?: string | undefined;
  readonly actorPhone?: string | undefined;
  readonly targetEmail?: string | undefined;
  readonly targetPhone?: string | undefined;
  readonly targetRef?: string | undefined;
}

/** 按人当期累计。没有按天字段。 */
export interface AdminUsageMember {
  readonly id: string;
  readonly email?: string | undefined;
  readonly phone?: string | undefined;
  readonly used: number;
  readonly limit: number;
  readonly quotaClass: string;
  readonly exhausted: boolean;
}

/** 管理端用量。没有 days / series / byDay。 */
export interface AdminUsage {
  readonly tenantUsed: number;
  readonly members: readonly AdminUsageMember[];
}

/** 待接受的邀请。没有任务 / 产物 / prompt。邮件邀请带 email，邀请码带 code。 */
export interface AdminInvite {
  readonly id: string;
  readonly channel: 'email' | 'code';
  readonly email?: string | undefined;
  readonly code?: string | undefined;
  readonly role: Role;
  readonly quotaClass: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly invitedByEmail?: string | undefined;
  readonly maxUses?: number | undefined;
  readonly useCount?: number | undefined;
  readonly pendingCount?: number | undefined;
}

/** 客户在加入页看到的邀请码。没有成员名单，也没有码本身。 */
export interface InviteCodeInfo {
  readonly tenantName: string;
  readonly expiresAt: number;
  readonly role: Role;
  readonly quotaClass: string;
}

export interface InviteCodeRedeemUndo {
  readonly userId: string;
  readonly redemptionId: string;
  readonly codeId: string;
  readonly createdUser: boolean;
}

export interface InviteCodeRedeemResult {
  readonly status: 'joined' | 'verify-email';
  readonly undo?: InviteCodeRedeemUndo | undefined;
}

/** 一台还停在旧策略包上的设备。只有设备身份，没有它在做什么。 */
export interface StaleDevice {
  readonly deviceId: string;
  readonly name: string;
  readonly platform: string;
  readonly lastSeenAt: number;
  readonly ownerEmail?: string | undefined;
  readonly pulledAt?: number | undefined;
}

/** 策略包生效面。下发是拉取不是推送，所以"已签发"不等于"已生效"。 */
export interface PolicyReach {
  readonly packId?: string | undefined;
  readonly total: number;
  readonly pulled: number;
  readonly stale: readonly StaleDevice[];
}

/** 租户级的额度提醒设置。没有内容面字段。 */
export interface TenantSettings {
  readonly warnMember: boolean;
  readonly warnPercent: number;
  readonly warnAdmin: boolean;
}

export type HostedModelKind = 'text' | 'image' | 'video';

export function inferHostedModelKind(provider: string): HostedModelKind {
  if (provider === 'ark-seedream' || provider === 'openai-images') return 'image';
  if (provider === 'ark-seedance') return 'video';
  return 'text';
}

export function normalizeHostedModelKind(
  kind: string | null | undefined,
  provider: string,
): HostedModelKind {
  if (kind === 'text' || kind === 'image' || kind === 'video') return kind;
  return inferHostedModelKind(provider);
}

/** 云端转发内部模型配置（含解密密钥，绝不进入客户端契约）。 */
export interface HostedModelConfig {
  readonly modelId: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly provider: string;
  readonly upstreamModel: string;
  readonly adapter: string;
  readonly kind: HostedModelKind;
}

/** 客户端目录条目。类型上没有 apiKey / baseUrl。 */
export interface PublicModel {
  readonly id: string;
  readonly displayName: string;
  readonly provider: string;
  readonly upstreamModel: string;
  readonly adapter: string;
  readonly kind: HostedModelKind;
  readonly credentialSource: 'hosted';
  readonly layer: 'tenant';
}

/** 管理端数据保护策略视图（含当前策略包是否允许 BYOK）。 */
export interface AdminSensitivePolicyView {
  readonly policy: SensitivePolicyConfig;
  readonly allowCustomModels: boolean;
  readonly updatedAt?: number | undefined;
  readonly updatedByEmail?: string | undefined;
}

/** 按类型、按版本的周期聚合命中计数项（无人员、无按天时间线）。 */
export interface AdminSensitiveStatItem {
  readonly policyVersion: number;
  readonly ruleType: string;
  readonly action: string;
  readonly count: number;
}

export interface AdminSensitiveStats {
  readonly window: '7d' | '30d';
  readonly totalHits: number;
  readonly items: readonly AdminSensitiveStatItem[];
}

import { balance } from './credits.js';
import { month } from './db.js';
import { TOTP } from 'otpauth';
import { z } from 'zod';
import {
  ACCESS_TTL_SEC,
  signAccessToken,
  signOpsToken,
  verifyCodeChallenge,
} from '@evowork/account';
import {
  PROD_ARGON,
  hashPasswordAsync,
  verifyPasswordAsync,
  validatePasswordStrength,
} from '../password.js';
import { decryptSecret, encryptSecret } from '../secret-box.js';
import {
  check,
  token,
  digest,
  id,
  email,
  invite,
  transaction,
  bump,
  type Db,
  type Context,
} from './db.js';

const password = z.string().min(1).max(256);
const credentials = z.object({ email, password });
const timestamps = () => {
  const iat = Math.floor(Date.now() / 1000);
  return { iat, exp: iat + ACCESS_TTL_SEC };
};
async function hash(value: string) {
  const valid = validatePasswordStrength(value);
  if (!valid.ok) throw new Error(valid.message);
  return hashPasswordAsync(value, PROD_ARGON);
}

export async function bootstrapOps(ctx: Context) {
  const op = ctx.operator;
  if (!op) return;
  check(/^[A-Z2-7]{32,}$/.test(op.secret), 400, '需要有效的 TOTP 密钥');
  await transaction(ctx.pool, async (db) => {
    if ((await db.query('SELECT id FROM platform_ops_users LIMIT 1')).rowCount) return;
    await db.query(
      "INSERT INTO platform_ops_users(id,email,password_hash,ops_role,otp_enc) VALUES($1,$2,$3,'super_ops',$4) ON CONFLICT DO NOTHING",
      [id(), email.parse(op.email), await hash(op.password), encryptSecret(ctx.master, op.secret)],
    );
  });
}
export async function opsLogin(db: Db, ctx: Context, body: unknown) {
  const input = credentials.extend({ otp: z.string().regex(/^\d{6}$/) }).parse(body);
  const op = (
    await db.query("SELECT * FROM platform_ops_users WHERE email=$1 AND status='active'", [
      input.email,
    ])
  ).rows[0];
  check(
    op && (await verifyPasswordAsync(input.password, op.password_hash)),
    401,
    '账号或验证码错误',
  );
  const otp = new TOTP({ secret: decryptSecret(ctx.master, op.otp_enc) });
  const timestamp = Date.now();
  const offset = otp.validate({ token: input.otp, window: 1, timestamp });
  check(
    offset !== null &&
      (
        await db.query(
          'UPDATE platform_ops_users SET last_counter=$2 WHERE id=$1 AND last_counter<$2',
          [op.id, otp.counter({ timestamp }) + offset],
        )
      ).rowCount,
    401,
    '验证码错误或已使用',
  );
  return {
    accessToken: signOpsToken(
      ctx.keys.privatePem,
      { sub: op.id, aud: 'evowork-ops', role: op.ops_role, scope: 'ops', ...timestamps() },
      ctx.keys.kid,
    ),
  };
}

export async function currentMember(db: Db, t: string, u: string, write = false) {
  const m = (
    await db.query(
      `SELECT m.*,t.kind,t.name,t.authz_version,t.status company_status,t.license_expires_at,t.sensitive_enabled,t.default_model
 FROM memberships m JOIN tenants t ON t.id=m.tenant_id WHERE m.tenant_id=$1 AND m.user_id=$2`,
      [t, u],
    )
  ).rows[0];
  check(
    m &&
      m.activated &&
      m.seat_assigned &&
      m.status === 'active' &&
      m.company_status !== 'suspended',
    403,
    '公司或成员已停用，或尚未分配席位',
  );
  if (write)
    check(
      m.company_status !== 'readonly' &&
        (!m.license_expires_at || m.license_expires_at > new Date()),
      403,
      '公司只读或已到期',
    );
  return m;
}
async function activate(db: Db, body: unknown) {
  const input = z.object({ token: z.string().length(43), password }).parse(body);
  const inv = (
    await db.query('DELETE FROM invitations WHERE digest=$1 AND expires_at>now() RETURNING *', [
      digest(input.token),
    ])
  ).rows[0];
  check(inv, 400, '链接已失效');
  const u = inv.user_id;
  const user = (await db.query('SELECT * FROM users WHERE id=$1 FOR UPDATE', [u])).rows[0];
  if (user.password_hash && !inv.reset) {
    check(
      await verifyPasswordAsync(input.password, user.password_hash),
      401,
      '请输入已有账号的密码',
    );
  } else {
    const valid = validatePasswordStrength(input.password);
    if (!valid.ok) check(false, 400, valid.message);
    await db.query('UPDATE users SET password_hash=$2 WHERE id=$1', [
      u,
      await hash(input.password),
    ]);
    if (inv.reset) await invalidate(db, u);
  }
  const personal = id();
  if (
    (
      await db.query(
        "INSERT INTO tenants(id,name,kind,owner_user_id,seats_limit) VALUES($1,'个人空间','personal',$2,1) ON CONFLICT DO NOTHING",
        [personal, u],
      )
    ).rowCount
  ) {
    await db.query(
      "INSERT INTO memberships(tenant_id,user_id,role,activated,seat_assigned) VALUES($1,$2,'member',true,true)",
      [personal, u],
    );
    await db.query('INSERT INTO tenant_credit_balances(tenant_id) VALUES($1)', [personal]);
  }
  if (inv.tenant_id) {
    check(
      (
        await db.query(
          "UPDATE memberships SET activated=true WHERE tenant_id=$1 AND user_id=$2 AND status='active'",
          [inv.tenant_id, u],
        )
      ).rowCount,
    );
    await bump(db, inv.tenant_id);
  }
  return { ok: true };
}
const device = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/);
async function login(db: Db, ctx: Context, body: unknown) {
  const input = credentials
    .extend({
      account: z.boolean().optional(),
      tenantId: z.uuid().optional(),
      redirect_uri: z.string().max(512).optional(),
      code_challenge: z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/)
        .optional(),
      device_id: device.default('browser'),
    })
    .parse(body);
  const user = (await db.query('SELECT * FROM users WHERE email=$1', [input.email])).rows[0];
  check(
    user?.password_hash && (await verifyPasswordAsync(input.password, user.password_hash)),
    401,
    '邮箱或密码错误',
  );
  if (!input.tenantId) {
    const session = input.account ? token() : undefined;
    if (session)
      check(
        (
          await db.query(
            "insert into account_sessions select $1,id,now()+interval '15 minutes' from users where id=$2 and password_hash=$3 for update",
            [digest(session), user.id, user.password_hash],
          )
        ).rowCount,
      );
    return {
      session,
      spaces: (
        await db.query(
          `SELECT t.id,t.name,t.kind,m.role FROM tenants t JOIN memberships m ON t.id=m.tenant_id
 WHERE m.user_id=$1 AND activated AND seat_assigned AND m.status='active' AND t.status<>'suspended' ORDER BY t.name`,
          [user.id],
        )
      ).rows,
    };
  }
  const m = await currentMember(db, input.tenantId, user.id);
  const uri = input.redirect_uri;
  check(uri && input.code_challenge, 400, '需要 PKCE 授权');
  const consoleLogin = uri === ctx.consoleOrigin + '/callback';
  check(
    (m.kind === 'personal' &&
      uri === 'evowork-mobile://oauth/callback' &&
      /^mob_[0-9a-f]{16}$/.test(input.device_id)) ||
      consoleLogin ||
      (/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/callback$/.test(uri) &&
        Number(uri.split(':')[2]?.split('/')[0]) <= 65535),
  );
  if (consoleLogin) check(m.kind === 'company' && ['boss', 'admin'].includes(m.role));
  const code = token();
  await db.query("INSERT INTO devices VALUES($1,$2,$3,$4,now()+interval '90 seconds',$5,$6)", [
    digest(code),
    input.tenantId,
    user.id,
    input.device_id,
    input.code_challenge,
    uri,
  ]);
  return { code };
}
async function exchange(db: Db, ctx: Context, body: unknown) {
  const input = z
    .discriminatedUnion('grant_type', [
      z.object({
        grant_type: z.literal('authorization_code'),
        code: z.string(),
        code_verifier: z.string().min(43).max(128),
        redirect_uri: z.string(),
        device_id: device,
      }),
      z.object({ grant_type: z.literal('refresh_token'), refresh_token: z.string() }),
      z.object({ grant_type: z.literal('revoke'), refresh_token: z.string() }),
    ])
    .parse(body);
  if (input.grant_type === 'revoke') {
    await db.query('DELETE FROM devices WHERE digest=$1', [digest(input.refresh_token)]);
    return { ok: true };
  }
  const code = input.grant_type === 'authorization_code';
  const d = (
    await db.query('DELETE FROM devices WHERE digest=$1 AND expires_at>now() RETURNING *', [
      digest(code ? input.code : input.refresh_token),
    ])
  ).rows[0];
  check(d && Boolean(d.challenge) === code, 401, '凭据已失效');
  if (code)
    check(
      input.redirect_uri === d.redirect_uri &&
        input.device_id === d.device_id &&
        verifyCodeChallenge(input.code_verifier, d.challenge),
      401,
      '授权校验失败',
    );
  const m = await currentMember(db, d.tenant_id, d.user_id);
  const accessToken = signAccessToken(
    ctx.keys.privatePem,
    {
      sub: d.user_id,
      tenant: d.tenant_id,
      deviceId: d.device_id,
      role: m.role,
      position: m.position_code,
      data_scope: m.data_scope,
      aud: m.kind === 'company' ? 'evowork-enterprise' : 'evowork-personal',
      quotaClass: 'default',
      scope: 'gateway',
      ...timestamps(),
    },
    ctx.keys.kid,
  );
  const refreshToken = token();
  await db.query(
    "INSERT INTO devices(digest,tenant_id,user_id,device_id,expires_at) VALUES($1,$2,$3,$4,now()+interval '30 days')",
    [digest(refreshToken), d.tenant_id, d.user_id, d.device_id],
  );
  return { accessToken, refreshToken };
}

export async function auth(db: Db, ctx: Context, path: string, body: unknown) {
  switch (path) {
    case '/auth/v1/account':
      return account(db, body);
    case '/ops/v1/login':
      return opsLogin(db, ctx, body);
    case '/v1/oauth/token':
      return exchange(db, ctx, body);
    case '/auth/v1/login':
      return login(db, ctx, body);
    case '/auth/v1/activate':
      return activate(db, body);
    case '/auth/v1/register': {
      const pending = await invite(db, ctx, z.object({ email }).parse(body).email);
      await pending?.send();
      return { ok: true };
    }
    case '/auth/v1/reset': {
      const address = z.object({ email }).parse(body).email;
      const user = (
        await db.query(
          'SELECT id FROM users WHERE email=$1 AND password_hash IS NOT NULL FOR UPDATE',
          [address],
        )
      ).rows[0];
      if (user) {
        const raw = token();
        await db.query('DELETE FROM invitations WHERE user_id=$1 AND reset', [user.id]);
        await db.query(
          "INSERT INTO invitations(reset,digest,user_id,expires_at) VALUES(true,$1,$2,now()+interval '30 minutes')",
          [digest(raw), user.id],
        );
        await ctx.mailer.send({ to: address, template: 'reset', token: raw });
      }
      return { ok: true };
    }
    default:
      check(false, 404, '未知入口');
  }
}
async function invalidate(db: Db, u: string) {
  await db.query('delete from devices where user_id=$1', [u]);
  await db.query('delete from account_sessions where user_id=$1', [u]);
}
async function account(db: Db, body: unknown) {
  const p = z
    .discriminatedUnion('action', [
      z.object({ action: z.enum(['read', 'logout', 'revoke_all']) }),
      z.object({ action: z.literal('revoke'), tenant: z.uuid(), device }),
      z.object({ action: z.literal('alerts'), enabled: z.boolean() }),
      z.object({ action: z.literal('password'), password, next: password }),
      z.object({ action: z.literal('close'), email, password }),
    ])
    .parse(body);
  const key = digest(z.object({ session: z.string().length(43) }).parse(body).session);
  const user = (
    await db.query(
      `select u.*,t.id personal from account_sessions s join users u on s.user_id=u.id join tenants t on t.owner_user_id=u.id and t.kind='personal' and t.status='active' where s.digest=$1 and s.expires_at>now() for update of u,s`,
      [key],
    )
  ).rows[0];
  check(user, 401, '登录已过期，请重新登录');
  const u = user.id;
  if (p.action === 'logout') {
    await db.query('delete from account_sessions where digest=$1', [key]);
    return { ok: true };
  }
  if (p.action === 'password' || p.action === 'close') {
    check(await verifyPasswordAsync(p.password, user.password_hash), 403, '当前密码错误');
    if (p.action === 'password') {
      const strength = validatePasswordStrength(p.next);
      if (!strength.ok) check(false, 400, strength.message);
      await db.query('update users set password_hash=$2 where id=$1', [u, await hash(p.next)]);
    } else {
      check(p.email === user.email, 400, '请输入当前账号邮箱');
      check(
        !(
          await db.query(
            "select from memberships m join tenants t on t.id=m.tenant_id where user_id=$1 and m.status='active' and t.kind='company'",
            [u],
          )
        ).rowCount,
        409,
        '请先由企业管理员办理成员交接和停用',
      );
      const b = await balance(db, user.personal);
      check(b.reserved === '0', 409, '仍有未结算任务，请稍后重试');
      await db.query(
        "update memberships set status='disabled',seat_assigned=false where user_id=$1",
        [u],
      );
      await db.query("update tenants set status='suspended' where id=$1", [user.personal]);
      await db.query('update users set email=$2,password_hash=null,warn_opt_out=true where id=$1', [
        u,
        id() + '@closed.invalid',
      ]);
    }
    await db.query('delete from invitations where user_id=$1 and (reset or $2)', [
      u,
      p.action === 'close',
    ]);
    await invalidate(db, u);
    return { signedOut: true };
  }
  if (p.action === 'alerts') {
    user.warn_opt_out = !p.enabled;
    await db.query('update users set warn_opt_out=$2 where id=$1', [u, user.warn_opt_out]);
  }
  if (p.action === 'revoke_all') {
    await db.query('delete from devices where user_id=$1', [u]);
    await db.query('delete from account_sessions where user_id=$1 and digest<>$2', [u, key]);
  }
  if (p.action === 'revoke')
    await db.query('delete from devices where user_id=$1 and tenant_id=$2 and device_id=$3', [
      u,
      p.tenant,
      p.device,
    ]);
  const b = await balance(db, user.personal);
  const devices = (
    await db.query(
      `select d.tenant_id tenant,t.name,d.device_id device,max(d.issued_at) issued,max(d.expires_at) expires from devices d join tenants t on d.tenant_id=t.id where d.user_id=$1 and d.expires_at>now() and d.challenge is null group by d.tenant_id,t.name,d.device_id order by issued desc`,
      [u],
    )
  ).rows;
  const used =
    (
      await db.query(
        'select credits_used from credit_user_monthly where tenant_id=$1 and user_id=$2 and period_month=$3',
        [user.personal, u, month()],
      )
    ).rows[0]?.credits_used ?? '0';
  return {
    email: user.email,
    alerts: !user.warn_opt_out,
    devices,
    used,
    available: b.available,
    reserved: b.reserved,
  };
}

import { z } from 'zod';
import { TOTP } from 'otpauth';
import { decryptSecret } from '../secret-box.js';
import { verifyPasswordAsync } from '../password.js';
import { browser, challenge, contact, keyed, phoneNumber, verify, consume } from './sms.js';
import { check, Problem, id, email, type Context, type Db } from './db.js';

const otp = z.string().regex(/^\d{6}$/);
const credentials = z.object({
  email: email.optional(),
  phone: phoneNumber.optional(),
  password: z.string().min(1).max(256),
  otp: otp.optional(),
});
async function identify(db: Db, ctx: Context, body: unknown) {
  const input = credentials.parse(body);
  const op = (
    await db.query(
      `select * from platform_ops_users where status='active' and (email=$1 or (phone_lookup=$2 and phone_verified_at is not null)) for update`,
      [input.phone ? null : input.email, input.phone ? keyed(ctx, 'ops', input.phone) : null],
    )
  ).rows[0];
  check(
    op && (await verifyPasswordAsync(input.password, op.password_hash)),
    401,
    '账号或验证码错误',
  );
  return op;
}
export async function totp(
  db: Db,
  ctx: Context,
  op: { id: string; otp_enc: string },
  code: string,
) {
  const factor = new TOTP({ secret: decryptSecret(ctx.master, op.otp_enc) });
  const timestamp = Date.now();
  const offset = factor.validate({ token: code, window: 1, timestamp });
  return (
    offset !== null &&
    !!(
      await db.query(
        'update platform_ops_users set last_counter=$2 where id=$1 and last_counter<$2',
        [op.id, factor.counter({ timestamp }) + offset],
      )
    ).rowCount
  );
}
function allowed(role: string) {
  return role === 'sales_ops' || role === 'support_ops';
}
async function pending(db: Db, ctx: Context, loginId: string) {
  const op = (
    await db.query(
      `select o.*,c.phone_lookup bound from ops_login_challenges c join platform_ops_users o on o.id=c.actor and o.ops_role=c.role
 where c.id=$1 and c.session_hash=$2 and c.expires_at>now() and c.attempts<5 and o.status='active' for update of c,o`,
      [loginId, browser(ctx).session],
    )
  ).rows[0];
  check(op, 401, '登录请求已失效，请重新登录');
  return op;
}
export async function opsFactor(db: Db, ctx: Context, path: string, body: unknown) {
  if (path === '/ops/v1/login/bind') {
    const input = credentials.extend({ otp, newPhone: phoneNumber }).parse(body);
    const op = await identify(db, ctx, input);
    check(allowed(op.ops_role) && !op.phone_lookup);
    check(await totp(db, ctx, op, input.otp), 401, '请使用原身份验证器');
    return challenge(db, ctx, 'ops-bind', input.newPhone, op.id, {
      role: op.ops_role,
      enc: contact(ctx, input.newPhone, 'ops').enc,
    });
  }
  if (path === '/ops/v1/login/bind/verify') {
    const r = await verify(db, ctx, 'ops-bind', body);
    if (r instanceof Problem) return r;
    const c = contact(ctx, decryptSecret(ctx.master, r.binding.enc!), 'ops');
    check(allowed(r.binding.role!) && c.lookup === r.lookup);
    check(
      (
        await db.query(
          `update platform_ops_users set phone_enc=$2,phone_lookup=$3,phone_mask=$4,phone_verified_at=now() where id=$1 and phone_lookup is null and status='active' and ops_role=$5`,
          [r.subject, c.enc, c.lookup, c.mask, r.binding.role],
        )
      ).rowCount,
    );
    await consume(db, ctx, 'ops-bind', r.proof);
    return { ok: true };
  }
  const { loginId } = z.object({ loginId: z.uuid().optional() }).parse(body);
  if (!loginId) {
    check(path === '/ops/v1/login');
    const op = await identify(db, ctx, body);
    const input = credentials.parse(body);
    if (input.otp) {
      check(await totp(db, ctx, op, input.otp), 401, '验证码错误或已使用');
      return { authenticated: op };
    }
    const sms = !!(allowed(op.ops_role) && op.phone_verified_at && ctx.sms);
    const next = id();
    await db.query(
      "insert into ops_login_challenges(id,actor,role,session_hash,phone_lookup,expires_at) values($1,$2,$3,$4,$5,now()+interval '5 minutes')",
      [next, op.id, op.ops_role, browser(ctx).session, sms ? op.phone_lookup : null],
    );
    return {
      loginId: next,
      factors: sms ? ['totp', 'sms'] : ['totp'],
      mask: sms ? op.phone_mask : undefined,
    };
  }
  const op = await pending(db, ctx, loginId);
  if (path === '/ops/v1/login/sms' || (body as { factor?: string }).factor === 'sms') {
    check(allowed(op.ops_role) && op.phone_verified_at && op.bound === op.phone_lookup);
    if (path === '/ops/v1/login/sms') {
      z.strictObject({ loginId: z.uuid() }).parse(body);
      return challenge(db, ctx, 'ops-login', decryptSecret(ctx.master, op.phone_enc), op.id, {
        loginId,
      });
    }
    const result = await verify(db, ctx, 'ops-login', body);
    if (result instanceof Problem) return result;
    check(
      result.subject === op.id && result.lookup === op.bound && result.binding.loginId === loginId,
    );
    await consume(db, ctx, 'ops-login', result.proof);
  } else {
    const input = z.object({ otp }).parse(body);
    if (!(await totp(db, ctx, op, input.otp))) {
      await db.query('update ops_login_challenges set attempts=attempts+1 where id=$1', [loginId]);
      return new Problem(401, '验证码错误或已使用');
    }
  }
  await db.query('delete from ops_login_challenges where id=$1', [loginId]);
  return { authenticated: op };
}

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { encryptSecret, decryptSecret } from '../secret-box.js';
import { check, Problem, id, token, digest, type Db, type Context } from './db.js';

export const phoneNumber = z
  .string()
  .trim()
  .max(24)
  .transform((s) => s.replace(/[\s-]/g, '').replace(/^\+86/, ''))
  .pipe(z.string().regex(/^1[3-9]\d{9}$/))
  .transform((s) => '+86' + s);
export function keyed(ctx: Context, domain: string, value: string) {
  return createHmac('sha256', ctx.master)
    .update(domain + '\0' + value)
    .digest('hex');
}
export function contact(ctx: Context, phone: string, realm = 'enterprise') {
  return {
    lookup: keyed(ctx, realm, phone),
    enc: encryptSecret(ctx.master, phone),
    mask: phone.slice(3, 6) + '****' + phone.slice(-4),
  };
}
export function browser(ctx: Context) {
  const r = ctx.request;
  check(r, 400, '请使用原浏览器继续验证');
  return r;
}
// 按固定顺序加事务锁，所有实例共享滚动计数。IP 只取反代追加的最后一跳。
export async function limit(
  db: Db,
  ctx: Context,
  phone: string,
  tenant?: string,
  notification = false,
  realm: 'enterprise' | 'ops' = 'enterprise',
  eligible = true,
) {
  const r = browser(ctx);
  const buckets: [string, number, number][] = [
    ['ip:' + r.ip, 100, 500],
    ['device:' + r.session, 60, 300],
  ];
  if (eligible) {
    buckets.unshift(['all', 1000, 10000]);
    buckets.push(['phone:' + realm + ':' + phone, 10, 20]);
    if (tenant) buckets.push(['company:' + tenant, 200, 2000]);
    if (!notification) buckets.push(['cooldown:' + realm + ':' + phone, 1, 20]);
  } else if (!notification) {
    buckets.push(['decoy:' + realm + ':' + r.session + ':' + phone, 1, 20]);
  }
  for (const [label, hour, day] of buckets) {
    const bucket = keyed(ctx, 'rate', label);
    await db.query('select pg_advisory_xact_lock(hashtextextended($1, 21))', [bucket]);
    const row = (
      await db.query(
        `select count(*) total,count(*) filter(where at_time>clock_timestamp()-$2::interval) recent from sms_limits where bucket=$1 and at_time>clock_timestamp()-interval '1 day'`,
        [
          bucket,
          label.startsWith('cooldown:') || label.startsWith('decoy:') ? '60 seconds' : '1 hour',
        ],
      )
    ).rows[0];
    check(+row.total < day && +row.recent < hour, 429, '操作频繁，请稍后再试');
    await db.query('insert into sms_limits(bucket) values($1)', [bucket]);
  }
}
export async function limitQuery(db: Db, ctx: Context, deliveryId: string) {
  const r = browser(ctx);
  const buckets: [string, number, number][] = [
    ['query-ip:' + r.ip, 60, 300],
    ['query:' + deliveryId, 10, 30],
  ];
  for (const [label, hour, day] of buckets) {
    const bucket = keyed(ctx, 'rate', label);
    await db.query('select pg_advisory_xact_lock(hashtextextended($1, 21))', [bucket]);
    const row = (
      await db.query(
        `select count(*) total,count(*) filter(where at_time>clock_timestamp()-interval '1 hour') recent from sms_limits where bucket=$1 and at_time>clock_timestamp()-interval '1 day'`,
        [bucket],
      )
    ).rows[0];
    check(+row.total < day && +row.recent < hour, 429, '查询过于频繁，请稍后再试');
    await db.query('insert into sms_limits(bucket) values($1)', [bucket]);
  }
}
export async function queue(
  db: Db,
  ctx: Context,
  phone: string,
  request:
    | { invitation: string; generation: number }
    | { challenge: string; code: string; eligible: boolean },
) {
  const provider = ctx.sms;
  check(provider, 503, '短信服务暂不可用，请使用密码或原验证方式');
  const key = id(),
    invite = 'invitation' in request;
  if (invite) check(provider.invites, 409, '短信邀请未开启，请选择邮箱');
  await db.query(
    'insert into sms_deliveries(id,invitation_id,generation,challenge_id,template) values($1,$2,$3,$4,$5)',
    [
      key,
      invite ? request.invitation : null,
      invite ? request.generation : null,
      invite ? null : request.challenge,
      provider.template(invite ? 'invite' : 'code'),
    ],
  );
  // 未知状态不自动重试。验证码只存在于短生命周期闭包，不写入发送表。
  browser(ctx).after(async () => {
    const claim = await ctx.pool.query(
      "update sms_deliveries set state='unknown' where id=$1 and state='pending' returning id",
      [key],
    );
    if (!claim.rowCount) return;
    if (!invite && !request.eligible) {
      await ctx.pool.query(
        "update sms_deliveries set state='failed',error_class='suppressed' where id=$1",
        [key],
      );
      return;
    }
    const result = await provider
      .send(phone, key, invite ? undefined : request.code)
      .catch(() => ({ state: 'unknown' as const, bizId: undefined }));
    await ctx.pool.query(
      `update sms_deliveries set state=$2,biz_id=$3,accepted_at=case when $3::text is not null then now() end,error_class=case when $2='failed' then 'rejected' when $2='unknown' then 'unconfirmed' end where id=$1 and state='unknown'`,
      [key, result.state, result.bizId],
    );
  }, !invite);
}

export async function challenge(
  db: Db,
  ctx: Context,
  purpose: string,
  phone: string,
  subject: string | undefined,
  binding: Record<string, unknown> = {},
  tenant?: string,
) {
  const realm = purpose.startsWith('ops-') ? 'ops' : 'enterprise';
  const lookup = keyed(ctx, realm, phone),
    challengeId = id();
  const code = randomInt(1000000).toString().padStart(6, '0');
  await limit(db, ctx, phone, tenant, false, realm, !!subject);
  // 首次绑定按账号废弃旧码，避免不同用户对同一号码的挑战相互影响。
  if (purpose === 'bind' && subject)
    await db.query(
      "update sms_challenges set verifier=null,proof_hash=null,consumed_at=now() where subject=$1 and purpose='bind' and consumed_at is null",
      [subject],
    );
  else if (subject)
    await db.query(
      `update sms_challenges set verifier=null,proof_hash=null,consumed_at=now() where phone_lookup=$1 and (purpose=$2 or ($2='invite' and purpose='activate')) and consumed_at is null`,
      [lookup, purpose],
    );
  await db.query(
    `insert into sms_challenges(id,purpose,realm,phone_lookup,subject,session_hash,binding,verifier,expires_at) values($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '5 minutes')`,
    [
      challengeId,
      purpose,
      realm,
      lookup,
      subject,
      browser(ctx).session,
      binding,
      keyed(ctx, challengeId, code),
    ],
  );
  await queue(db, ctx, phone, { challenge: challengeId, code, eligible: !!subject });
  return { challengeId, retryAfter: 60 };
}
const invalid = () => new Problem(400, '验证码错误或已过期，请重新获取');
export const verification = z.object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) });
export async function verify(db: Db, ctx: Context, purpose: string, body: unknown) {
  const { challengeId, code } = verification.parse(body);
  const row = (
    await db.query(
      `select * from sms_challenges where id=$1 and purpose=$2 and session_hash=$3 and expires_at>clock_timestamp() and verifier is not null and consumed_at is null for update`,
      [challengeId, purpose, browser(ctx).session],
    )
  ).rows[0];
  if (!row) return invalid();
  const match = timingSafeEqual(
    Buffer.from(row.verifier),
    Buffer.from(keyed(ctx, challengeId, code)),
  );
  if (!match || !row.subject) {
    await db.query(
      `update sms_challenges set attempts=attempts+1,verifier=case when attempts<4 then verifier end, consumed_at=case when attempts>=4 then now() end where id=$1`,
      [challengeId],
    );
    // 返回错误值，让请求事务提交失败次数后再响应。
    return invalid();
  }
  const proof = token();
  await db.query(
    "update sms_challenges set verifier=null,proof_hash=$2,expires_at=now()+interval '5 minutes' where id=$1",
    [challengeId, digest(proof)],
  );
  return {
    proof,
    subject: String(row.subject),
    lookup: String(row.phone_lookup),
    binding: row.binding as Record<string, string>,
    id: challengeId,
  };
}
export async function consume(db: Db, ctx: Context, purpose: string, proof: string) {
  const row = (
    await db.query(
      `update sms_challenges set consumed_at=now(),proof_hash=null where proof_hash=$1 and purpose=$2 and session_hash=$3 and expires_at>clock_timestamp() and consumed_at is null returning *`,
      [digest(proof), purpose, browser(ctx).session],
    )
  ).rows[0];
  check(row, 400, '验证已失效，请重新获取验证码');
  return row;
}
export const privileged = (role: string) => ['admin', 'boss'].includes(role);
export async function enterpriseSpaces(db: Db, user: string) {
  return (
    await db.query(
      `select t.id,t.name,t.kind,m.role from memberships m join tenants t on t.id=m.tenant_id where m.user_id=$1 and m.activated and m.status='active' and m.seat_assigned and t.kind='company' and t.status<>'suspended' order by t.name`,
      [user],
    )
  ).rows;
}
export async function canReset(db: Db, user: string) {
  const spaces = await enterpriseSpaces(db, user);
  return (
    spaces.length > 0 &&
    !spaces.some((s) => privileged(s.role)) &&
    !(
      await db.query(
        `select 1 from memberships where user_id=$1 and status='active' and role in ('admin','boss')`,
        [user],
      )
    ).rowCount
  );
}
const usage = z.enum(['invite', 'login', 'reset']);
export async function sendCode(db: Db, ctx: Context, body: unknown) {
  const { phone, purpose } = z.object({ phone: phoneNumber, purpose: usage }).parse(body);
  const row = (
    await db.query('select id,phone_verified_at,phone_risk from users where phone_lookup=$1', [
      keyed(ctx, 'enterprise', phone),
    ])
  ).rows[0];
  const user = row?.id;
  let eligible = false;
  let binding: Record<string, string> = {};
  if (purpose === 'invite') {
    const list = row && !row.phone_risk ? await invitations(db, user) : [];
    binding = Object.fromEntries(list.map((i) => [i.id, String(i.generation)]));
    eligible = list.length > 0;
  } else if (row?.phone_verified_at && !row.phone_risk) {
    eligible =
      purpose === 'reset'
        ? await canReset(db, user)
        : (await enterpriseSpaces(db, user)).length > 0;
  }
  return challenge(db, ctx, purpose, phone, eligible ? user : undefined, binding);
}
async function invitations(db: Db, user: string) {
  return (
    await db.query(
      `select i.id,i.generation,t.id as "tenantId",t.name from invitations i join tenants t on i.tenant_id=t.id join memberships m on m.tenant_id=t.id and m.user_id=i.user_id where i.user_id=$1 and i.channel='sms' and i.state='pending' and i.expires_at>now() and t.status in ('active','trial') and (t.license_expires_at is null or t.license_expires_at>now()) and m.status='active' and not m.activated and m.seat_assigned`,
      [user],
    )
  ).rows;
}
export async function verifyCode(db: Db, ctx: Context, body: unknown) {
  const { purpose, proof, invitationId } = z
    .object({
      purpose: usage,
      proof: z.string().length(43).optional(),
      invitationId: z.uuid().optional(),
    })
    .parse(body);
  if (proof && purpose === 'invite') {
    const choice = await consume(db, ctx, 'invite', proof);
    const selected = (await invitations(db, choice.subject)).find(
      (i) => i.id === invitationId && choice.binding[i.id] === String(i.generation),
    );
    check(selected, 400, '邀请已失效，请重新验证');
    const activation = token();
    await db.query(
      "update sms_challenges set purpose='activate',proof_hash=$2,binding=$3,consumed_at=null where id=$1",
      [choice.id, digest(activation), selected],
    );
    return { proof: activation };
  }
  const result = await verify(db, ctx, purpose, body);
  if (result instanceof Problem) return result;
  if (purpose === 'invite') {
    const list = (await invitations(db, result.subject)).filter(
      (i) => result.binding[i.id] === String(i.generation),
    );
    return {
      proof: result.proof,
      invitations: list.map(({ id, tenantId, name }) => ({ id, tenantId, name })),
    };
  }
  return {
    proof: result.proof,
    ...(purpose === 'login' ? { spaces: await enterpriseSpaces(db, result.subject) } : {}),
  };
}

export async function sensitive(
  db: Db,
  ctx: Context,
  user: string,
  tenant: string,
  action: string,
  body: unknown,
) {
  const { proof, password } = z
    .object({ proof: z.string().length(43).optional(), password: z.string().max(256).optional() })
    .parse(body);
  const row = (await db.query('select * from users where id=$1', [user])).rows[0];
  if (proof) {
    const grant = await consume(db, ctx, 'sensitive', proof);
    check(
      !row.phone_risk &&
        grant.subject === user &&
        grant.phone_lookup === row.phone_lookup &&
        grant.binding.tenant === tenant &&
        grant.binding.action === action,
    );
  } else {
    const { verifyPasswordAsync } = await import('../password.js');
    check(
      password && (await verifyPasswordAsync(password, row.password_hash)),
      403,
      '请重新验证当前管理员密码',
    );
  }
}
export async function sensitiveCode(
  db: Db,
  ctx: Context,
  user: string,
  tenant: string,
  verifyStep: boolean,
  body: unknown,
) {
  if (verifyStep) {
    const result = await verify(db, ctx, 'sensitive', body);
    if (result instanceof Problem) return result;
    check(result.subject === user && result.binding.tenant === tenant);
    return { proof: result.proof };
  }
  const { action } = z
    .object({ action: z.string().regex(/^members(\/[a-f0-9-]{36})?$/) })
    .parse(body);
  const row = (
    await db.query(
      'select phone_enc from users where id=$1 and phone_verified_at is not null and not phone_risk',
      [user],
    )
  ).rows[0];
  check(row, 403, '请使用原密码验证');
  return challenge(
    db,
    ctx,
    'sensitive',
    decryptSecret(ctx.master, row.phone_enc),
    user,
    { tenant, action },
    tenant,
  );
}

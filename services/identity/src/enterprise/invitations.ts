import { z } from 'zod';
import { encryptSecret, decryptSecret } from '../secret-box.js';
import { check, email, digest, id, token, bump, type Db, type Context } from './db.js';
import { browser, contact, keyed, limit, limitQuery, phoneNumber, queue } from './sms.js';

export class SmsQueryTask {
  constructor(
    readonly deliveryId: string,
    readonly phone: string,
    readonly bizId: string,
    readonly sent: Date,
  ) {}
}

export const destination = {
  channel: z.enum(['email', 'sms']).optional(),
  email: email.optional(),
  phone: phoneNumber.optional(),
  requestKey: z
    .string()
    .regex(/^[\w.-]{1,100}$/)
    .optional(),
};
type Address = z.infer<z.ZodObject<typeof destination>>;
export async function once<T extends Address>(
  db: Db,
  ctx: Context,
  scope: string,
  p: T,
  create: () => Promise<{ id: string; invitationId: string }>,
) {
  const channel = p.channel ?? (p.phone ? 'sms' : 'email');
  check(channel === 'sms' ? p.phone : p.email, 400, '请选择有效的邀请渠道');
  if (channel === 'sms') {
    check(ctx.sms?.invites, 409, '短信邀请未开启，请选择邮箱');
    check(p.requestKey, 400, '缺少邀请请求号');
  }
  if (!p.requestKey) return create();
  const hash = keyed(ctx, scope, JSON.stringify(p));
  await db.query('select pg_advisory_xact_lock(hashtextextended($1, 12))', [scope + p.requestKey]);
  const row = (
    await db.query('select * from invitation_requests where scope=$1 and request_key=$2', [
      scope,
      p.requestKey,
    ])
  ).rows[0];
  if (row) {
    check(row.fingerprint === hash, 409, '请求号已用于另一份邀请');
    return { id: row.tenant_id, invitationId: row.invitation_id };
  }
  const result = await create();
  await db.query('insert into invitation_requests values($1,$2,$3,$4,$5)', [
    scope,
    p.requestKey,
    hash,
    result.id,
    result.invitationId,
  ]);
  return result;
}

async function notify(
  db: Db,
  ctx: Context,
  inv: string,
  tenant: string,
  generation: number,
  raw: string,
  phone?: string,
  address?: string,
) {
  if (phone) {
    await limit(db, ctx, phone, tenant, true);
    await queue(db, ctx, phone, { invitation: inv, generation });
  } else {
    check(address);
    const delivery = id();
    await db.query(
      "insert into sms_deliveries(id,invitation_id,generation,template) values($1,$2,$3,'email')",
      [delivery, inv, generation],
    );
    browser(ctx).after(async () => {
      let state = 'accepted';
      try {
        await ctx.mailer.send({ to: address, template: 'invite', token: raw });
      } catch {
        state = 'failed';
      }
      await ctx.pool.query(
        "update sms_deliveries set state=$2,accepted_at=case when $2='accepted' then now() end where id=$1",
        [delivery, state],
      );
    });
  }
}
export async function issue(db: Db, ctx: Context, t: string, p: Address, first = false) {
  const channel = p.channel ?? (p.phone ? 'sms' : 'email');
  const mobile = channel === 'sms' ? p.phone : undefined;
  const c = p.phone ? contact(ctx, p.phone) : undefined;
  if (p.phone && p.email) {
    const accounts = (
      await db.query('select email,phone_lookup from users where email=$1 or phone_lookup=$2', [
        p.email,
        c?.lookup,
      ])
    ).rows;
    check(
      accounts.every(
        (r) =>
          (!r.email || r.email === p.email) &&
          (!r.phone_lookup || r.phone_lookup === c?.lookup) &&
          (mobile ? r.phone_lookup : r.email),
      ),
      409,
      '联系方式存在冲突，请分别核验',
    );
  }
  const user = (
    mobile
      ? await db.query(
          `insert into users(id,phone_lookup,phone_enc,phone_mask) values($1,$2,$3,$4)
 on conflict(phone_lookup) do update set phone_lookup=excluded.phone_lookup returning id`,
          [id(), c?.lookup, c?.enc, c?.mask],
        )
      : await db.query(
          'insert into users(id,email) values($1,$2) on conflict(email) do update set email=excluded.email returning id',
          [id(), p.email],
        )
  ).rows[0].id;
  const raw = token(),
    inv = id();
  const other = mobile ? p.email : p.phone;
  await db.query(
    `insert into invitations(id,digest,user_id,tenant_id,expires_at,channel,first_admin,optional_contact_enc)
 values($1,$2,$3,$4,now()+interval '48 hours',$5,$6,$7)`,
    [inv, digest(raw), user, t, channel, first, other ? encryptSecret(ctx.master, other) : null],
  );
  await notify(db, ctx, inv, t, 1, raw, mobile, p.email);
  return { userId: String(user), invitationId: inv };
}

export async function expireInvites(db: Db, tenant?: string) {
  const rows = await db.query(
    `update invitations set state='expired' where tenant_id is not null and ($1::text is null or tenant_id=$1) and expires_at<=now() and state='pending' returning tenant_id,user_id`,
    [tenant],
  );
  for (const r of rows.rows) {
    await releaseSeat(db, r.tenant_id, r.user_id);
  }
}
async function releaseSeat(db: Db, t: string, user: string) {
  await db.query(
    'update memberships set seat_assigned=false where tenant_id=$1 and user_id=$2 and not activated',
    [t, user],
  );
  await bump(db, t);
}

export const invitationSummary = `select i.id,i.channel,i.state,i.user_id,i.expires_at,d.state as delivery from invitations i left join sms_deliveries d on d.invitation_id=i.id and d.generation=i.generation where i.tenant_id=$1`;
export async function manageInvitation(
  db: Db,
  ctx: Context,
  t: string,
  inv: string,
  action: string,
  first = false,
) {
  const isQuery = action === 'query';
  const row = (
    await db.query(
      `select i.*,u.phone_enc,u.email,m.activated,m.status member_status,m.seat_assigned,d.id delivery_id,d.state delivery,d.biz_id,coalesce(d.accepted_at,d.created_at) sent,d.created_at created_sent from invitations i
 join tenants t on t.id=i.tenant_id join memberships m on m.tenant_id=t.id and m.user_id=i.user_id join users u on u.id=i.user_id
 left join sms_deliveries d on d.invitation_id=i.id and d.generation=i.generation
 where i.id=$1 and i.tenant_id=$2 and i.first_admin=$3 and t.status in ('trial','active') and (t.license_expires_at is null or t.license_expires_at>now())${isQuery ? '' : ' for update of i'}`,
      [inv, t, first],
    )
  ).rows[0];
  check(row, 404, '未找到邀请');
  if (isQuery) {
    check(row.channel === 'sms' && ctx.sms && row.biz_id, 409, '暂时没有可查询的回执');
    if (row.delivery === 'accepted' || row.delivery === 'unknown') {
      await limitQuery(db, ctx, row.delivery_id);
      return new SmsQueryTask(
        row.delivery_id,
        decryptSecret(ctx.master, row.phone_enc),
        row.biz_id,
        row.sent,
      );
    }
    return { ok: true };
  }
  check(
    !row.activated && row.state === 'pending' && row.expires_at > new Date(),
    409,
    '邀请已失效',
  );
  if (action === 'revoke') {
    await db.query("update invitations set state='revoked' where id=$1", [inv]);
    await releaseSeat(db, t, row.user_id);
  } else {
    if (row.channel === 'sms') check(ctx.sms?.invites, 409, '短信邀请未开启，暂不能重发');
    check(row.member_status === 'active' && row.seat_assigned, 409, '请先为该成员分配有效席位');
    check(
      !row.created_sent ||
        row.delivery === 'failed' ||
        Date.now() - row.created_sent.getTime() >= (row.delivery === 'unknown' ? 300000 : 60000),
      429,
      '投递尚在确认，请稍后重试',
    );
    const raw = token();
    await db.query(
      "update invitations set digest=$2,generation=generation+1,expires_at=now()+interval '48 hours' where id=$1",
      [inv, digest(raw)],
    );
    await notify(
      db,
      ctx,
      inv,
      t,
      row.generation + 1,
      raw,
      row.channel === 'sms' ? decryptSecret(ctx.master, row.phone_enc) : undefined,
      row.email,
    );
  }
  return { ok: true };
}

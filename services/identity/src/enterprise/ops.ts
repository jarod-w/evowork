import {
  destination,
  expireInvites,
  once,
  issue,
  manageInvitation,
  invitationSummary,
} from './invitations.js';
import { changes } from './governance.js';
import { z } from 'zod';
import { creditsForPayment, type OpsClaims } from '@evowork/account';
import { positionDefaults } from '@evowork/industrial-app';
import { encryptSecret } from '../secret-box.js';
import { validateUpstreamUrlStatic } from '../ssrf.js';
import {
  amount,
  bump,
  check,
  checkSeats,
  id,
  lockCompany,
  name,
  position,
  type Db,
  type Context,
} from './db.js';

const license = z.object({
  seats: z.int().min(1).max(100000),
  psi: z.boolean(),
  expiresAt: z.iso.date().nullable().default(null),
});
const company = license.extend({
  name,
  ...destination,
  memberName: z.string().trim().min(1).max(60).optional(),
  industry: z.enum(['industry.eyewear-mfg', 'industry.general-psi']),
  initialCredits: amount.default(0),
});
const payment = z.object({
  type: z.enum(['grant', 'topup', 'adjust']),
  amount: amount.positive(),
  refNo: z
    .string()
    .trim()
    .regex(/^[\w.-]{1,80}$/),
});
async function deposit(db: Db, t: string, op: string, p: z.infer<typeof payment>) {
  const fen = p.type === 'topup' ? p.amount : 0;
  const delta =
    p.type === 'topup'
      ? creditsForPayment(BigInt(fen))
      : BigInt(p.type === 'grant' ? p.amount : -p.amount);
  const result = await db.query(
    `INSERT INTO tenant_credit_ledger(id,tenant_id,entry_type,credit_delta,paid_amount_fen,ref_no,operator_id)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(ref_no) DO NOTHING`,
    [id(), t, p.type, delta, fen, p.refNo, op],
  );
  if (!result.rowCount) {
    check(
      (
        await db.query(
          'SELECT id FROM tenant_credit_ledger WHERE ref_no=$1 AND tenant_id=$2 AND credit_delta=$3 AND entry_type=$4',
          [p.refNo, t, delta, p.type],
        )
      ).rowCount,
      409,
      '单号已存在',
    );
    return;
  }
  check(
    (
      await db.query(
        'UPDATE tenant_credit_balances SET available=available+$2,version=version+1 WHERE tenant_id=$1 AND available+$2>=0',
        [t, delta],
      )
    ).rowCount,
    409,
    '可用余额不足',
  );
}

async function configure(db: Db, t: string, op: string, p: z.infer<typeof license>) {
  await db.query(
    "UPDATE tenants SET seats_limit=$2,license_expires_at=$3::date+interval '1 day' WHERE id=$1",
    [t, p.seats, p.expiresAt],
  );
  await checkSeats(db, t);
  await db.query(
    `INSERT INTO tenant_app_licenses(tenant_id,pack_or_app_id,status,granted_by_ops) VALUES($1,'pack.psi-core',$2,$3)
 ON CONFLICT(tenant_id,pack_or_app_id) DO UPDATE SET status=excluded.status,granted_by_ops=excluded.granted_by_ops,granted_at=now()`,
    [t, p.psi ? 'active' : 'revoked', op],
  );
  await bump(db, t);
}
async function openCompany(db: Db, ctx: Context, op: string, p: z.infer<typeof company>) {
  const t = id();
  await db.query('INSERT INTO tenants(id,name,industry_code,seats_limit) VALUES($1,$2,$3,$4)', [
    t,
    p.name,
    p.industry,
    p.seats,
  ]);
  await db.query('INSERT INTO tenant_credit_balances(tenant_id) VALUES($1)', [t]);
  await db.query('INSERT INTO tenant_budget_policies(tenant_id) VALUES($1)', [t]);
  await configure(db, t, op, p);
  for (const job of position.options) {
    for (const [app, level] of positionDefaults(job).positionTemplate) {
      await db.query('INSERT INTO position_app_templates VALUES($1,$2,$3,$4)', [
        t,
        job,
        app,
        level,
      ]);
    }
  }
  if (p.initialCredits)
    await deposit(db, t, op, { type: 'grant', amount: p.initialCredits, refNo: 'opening:' + t });
  const invitation = await issue(db, ctx, t, p, true);
  check(invitation);
  await db.query(
    "INSERT INTO memberships(tenant_id,user_id,role,position_code,seat_assigned,can_view_cost,data_scope,member_name) VALUES($1,$2,'admin','boss',true,true,'all',$3)",
    [t, invitation.userId, p.memberName],
  );
  return { id: t, invitationId: invitation.invitationId };
}

const firstAdminReissue = z.object({
  ...destination,
  memberName: z.string().trim().min(1).max(60).optional(),
});
async function reissueFirstAdmin(
  db: Db,
  ctx: Context,
  t: string,
  p: z.infer<typeof firstAdminReissue>,
) {
  const co = await lockCompany(db, t);
  check(
    ['trial', 'active'].includes(co.status) &&
      (!co.license_expires_at || co.license_expires_at > new Date()),
    409,
    '公司当前状态不支持发送首发管理员邀请',
  );
  await expireInvites(db, t);
  check(
    !(
      await db.query(
        "SELECT 1 FROM memberships WHERE tenant_id=$1 AND activated AND status='active' AND role IN ('admin','boss')",
        [t],
      )
    ).rowCount,
    409,
    '企业已有已激活管理员，请由企业管理员邀请新成员',
  );
  check(
    !(
      await db.query(
        "SELECT 1 FROM invitations WHERE tenant_id=$1 AND first_admin AND state='pending' AND expires_at>now()",
        [t],
      )
    ).rowCount,
    409,
    '已有待激活的首发管理员邀请，请直接重发或先撤销',
  );
  const invitation = await issue(db, ctx, t, p, true);
  check(invitation);
  const upserted = await db.query(
    `INSERT INTO memberships(tenant_id,user_id,role,position_code,seat_assigned,can_view_cost,data_scope,member_name)
 VALUES($1,$2,'admin','boss',true,true,'all',$3)
 ON CONFLICT(tenant_id,user_id) DO UPDATE SET role='admin',position_code='boss',seat_assigned=true,can_view_cost=true,data_scope='all',status='active',
 member_name=coalesce(excluded.member_name,memberships.member_name) WHERE NOT memberships.activated RETURNING user_id`,
    [t, invitation.userId, p.memberName],
  );
  check(upserted.rowCount, 409, '该用户已激活加入企业');
  await checkSeats(db, t);
  await bump(db, t);
  return { id: t, invitationId: invitation.invitationId };
}
const unit = z.enum(['token_in', 'token_cached', 'token_out', 'image', 'video_second', 'tts_char']);
const price = z.string().regex(/^\d{1,10}(\.\d{1,8})?$/);
const model = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/),
  displayName: name,
  provider: name,
  kind: z.enum(['text', 'image', 'video', 'tts']),
  upstreamModel: name,
  baseUrl: z.url(),
  apiKey: z.string().max(4096).optional(),
  rounding: z.enum(['floor', 'half_up', 'ceil']),
  prices: z.partialRecord(unit, price),
  enabled: z.boolean(),
});
export const priceSql = `(SELECT jsonb_object_agg(unit,rate) FROM (SELECT DISTINCT ON (unit) unit,credits_per_unit::text rate
 FROM model_credit_prices WHERE model_id=m.id AND effective_from<=now() ORDER BY unit,effective_from DESC) prices)`;
export async function saveModel(db: Db, ctx: Pick<Context, 'master'>, body: unknown) {
  const p = model.parse(body);
  const supported = {
    text: ['deepseek', 'moonshot', 'zhipu', 'openai', 'private'],
    image: ['ark-seedream', 'openai-images'],
    video: ['ark-seedance'],
    tts: [] as string[],
  };
  check(supported[p.kind].includes(p.provider), 400, '请选用与模型类型匹配的服务商协议');
  const units = {
    text: ['token_in', 'token_cached', 'token_out'],
    image: ['image'],
    video:
      p.prices.token_out === undefined ? (['video_second'] as const) : (['token_out'] as const),
    tts: ['tts_char'],
  } as const;
  check(
    units[p.kind].every((k) => p.prices[k] !== undefined),
    400,
    '请填写所有计价单位',
  );
  check(validateUpstreamUrlStatic(p.baseUrl, false).ok, 400, '请使用合法的 HTTPS 上游地址');
  const old = (
    await db.query('SELECT api_key_enc,base_url,kind FROM platform_models WHERE id=$1 FOR UPDATE', [
      p.id,
    ])
  ).rows[0];
  check(!old || old.kind === p.kind, 409, '模型类型不能变更');
  check(p.apiKey || old?.base_url === p.baseUrl, 400, '请填写 API Key');
  await db.query(
    `INSERT INTO platform_models(id,display_name,kind,provider,upstream_model,base_url,api_key_enc,rounding,enabled)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,provider=excluded.provider,upstream_model=excluded.upstream_model,base_url=excluded.base_url,api_key_enc=excluded.api_key_enc,rounding=excluded.rounding,enabled=excluded.enabled`,
    [
      p.id,
      p.displayName,
      p.kind,
      p.provider,
      p.upstreamModel,
      p.baseUrl,
      p.apiKey ? encryptSecret(ctx.master, p.apiKey) : old.api_key_enc,
      p.rounding,
      p.enabled,
    ],
  );
  for (const k of units[p.kind])
    await db.query('INSERT INTO model_credit_prices VALUES($1,$2,$3,now())', [
      p.id,
      k,
      p.prices[k],
    ]);
}
export async function operations(
  db: Db,
  ctx: Context,
  op: OpsClaims,
  method: string,
  path: string,
  body: unknown,
) {
  check(
    (
      await db.query(
        "SELECT id FROM platform_ops_users WHERE id=$1 AND ops_role=$2 AND status='active'",
        [op.sub, op.role],
      )
    ).rowCount,
  );
  const root = op.role === 'super_ops';
  if (path === '/ops/v1/overview' && method === 'GET') {
    const rows = (
      await db.query(`select t.id,t.name,t.status,t.arrears,t.seats_limit,t.license_expires_at<=now() expired, b.available,
    (select count(*) from memberships m where m.tenant_id=t.id and seat_assigned) seats,
    coalesce(sum(x.credits_used),0) used,count(x.id)>0 active,c.name channel
    from tenants t join tenant_credit_balances b on b.tenant_id=t.id left join channel_partners c on c.id=t.channel_partner_id
    left join credit_charge_records x on x.tenant_id=t.id and x.period_month=to_char(now() at time zone 'UTC','YYYY-MM')
    where t.kind='company' group by t.id,b.available,c.name order by coalesce(sum(x.credits_used),0) desc,t.name`)
    ).rows;
    return { ranking: rows };
  }
  if (path === '/ops/v1/audit' || path === '/ops/v1/governance') {
    check(root);
    if (method === 'GET')
      return {
        events: await changes(db),
        channels: (await db.query('select * from channel_partners order by name')).rows,
        clients: (
          await db.query(
            "select id,name,channel_partner_id from tenants where kind='company' order by name",
          )
        ).rows,
        baseline: (await db.query('select managed_hooks,block_sharing from platform_config'))
          .rows[0],
      };
    check(method === 'PUT' && path.endsWith('governance'));
    const p = z
      .discriminatedUnion('action', [
        z.strictObject({
          action: z.literal('channel'),
          id: z.uuid().optional(),
          name: z.string().trim().min(1).max(100),
          region: z.string().trim().min(1).max(100),
          contact: z.string().trim().min(1).max(100),
          enabled: z.boolean(),
        }),
        z.strictObject({
          action: z.literal('assign'),
          company: z.uuid(),
          channel: z.uuid().nullable(),
        }),
        z.strictObject({ action: z.literal('baseline'), block: z.boolean(), managed: z.boolean() }),
      ])
      .parse(body);
    if (p.action === 'baseline')
      await db.query('update platform_config set managed_hooks=$1,block_sharing=$2', [
        p.managed,
        p.block,
      ]);
    else if (p.action === 'channel')
      await db.query(
        'insert into channel_partners values($1,$2,$3,$4,$5) on conflict(id) do update set name=$2,region=$3,contact=$4,enabled=$5',
        [p.id ?? id(), p.name, p.region, p.contact, p.enabled],
      );
    else {
      await lockCompany(db, p.company);
      if (p.channel)
        check(
          (
            await db.query('select 1 from channel_partners where id=$1 and enabled for update', [
              p.channel,
            ])
          ).rowCount,
          409,
          '渠道不可用',
        );
      await db.query('update tenants set channel_partner_id=$2 where id=$1', [
        p.company,
        p.channel,
      ]);
    }
    return { ok: true };
  }
  if (path === '/ops/v1/models') {
    check(root);
    if (method === 'GET')
      return {
        defaultModel: (await db.query('select default_model from platform_config')).rows[0]
          .default_model,
        models: (
          await db.query(
            `SELECT id,display_name,kind,provider,upstream_model,base_url,enabled,rounding,${priceSql} prices FROM platform_models m ORDER BY id`,
          )
        ).rows,
        personalFree: (await db.query('SELECT personal_free FROM platform_config')).rows[0]
          .personal_free,
      };
    check(method === 'PUT');
    if (typeof body === 'object' && body && 'defaultModel' in body) {
      const selected = z.string().min(1).nullable().parse(body.defaultModel);
      if (selected)
        check(
          (
            await db.query(
              "select 1 from platform_models where id=$1 and enabled and kind='text'",
              [selected],
            )
          ).rowCount,
          409,
          '请选择已启用的文本模型',
        );
      await db.query('update platform_config set default_model=$1', [selected]);
    } else if (typeof body === 'object' && body && 'personalFree' in body)
      await db.query('UPDATE platform_config SET personal_free=$1', [
        amount.parse(body.personalFree),
      ]);
    else await saveModel(db, ctx, body);
    return { ok: true };
  }
  const pending =
    /^\/ops\/v1\/companies\/([\w-]+)\/invitations\/([\w-]+)\/(resend|revoke|query)$/.exec(path);
  if (pending && method === 'POST') {
    check(root || op.role === 'sales_ops');
    if (pending[3] !== 'query') await lockCompany(db, pending[1]!);
    return manageInvitation(db, ctx, pending[1]!, pending[2]!, pending[3]!, true);
  }
  const reissue = /^\/ops\/v1\/companies\/([\w-]+)\/invitations$/.exec(path);
  if (reissue && method === 'POST') {
    check(root || op.role === 'sales_ops');
    const p = firstAdminReissue.parse(body);
    check(!p.phone || p.memberName, 400, '请填写管理员姓名');
    return once(db, ctx, 'reopen:' + reissue[1]! + ':' + op.sub, p, () =>
      reissueFirstAdmin(db, ctx, reissue[1]!, p),
    );
  }
  const match =
    /^\/ops\/v1\/companies(?:\/([\w-]+)(?:\/(status|entitlements|credits|arrears))?)?$/.exec(path);
  check(match, 404, '未找到接口');
  const [, t, action] = match;
  if (method === 'GET') {
    const rows = (
      await db.query(
        `SELECT t.id,t.name,t.status,t.arrears,t.seats_limit,t.industry_code,(t.license_expires_at::date-1)::text expires_at,b.available,b.reserved,
 (SELECT coalesce(sum(loss_credits),0)::text FROM credit_reservations r WHERE r.tenant_id=t.id AND r.loss_credits>0) loss_credits,
 EXISTS(SELECT 1 FROM tenant_app_licenses l WHERE l.tenant_id=t.id AND l.pack_or_app_id='pack.psi-core' AND l.status='active') psi,
 (SELECT count(*) FROM memberships WHERE tenant_id=t.id AND seat_assigned) seats_used
 FROM tenants t JOIN tenant_credit_balances b ON b.tenant_id=t.id WHERE kind='company' AND ($1::text IS NULL OR t.id=$1) ORDER BY t.name`,
        [t],
      )
    ).rows;
    if (!t) return { companies: rows, smsInvites: !!ctx.sms?.invites };
    check(rows.length, 404, '未找到公司');
    return {
      company: rows[0],
      smsInvites: !!ctx.sms?.invites,
      hasActivatedAdmin: Boolean(
        (
          await db.query(
            "SELECT 1 FROM memberships WHERE tenant_id=$1 AND activated AND status='active' AND role IN ('admin','boss') LIMIT 1",
            [t],
          )
        ).rowCount,
      ),
      invitation: (
        await db.query(
          invitationSummary + ' and i.first_admin order by i.created_at desc limit 1',
          [t],
        )
      ).rows[0],
      ledger: (
        await db.query(
          'SELECT entry_type,credit_delta,paid_amount_fen,ref_no,created_at FROM tenant_credit_ledger WHERE tenant_id=$1 ORDER BY created_at DESC',
          [t],
        )
      ).rows,
    };
  }
  check(
    root ||
      (action === 'credits' || action === 'arrears'
        ? op.role === 'finance_ops'
        : op.role === 'sales_ops'),
  );
  if (!t && method === 'POST') {
    const p = company.parse(body);
    check(root || !p.initialCredits);
    check(!p.phone || p.memberName, 400, '请填写管理员姓名');
    return once(db, ctx, 'open:' + op.sub, p, () => openCompany(db, ctx, op.sub, p));
  }
  check(t);
  await lockCompany(db, t);
  if (action === 'arrears' && method === 'PATCH') {
    const { arrears } = z.strictObject({ arrears: z.boolean() }).parse(body);
    check(
      (await db.query("update tenants set arrears=$2 where kind='company' and id=$1", [t, arrears]))
        .rowCount,
      404,
      '未找到公司',
    );
  } else if (action === 'status' && method === 'PATCH') {
    const { status } = z
      .object({ status: z.enum(['active', 'suspended', 'readonly']) })
      .parse(body);
    await db.query('UPDATE tenants SET status=$2 WHERE id=$1', [t, status]);
    await bump(db, t);
  } else if (action === 'entitlements' && method === 'PUT')
    await configure(db, t, op.sub, license.parse(body));
  else if (action === 'credits' && method === 'POST')
    await deposit(db, t, op.sub, payment.parse(body));
  else check(false, 404, '未找到操作');
  return { ok: true };
}

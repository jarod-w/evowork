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
  email,
  id,
  invite,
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
  email,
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
  const invitation = await invite(db, ctx, p.email, t);
  check(invitation);
  await db.query(
    "INSERT INTO memberships(tenant_id,user_id,role,position_code,seat_assigned,can_view_cost,data_scope) VALUES($1,$2,'admin','boss',true,true,'all')",
    [t, invitation.userId],
  );
  await invitation.send();
  return { id: t };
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
async function saveModel(db: Db, ctx: Context, body: unknown) {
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
    video: ['video_second'],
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
  if (path === '/ops/v1/models') {
    check(root);
    if (method === 'GET')
      return {
        models: (
          await db.query(
            `SELECT id,display_name,kind,provider,upstream_model,base_url,enabled,rounding,${priceSql} prices FROM platform_models m ORDER BY id`,
          )
        ).rows,
        personalFree: (await db.query('SELECT personal_free FROM platform_config')).rows[0]
          .personal_free,
      };
    check(method === 'PUT');
    if (typeof body === 'object' && body && 'personalFree' in body)
      await db.query('UPDATE platform_config SET personal_free=$1', [
        amount.parse(body.personalFree),
      ]);
    else await saveModel(db, ctx, body);
    return { ok: true };
  }
  const match = /^\/ops\/v1\/companies(?:\/([\w-]+)(?:\/(status|entitlements|credits))?)?$/.exec(
    path,
  );
  check(match, 404, '未找到接口');
  const [, t, action] = match;
  if (method === 'GET') {
    const rows = (
      await db.query(
        `SELECT t.id,t.name,t.status,t.seats_limit,t.industry_code,(t.license_expires_at::date-1)::text expires_at,b.available,b.reserved,
 EXISTS(SELECT 1 FROM tenant_app_licenses l WHERE l.tenant_id=t.id AND l.pack_or_app_id='pack.psi-core' AND l.status='active') psi,
 (SELECT count(*) FROM memberships WHERE tenant_id=t.id AND seat_assigned) seats_used
 FROM tenants t JOIN tenant_credit_balances b ON b.tenant_id=t.id WHERE kind='company' AND ($1::text IS NULL OR t.id=$1) ORDER BY t.name`,
        [t],
      )
    ).rows;
    if (!t) return { companies: rows };
    check(rows.length, 404, '未找到公司');
    return {
      company: rows[0],
      ledger: (
        await db.query(
          'SELECT entry_type,credit_delta,paid_amount_fen,ref_no,created_at FROM tenant_credit_ledger WHERE tenant_id=$1 ORDER BY created_at DESC',
          [t],
        )
      ).rows,
    };
  }
  check(root || (action === 'credits' ? op.role === 'finance_ops' : op.role === 'sales_ops'));
  if (!t && method === 'POST') {
    const p = company.parse(body);
    check(root || !p.initialCredits);
    return openCompany(db, ctx, op.sub, p);
  }
  check(t);
  await lockCompany(db, t);
  if (action === 'status' && method === 'PATCH') {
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

import { z } from 'zod';
import {
  calculateCredits,
  type CreditUnit,
  type UnitPrices,
  type CreditRounding,
} from '@evowork/account';
import { amount, check, id, month, type Db } from './db.js';
import { currentMember } from './auth.js';
import { reservationPrices } from './list-prices.js';
import { priceSql } from './ops.js';

const usage = z
  .strictObject({
    token_in: amount.optional(),
    token_cached: amount.optional(),
    token_out: amount.optional(),
    image: amount.optional(),
    video_second: amount.optional(),
    tts_char: amount.optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
type Usage = z.infer<typeof usage>;
export function checkedUsage(input: unknown) {
  return usage.parse(input);
}
function cost(u: Usage, prices: UnitPrices, rounding: CreditRounding) {
  const quantities: Partial<Record<CreditUnit, bigint>> = {};
  for (const k of Object.keys(u) as CreditUnit[]) quantities[k] = BigInt(u[k]!);
  return calculateCredits(quantities, prices, rounding);
}

export async function balance(db: Db, t: string) {
  const b = (
    await db.query(
      `SELECT b.*,t.kind FROM tenant_credit_balances b JOIN tenants t ON t.id=b.tenant_id WHERE tenant_id=$1 FOR UPDATE OF b`,
      [t],
    )
  ).rows[0];
  check(b);
  if (b.kind === 'personal') {
    const ref = 'personal:' + t + ':' + month();
    const result = await db.query(
      `INSERT INTO tenant_credit_ledger(id,tenant_id,entry_type,credit_delta,ref_no,operator_id)
 SELECT $1,$2,'grant',greatest(0,personal_free-$3::bigint-$4::bigint),$5,'system' FROM platform_config
 ON CONFLICT DO NOTHING RETURNING credit_delta`,
      [id(), t, b.available, b.reserved, ref],
    );
    if (result.rowCount)
      b.available = (
        await db.query(
          'UPDATE tenant_credit_balances SET available=available+$2,version=version+1 WHERE tenant_id=$1 RETURNING available',
          [t, result.rows[0].credit_delta],
        )
      ).rows[0].available;
  }
  return b;
}
// 所有写账路径先锁公司余额，后锁预占、任务与月累计。使用整数运算，冻结跨月时的计费月份。
async function limits(db: Db, t: string, u: string, ref: string, period: string) {
  const row = (
    await db.query(
      `SELECT b.available,p.monthly_credit_budget,
 (SELECT coalesce(sum(credits_used+credits_reserved),0)::text FROM credit_user_monthly WHERE tenant_id=$1 AND period_month=$4) total,
 coalesce(um.cap_override,m.monthly_credit_cap) member_cap,um.credits_used+um.credits_reserved member_used,
 coalesce(ct.cap_override,p.single_task_credit_cap) task_cap,ct.credits_used+ct.credits_reserved task_used
 FROM tenant_credit_balances b JOIN memberships m ON b.tenant_id=m.tenant_id AND m.user_id=$2
 LEFT JOIN tenant_budget_policies p ON p.tenant_id=b.tenant_id
 JOIN credit_user_monthly um ON um.tenant_id=b.tenant_id AND um.user_id=$2 AND um.period_month=$4
 JOIN credit_task_totals ct ON ct.tenant_id=b.tenant_id AND ct.budget_ref=$3 WHERE b.tenant_id=$1`,
      [t, u, ref, period],
    )
  ).rows[0];
  check(row);
  return row;
}
type Limits = Awaited<ReturnType<typeof limits>>;
function insufficient(l: Limits, n: bigint) {
  if (n > BigInt(l.available)) return 'balance';
  if (l.monthly_credit_budget !== null && n + BigInt(l.total) > BigInt(l.monthly_credit_budget))
    return 'company_monthly';
  if (l.member_cap !== null && n + BigInt(l.member_used) > BigInt(l.member_cap))
    return 'member_monthly';
  if (l.task_cap !== null && n + BigInt(l.task_used) > BigInt(l.task_cap)) return 'task_cap';
  return null;
}
async function counters(
  db: Db,
  t: string,
  u: string,
  ref: string,
  period: string,
  reserved: bigint,
  used: bigint,
) {
  await db.query(
    'UPDATE tenant_credit_balances SET available=available-$2::bigint-$3::bigint,reserved=reserved+$2,version=version+1 WHERE tenant_id=$1',
    [t, reserved, used],
  );
  await db.query(
    'UPDATE credit_task_totals SET credits_reserved=credits_reserved+$3,credits_used=credits_used+$4 WHERE tenant_id=$1 AND budget_ref=$2',
    [t, ref, reserved, used],
  );
  await db.query(
    'UPDATE credit_user_monthly SET credits_reserved=credits_reserved+$4,credits_used=credits_used+$5 WHERE tenant_id=$1 AND user_id=$2 AND period_month=$3',
    [t, u, period, reserved, used],
  );
}
const key = z.object({ tenantId: z.uuid(), userId: z.uuid(), requestId: z.uuid() });
export const holdInput = key.extend({
  budgetRef: z.uuidv4(),
  modelId: z.string(),
  appId: z.enum(['psi.sales-quote', 'psi.inventory', 'psi.purchase', 'psi.finance']).optional(),
  usage,
});
export async function reserve(db: Db, body: unknown) {
  const {
    tenantId: t,
    userId: u,
    requestId: req,
    budgetRef: ref,
    modelId,
    appId,
    usage: estimate,
  } = holdInput.parse(body);
  const member = await currentMember(db, t, u, true);
  await balance(db, t);
  const existing = (
    await db.query(
      'SELECT *,estimate=$2::jsonb same FROM credit_reservations WHERE request_id=$1',
      [req, estimate],
    )
  ).rows[0];
  if (existing) {
    check(
      existing.tenant_id === t &&
        existing.user_id === u &&
        existing.model_id === modelId &&
        existing.app_id === (appId ?? null) &&
        existing.budget_ref === ref &&
        existing.same,
      409,
      '调用编号冲突',
    );
    return { status: existing.status, heldCredits: existing.held_credits, replayed: true };
  }
  const model = (
    await db.query(
      `SELECT m.id,m.upstream_model,m.provider,m.rounding,${priceSql} prices FROM platform_models m WHERE m.id=$1 AND enabled`,
      [modelId],
    )
  ).rows[0];
  check(model?.prices, 409, '模型不可用或尚未定价');
  model.prices = reservationPrices(model);
  const n = cost(estimate, model.prices, model.rounding);
  const period = month();
  await db.query(
    'INSERT INTO credit_task_totals(tenant_id,budget_ref) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [t, ref],
  );
  await db.query(
    'INSERT INTO credit_user_monthly(tenant_id,user_id,period_month) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [t, u, period],
  );
  const reason = insufficient(await limits(db, t, u, ref, period), n);
  if (reason) {
    await db.query(
      `INSERT INTO credit_pauses(tenant_id,user_id,budget_ref,period_month,reason,required_credits) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,user_id,budget_ref) DO UPDATE SET paused_at=now(),period_month=excluded.period_month,reason=excluded.reason,required_credits=excluded.required_credits`,
      [t, u, ref, period, reason, n],
    );
    return { code: 'BUDGET_PAUSED', reason };
  }
  await db.query('DELETE FROM credit_pauses WHERE tenant_id=$1 AND user_id=$2 AND budget_ref=$3', [
    t,
    u,
    ref,
  ]);
  await db.query(
    `INSERT INTO credit_reservations(request_id,tenant_id,user_id,budget_ref,model_id,held_credits,period_month,status,expires_at,department_id,prices,rounding,estimate,app_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,'held',now()+interval '24 hours',$8,$9,$10,$11,$12)`,
    [
      req,
      t,
      u,
      ref,
      modelId,
      n,
      period,
      member.department_id,
      model.prices,
      model.rounding,
      estimate,
      appId ?? null,
    ],
  );
  await counters(db, t, u, ref, period, n, 0n);
  return { status: 'held', heldCredits: String(n) };
}

export async function finish(
  db: Db,
  action: 'settle' | 'unknown' | 'release',
  body: unknown,
  unclaimedOnly = false,
) {
  const {
    tenantId: t,
    userId: u,
    requestId: req,
    usage: actual,
  } = key.extend({ usage: usage.optional() }).parse(body);
  const b = await balance(db, t);
  const r = (
    await db.query(
      'SELECT *,lookup_after>now() as claimed FROM credit_reservations WHERE tenant_id=$1 AND user_id=$2 AND request_id=$3 FOR UPDATE',
      [t, u, req],
    )
  ).rows[0];
  check(r, 404, '没有找到预占');
  if (r.status === 'settled' || r.status === 'released')
    return { status: r.status, credits: r.settled_credits };
  if (unclaimedOnly && r.claimed) return { status: r.status };
  if (action === 'unknown') {
    await db.query("UPDATE credit_reservations SET status='unknown' WHERE request_id=$1", [req]);
    return { status: 'unknown' };
  }
  const held = BigInt(r.held_credits);
  const max = held + BigInt(b.available);
  const status = action === 'release' ? 'released' : 'settled';
  const due = action === 'release' ? 0n : cost(usage.parse(actual), r.prices, r.rounding);
  const used = due > max ? max : due;
  await counters(db, t, u, r.budget_ref, r.period_month, -held, used);
  await db.query(
    'UPDATE credit_reservations SET status=$2,settled_credits=$3,loss_credits=$4 WHERE request_id=$1',
    [req, status, used, due - used],
  );
  if (action === 'settle') {
    await db.query(
      `INSERT INTO credit_charge_records(id,tenant_id,request_id,budget_ref,payer_user_id,department_id,model_id,tokens_in,tokens_out,credits_used,period_month,app_id,step_label)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,case when (select payer_user_id from credit_charge_records where tenant_id=$2 and budget_ref=$4 order by occurred_at desc limit 1)<>$5 then 'handover_resume' when exists(select from budget_topup_requests where tenant_id=$2 and budget_ref=$4 and requested_by=$5 and status='approved') then 'topup_resume' else coalesce((select step_label from credit_charge_records where tenant_id=$2 and budget_ref=$4 order by occurred_at desc limit 1),'initial') end)`,
      [
        id(),
        t,
        req,
        r.budget_ref,
        u,
        r.department_id,
        r.model_id,
        (actual?.token_in ?? 0) + (actual?.token_cached ?? 0),
        actual?.token_out ?? 0,
        used,
        r.period_month,
        r.app_id,
      ],
    );
    if (due > used) await db.query("SELECT pg_notify('credit_loss',$1)", [req]);
  }
  return { status, credits: String(used), loss: String(due - used) };
}

export async function requestCap(db: Db, t: string, u: string, body: unknown) {
  const { budgetRef, credits } = z
    .object({ budgetRef: z.uuidv4(), credits: amount.positive() })
    .parse(body);
  await balance(db, t);
  const period = month();
  const p = (
    await db.query(
      `SELECT * FROM credit_pauses WHERE tenant_id=$1 AND user_id=$2 AND budget_ref=$3 AND (period_month=$4 OR reason='task_cap')`,
      [t, u, budgetRef, period],
    )
  ).rows[0];
  check(
    p && ['member_monthly', 'task_cap'].includes(p.reason),
    409,
    '仅个人月上限和单任务上限可申请追加',
  );
  // 单任务累计跨月有效。未发起新调用的用户可能还没有本月额度行。
  if (p.period_month !== period)
    await db.query(
      'INSERT INTO credit_user_monthly(tenant_id,user_id,period_month) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [t, u, period],
    );
  const submitted = await db.query(
    `INSERT INTO budget_topup_requests(id,tenant_id,requested_by,budget_ref,period_month,required_credits,pause_reason,requested_credits) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
    [id(), t, u, budgetRef, period, p.required_credits, p.reason, credits],
  );
  check(submitted.rowCount, 409, '本月已有待审批的追加申请');
}
export async function decideCap(db: Db, t: string, u: string, req: string, approve: boolean) {
  await balance(db, t);
  const r = (
    await db.query(
      `UPDATE budget_topup_requests SET status=$3,decided_by=$4,decided_at=now() WHERE id=$1 AND tenant_id=$2 AND status='pending' RETURNING *`,
      [req, t, approve ? 'approved' : 'rejected', u],
    )
  ).rows[0];
  check(r, 409, '申请不存在或已处理');
  if (!approve) return;
  check(r.period_month === month(), 409, '申请已跨月，请重新发起');
  const l = await limits(db, t, r.requested_by, r.budget_ref, r.period_month);
  const task = r.pause_reason === 'task_cap';
  const field = task ? 'task_cap' : 'member_cap';
  check(l[field] !== null, 409, '上限已取消');
  l[field] = BigInt(l[field]) + BigInt(r.requested_credits);
  const reason = insufficient(l, BigInt(r.required_credits));
  if (reason)
    check(
      false,
      409,
      reason === 'balance'
        ? '余额不足，请联系运营充值'
        : reason === 'company_monthly'
          ? '请先调整公司月预算'
          : reason === 'task_cap'
            ? '单任务额度还差 ' +
              (BigInt(l.task_used) + BigInt(r.required_credits) - BigInt(l.task_cap)) +
              ' 积分，请管理员在额度控制核对单任务上限后再审批'
            : '个人月额度还差 ' +
              (BigInt(l.member_used) + BigInt(r.required_credits) - BigInt(l.member_cap)) +
              ' 积分，请核对成员月上限及追加数量后再审批',
    );
  if (task)
    await db.query(
      'UPDATE credit_task_totals SET cap_override=$3 WHERE tenant_id=$1 AND budget_ref=$2',
      [t, r.budget_ref, l[field]],
    );
  else
    await db.query(
      'UPDATE credit_user_monthly SET cap_override=$4 WHERE tenant_id=$1 AND user_id=$2 AND period_month=$3',
      [t, r.requested_by, r.period_month, l[field]],
    );
  await db.query('INSERT INTO approval_audit(request_id,operator_id,credits) VALUES($1,$2,$3)', [
    req,
    u,
    r.requested_credits,
  ]);
}

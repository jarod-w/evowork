import { z } from 'zod';
import {
  industryPack,
  inspectionLabels,
  finance,
  purchase,
  type CostSheet,
  trade,
  type InspectionKind,
  type Inspection,
  type InspectionRun,
  type Comparison,
  type Reply,
  type Management,
} from '@evowork/industrial-runtime';
import { D, check, valid, has, visible, type Document, type Context } from './domain.js';
import { canReview, contracts } from './review.js';
import { balances } from './reports.js';
const pct = z.number().min(0).max(100);
const proposed = z.strictObject({
  version: z.int(),
  countLimit: z.number().nonnegative().max(1e10).multipleOf(0.01).optional(),
  margin: pct,
  increase: pct,
  loss: pct,
  risk: pct,
});
const kind = z.enum(['ledger', 'purchase', 'audit', 'receivable']);
const inspection = z.strictObject({
  kind,
  mode: z.enum(['manual', 'day', 'week']),
  paused: z.boolean(),
  days: z.int().min(0).max(365),
  version: z.int().nonnegative(),
});
export const managementOps = [
  'management',
  'inspection_save',
  'inspection_run',
  'inspection_open',
  'backtest',
];
const decision = (v: boolean) => (v ? '需要审批' : '无需审批');
async function backtest(c: Context, input: unknown): Promise<Comparison> {
  const p = proposed.parse(input);
  check(p.version === c.rules.version, '规则已更新，请刷新', 409);
  const engines = industryPack(c.a.industryCode).engines;
  const docs = (
    await c.db.query<Document>(
      `select * from biz_documents where tenant_id=$1 and kind in ('quote','sale','purchase','stocktake') and status not in ('cancelled','draft') order by created_at desc,id`,
      [c.a.tenantId],
    )
  ).rows;
  const result: Comparison = { count: 0, changed: 0, skipped: 0, reasons: [], examples: [] };
  const skip = (reason: string) => {
    result.skipped++;
    if (!result.reasons.includes(reason)) result.reasons.push(reason);
  };
  for (const d of docs) {
    if (!visible(c, d)) continue;
    const s = d.snapshot;
    let before = '',
      after = '';
    if (d.kind === 'stocktake') {
      if (!c.cost) continue;
      if (s.countValue == null || s.book === undefined) {
        skip('盘点单缺少历史差异金额');
        continue;
      }
      const rule = (limit: number) =>
        decision(!new D(s.book!).eq(s.draft.qty) && new D(s.countValue!).gte(limit));
      before = rule(c.rules.countLimit ?? 0);
      after = rule(p.countLimit ?? c.rules.countLimit ?? 0);
    } else if (d.kind === 'purchase') {
      const rate = s.comparison?.priceIncreasePct;
      if (rate == null) {
        skip('采购缺少同口径原价或税率');
        continue;
      }
      const compare = (warn: string) =>
        s.purchaseBasis
          ? engines.compare({ ...s.purchaseBasis, warningPct: warn }).needsApproval
          : new D(rate).gt(warn);
      before = decision(compare(c.rules.warn));
      after = decision(compare(String(p.increase)));
    } else {
      if (!c.cost) continue;
      if (!s.result?.canSubmit) {
        skip('缺少成本');
        continue;
      }
      const b = s.basis;
      const run = (floor: string, loss: string, risk: string) => {
        if (!b) {
          if (s.formula && (!new D(s.rules.loss).eq(loss) || !new D(s.rules.risk).eq(risk)))
            return '';
          return `差额率 ${s.result?.canSubmit ? s.result.marginRatePct : ''}% · ${decision((s.result?.canSubmit && new D(s.result.marginRatePct).lt(floor)) || new D(s.draft.price).isZero())}`;
        }
        const calc = engines.quote(
          'bom' in b
            ? {
                ...b,
                marginFloorPct: floor,
                riskPct: risk,
                bom: {
                  ...b.bom,
                  materials: b.bom.materials.map((m) =>
                    'category' in m && m.category === '镜片' ? { ...m, ruleLossPct: loss } : m,
                  ),
                },
              }
            : { ...b, marginFloorPct: floor },
        );
        return calc.canSubmit
          ? `成本 ¥${calc.totalCost} · 差额率 ${calc.marginRatePct}% · ${decision(calc.needsApproval)}`
          : '';
      };
      before = run(c.rules.floor, c.rules.loss, c.rules.risk);
      after = run(String(p.margin), String(p.loss), String(p.risk));
      if (!before || !after) {
        skip('旧单缺少完整的历史材料快照');
        continue;
      }
    }
    result.count++;
    if (before !== after) {
      result.changed++;
      if (result.examples.length < 5)
        result.examples.push({ label: `${s.draft.itemId} · ${d.id}`, before, after });
    }
  }
  if (canReview(c) && c.rules.industry !== trade.id && !new D(p.loss).eq(c.rules.loss)) {
    const plans = await c.db.query<{
      id: string;
      item_id: string;
      inputs: CostSheet['inputs'];
      amounts: CostSheet['amounts'];
    }>(
      "select id,item_id,inputs,amounts from biz_cost_sheets where tenant_id=$1 and mode='plan' order by id desc",
      [c.a.tenantId],
    );
    for (const { id, item_id, inputs, amounts } of plans.rows) {
      const total = (loss: string | number) =>
        new D(inputs.material)
          .mul(inputs.qty)
          .mul(new D(100).add(loss))
          .toDecimalPlaces(0)
          .add(amounts.labor)
          .add(amounts.overhead)
          .add(amounts.outside)
          .div(100)
          .toFixed(2);
      const before = total(c.rules.loss),
        after = total(p.loss);
      result.count++;
      if (before !== after) {
        result.changed++;
        if (result.examples.length < 5)
          result.examples.push({
            label: item_id + ' · CB' + id,
            before: '测算成本 ¥' + before,
            after: '测算成本 ¥' + after,
          });
      }
    }
  }
  return result;
}
type Notice = { id: string; itemId: string; action: string };
async function inspect(
  c: Context,
  k: InspectionKind,
  days: number,
): Promise<{ count: number; items: Notice[] }> {
  if (k === 'ledger') {
    const data = (await contracts(c)).filter((r) => !r.archived);
    return {
      count: data.length,
      items: data
        .filter((r) => r.days <= days)
        .map((r) => ({
          id: 'contract:' + r.id,
          itemId: `${r.name} · ${r.owner} · ${r.due}`,
          action: r.days < 0 ? '合同已过期' : r.days === 0 ? '合同今天到期' : '合同即将到期',
        })),
    };
  }
  if (k === 'receivable') {
    const data = (await balances(c, c.period)).bills.filter(
      (b) => b.kind === 'customer' && new D(b.balance).gt(0),
    );
    return {
      count: data.length,
      items: data
        .filter((b) => b.overdue)
        .map((b) => ({
          id: 'ar:' + b.id,
          itemId: `${b.partner} · ${b.due}`,
          action: '应收逾期催办',
        })),
    };
  }
  if (k === 'audit') {
    const data = (
      await c.db.query(
        'select id,item_id,archived_by from biz_cost_sheets where tenant_id=$1 order by id desc',
        [c.a.tenantId],
      )
    ).rows;
    return {
      count: data.length,
      items: data
        .filter((r) => !r.archived_by)
        .map((r) => ({
          id: 'sheet:' + r.id,
          itemId: `${r.item_id} · CB${r.id}`,
          action: '成本待核',
        })),
    };
  }
  const data = (
    await c.db.query<Document>(
      "select * from biz_documents where tenant_id=$1 and kind='purchase' and status not in ('cancelled','rejected') order by created_at desc",
      [c.a.tenantId],
    )
  ).rows;
  const items: Notice[] = [];
  for (const d of data) {
    const rate = d.snapshot.comparison?.priceIncreasePct;
    const basis = d.snapshot.purchaseBasis;
    if (
      rate == null ||
      (basis
        ? industryPack(c.a.industryCode).engines.compare({ ...basis, warningPct: c.rules.warn })
            .needsApproval
        : new D(rate).gt(c.rules.warn))
    )
      items.push({
        id: d.id,
        itemId: d.snapshot.draft.itemId,
        action: rate == null ? '缺少可比原价' : '采购涨幅超线',
      });
  }
  return { count: data.length, items };
}
export async function reminders(c: Context) {
  if (!canReview(c)) return [];
  const days =
    (
      await c.db.query("select days from biz_inspections where tenant_id=$1 and kind='ledger'", [
        c.a.tenantId,
      ])
    ).rows[0]?.days ?? 30;
  const alerts: Notice[] = [];
  for (const k of ['ledger', 'receivable', 'audit'] as const)
    alerts.push(...(await inspect(c, k, days)).items);
  return alerts.map((r) => ({ ...r, app: finance as typeof finance }));
}
async function jobs(c: Context) {
  const saved = (
    await c.db.query<Inspection>(
      'select kind,mode,days,paused,version,owner from biz_inspections where tenant_id=$1',
      [c.a.tenantId],
    )
  ).rows;
  return kind.options
    .filter((k) => (k === 'purchase' ? has(c, purchase) && c.a.dataScope === 'all' : canReview(c)))
    .map(
      (k): Inspection =>
        saved.find((r) => r.kind === k) ?? {
          kind: k,
          mode: 'manual',
          days: 30,
          paused: false,
          version: 0,
          owner: c.a.userId,
        },
    );
}
export async function manage(c: Context, op: string, input: unknown): Promise<Reply> {
  if (op === 'backtest') return { backtest: await backtest(c, input) };
  const t = c.a.tenantId,
    user = c.a.userId,
    all = await jobs(c);
  if (op === 'inspection_save') {
    const p = inspection.parse(input),
      job = all.find((j) => j.kind === p.kind);
    check(job);
    check(job.version === p.version, '巡检设置已经更新', 409);
    await c.db.query(
      `insert into biz_inspections(kind,mode,days,paused,version,owner) values($1,$2,$3,$4,$5,$6) on conflict(tenant_id,kind) do update set mode=excluded.mode,days=excluded.days,paused=excluded.paused,version=excluded.version,owner=excluded.owner`,
      [p.kind, p.mode, p.days, p.paused, p.version + 1, user],
    );
    return {};
  }
  const requested = op === 'inspection_run' ? z.strictObject({ kind }).parse(input).kind : null;
  if (requested) {
    const job = all.find((j) => j.kind === requested);
    check(job);
    valid(!job.paused, '检查已暂停');
  } else z.strictObject({}).parse(input);
  const sources: Management['sources'] = {};
  for (const job of all) {
    const auto = op === 'inspection_open';
    if (
      op !== 'management' &&
      (auto ? job.paused || job.mode === 'manual' : job.kind !== requested)
    )
      continue;
    let start: string | null = null;
    if (auto) {
      const window = (
        await c.db.query(
          `select date_trunc($3,now() at time zone 'UTC')::date::text start,exists(select from biz_inspection_runs where tenant_id=$1 and kind=$2 and checked_at at time zone 'UTC'>=date_trunc($3,now() at time zone 'UTC')) done`,
          [t, job.kind, job.mode],
        )
      ).rows[0];
      if (window.done) continue;
      start = window.start;
    }
    const { count, items } = await inspect(c, job.kind, job.days);
    sources[job.kind] = count;
    if (op === 'management') continue;
    const summary = count ? `已检查 ${count} 条，${items.length} 条待处理` : '暂无可检查的数据';
    const result = {
      state: items.length ? '待复核' : count ? '已完成' : '等待数据',
      summary,
      items: items.map((r) => `${r.action} · ${r.itemId}`),
    };
    const row = (
      await c.db.query(
        `insert into biz_inspection_runs(kind,actor,automatic,window_start,result) values($1,$2,$3,$4,$5) returning id`,
        [job.kind, user, auto, start, result],
      )
    ).rows[0];
    await c.db.query(
      `insert into biz_work_records(id,source,status,app_id,owner_user_id,initiator_user_id,department_id,kind) values($1,$2,$3,$4,$5,$5,$6,$7)`,
      [
        row.id,
        auto ? 'auto' : 'manual',
        count ? 'completed' : 'waiting_data',
        job.kind === 'purchase' ? purchase : finance,
        user,
        c.a.departmentId,
        inspectionLabels[job.kind],
      ],
    );
  }
  if (op !== 'management') return {};
  const runs = (
    await c.db.query<InspectionRun>(
      `select id,kind,actor,automatic,checked_at,result from biz_inspection_runs where tenant_id=$1 and kind=any($2) order by checked_at desc`,
      [t, all.map((j) => j.kind)],
    )
  ).rows;
  return { management: { rules: c.rules, readonly: c.readonly, jobs: all, runs, sources } };
}

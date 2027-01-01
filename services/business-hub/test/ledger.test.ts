import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { inventory, purchase, sales, type Reply } from '@evowork/industrial-runtime';
import { migrate, transact, type Auth } from '../src/index.js';

const uri = process.env.EVOWORK_TEST_BUSINESS_PG;
const role = 'test_' + randomUUID().replaceAll('-', '');
const admin = new Pool({ connectionString: uri });
const pool = new Pool({
  connectionString: uri,
  options: '-c role=' + role + ' -c search_path=' + role,
  max: 22,
});
const boss: Auth = {
  tenantId: 'factory',
  userId: 'owner',
  companyStatus: 'active',
  memberStatus: 'active',
  industryCode: 'industry.eyewear-mfg',
  licenseExpiresAt: null,
  departmentId: null,
  departmentIds: [],
  roleCode: 'boss',
  dataScope: 'all',
  can_view_cost: true,
  allow_cost_to_model: false,
  grantedApps: [inventory, sales, purchase].map((appId) => ({ appId, level: 'operate' })),
};
const worker = { ...boss, userId: 'staff', roleCode: 'member' };
const send = (op: string, input: unknown, a: Auth = worker, key = randomUUID(), source = 'ui') =>
  transact(pool, a, { op, input, source, key });
const ref = (r: Reply) => ({ id: r.recordId!, rowVersion: r.rowVersion! });
async function stock() {
  return (await send('snapshot', { app: inventory })).data!;
}
async function sql(query: string, params: unknown[] = []) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query("set local app.tenant_id='factory'");
    const rows = (await db.query(query, params)).rows;
    await db.query('commit');
    return rows;
  } catch (e) {
    await db.query('rollback');
    throw e;
  } finally {
    db.release();
  }
}
const sale = {
  kind: 'quote',
  partner: '测试客户',
  itemId: 'A01',
  qty: '150',
  price: '19',
  taxPct: '0',
};
async function order(d: object) {
  const saved = await send('draft', { draft: d });
  const submitted = await send('submit', ref(saved));
  const decision = await sql('select status from biz_documents where id=$1', [saved.recordId]);
  const ready =
    decision[0].status === 'approved' ? submitted : await send('approve', ref(submitted), boss);
  return send('confirm', ref(ready));
}
describe.skipIf(!uri)('独立业务库', () => {
  beforeAll(async () => {
    await admin.query('create role ' + role + ' nologin nosuperuser nobypassrls');
    await admin.query('create schema ' + role + ' authorization ' + role);
    await migrate(pool);
    const item = (itemId: string, cost: string, opening: string, type = 'material') => ({
      itemId,
      cost,
      opening,
      type,
      name: itemId,
      category: itemId === 'L02' ? '镜片' : '*',
      unit: type === 'sku' ? '副' : '片',
    });
    await send(
      'master',
      {
        items: [
          item('A01', '0', '0', 'sku'),
          item('L02', '2', '240'),
          item('B', '6', '150'),
          item('trade', '1.133', '10', 'sku'),
          item('R', '2', '0', 'sku'),
        ],
        boms: [
          {
            itemId: 'A01',
            baseQty: '1',
            inhouse: '4',
            outside: '2',
            lines: [
              { itemId: 'B', qtyPerBase: '1' },
              { itemId: 'L02', qtyPerBase: '2' },
            ],
          },
        ],
      },
      boss,
    );
  });
  afterAll(async () => {
    await pool.end();
    await admin.query('drop schema if exists ' + role + ' cascade');
    await admin.query('drop role if exists ' + role);
    await admin.end();
  });
  it('RLS、撤权、仓库脱敏、智能通道边界与原型结果', async () => {
    const other = { ...worker, tenantId: 'other' };
    expect((await send('snapshot', { app: inventory }, other)).data?.items).toEqual([]);
    expect(await sql("select * from biz_items where tenant_id='other'")).toEqual([]);
    await expect(sql("update biz_items set tenant_id='other'")).rejects.toThrow();
    await expect(
      send('snapshot', { app: inventory, tenantId: 'factory' }, other),
    ).rejects.toThrow();
    for (const a of [
      { ...worker, memberStatus: 'disabled' },
      { ...worker, companyStatus: 'suspended' },
      { ...worker, grantedApps: [] },
    ])
      await expect(send('snapshot', { app: inventory }, a)).rejects.toMatchObject({ status: 403 });
    await expect(
      send('draft', { draft: sale }, { ...worker, companyStatus: 'readonly' }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      send('ship', {}, { ...worker, grantedApps: [{ appId: inventory, level: 'view' }] }),
    ).rejects.toMatchObject({ status: 403 });
    for (const op of [
      'submit',
      'ship',
      'approve',
      'export',
      'master',
      'confirm',
      'pay',
      'assemble',
    ])
      await expect(send(op, {}, boss, randomUUID(), 'agent')).rejects.toMatchObject({
        status: 403,
      });
    const hidden = await send('snapshot', { app: inventory }, { ...worker, can_view_cost: false });
    expect(JSON.stringify(hidden)).not.toMatch(
      /standardCost|inventoryCost|inhouse|outside|price":/,
    );
    const answer = await send('calc_quote', sale, worker, randomUUID(), 'agent');
    expect(answer.calculation).toMatchObject({
      totalCost: '2400.00',
      difference: '450.00',
      minimum: '19.52',
      target: '20.00',
      needsApproval: true,
    });
    expect(JSON.stringify(answer.model)).not.toMatch(/Cost|margin|minimum|19.52/);
    expect(answer.model).toMatchObject({
      requirements: expect.arrayContaining([
        expect.objectContaining({ itemId: 'L02', buyQty: '60' }),
      ]),
    });
  });
  it('A4 红线、审批按版本失效、脱敏出单和直接销售拦截', async () => {
    const saved = await send('draft_quotation', sale, worker, randomUUID(), 'agent');
    await expect(send('submit', ref(saved), boss)).rejects.toThrow(/起草人/);
    const pending = await send('submit', ref(saved));
    expect((await send('queue', {}, boss)).queue).toContainEqual(
      expect.objectContaining({ action: '待我审批', id: saved.recordId }),
    );
    for (const op of ['convert', 'export'])
      await expect(send(op, ref(pending))).rejects.toMatchObject({ status: 403 });
    await expect(
      send('approve', ref(pending), { ...boss, userId: worker.userId }),
    ).rejects.toThrow();
    const ready = await send('approve', ref(pending), boss);
    const out = await send('export', ref(ready));
    expect(out.customer?.total).toBe('2850.00');
    expect(JSON.stringify(out)).not.toMatch(/cost|loss|margin/i);
    const changed = await send('draft', { draft: { ...sale, price: '18' }, revision: ref(ready) });
    await expect(send('export', ref(changed))).rejects.toThrow();
    await expect(send('convert', ref(ready))).rejects.toMatchObject({ status: 409 });
    const direct = await send('draft', { draft: { ...sale, kind: 'sale' } });
    await expect(send('confirm', ref(await send('submit', ref(direct))))).rejects.toThrow();
  });
  it('A5 关联补料、欠料回滚、组装结转、分批发货及三类往来', async () => {
    const q = await send('draft', { draft: { ...sale, price: '20' } });
    const so = await send('convert', ref(await send('submit', ref(q))));
    const limited = { ...worker, userId: 'outsider', dataScope: 'self' };
    expect((await send('snapshot', { app: inventory }, limited)).data?.docs).toEqual([]);
    await expect(send('ship', { ...ref(so), qty: '1' }, limited)).rejects.toMatchObject({
      status: 403,
    });
    const build = { ...ref(so), qty: '150', processor: '加工厂' };
    await expect(send('assemble', build)).rejects.toThrow();
    expect((await stock()).items.find((g) => g.id === 'B')?.onHand).toBe('150');
    const po = await order({
      kind: 'purchase',
      partner: '供应商',
      itemId: 'L02',
      price: '2.26',
      taxPct: '13',
      qty: '60',
      orderId: so.recordId,
    });
    const partial = await send('receive', { ...ref(po), qty: '20' });
    await send('receive', { ...ref(partial), qty: '40' });
    expect((await stock()).items.find((g) => g.id === 'L02')?.reserved).toBe('300');
    const cmp = await send('preview', {
      ...sale,
      kind: 'purchase',
      itemId: 'L02',
      price: '2',
      partner: '供应商',
    });
    expect(cmp.comparison).toMatchObject({ priceIncreasePct: '0.000000', needsApproval: false });
    const assembled = await send('assemble', build);
    expect((await stock()).items.find((g) => g.id === 'A01')).toMatchObject({
      available: '0',
      reserved: '150',
      inventoryCost: '16.000000',
    });
    const other = await order({ ...sale, kind: 'sale', qty: '1', price: '22' });
    await expect(send('ship', { ...ref(other), qty: '1' })).rejects.toThrow();
    await send('cancel', ref(other));
    const part = await send('ship', { ...ref(assembled), qty: '100' });
    await send('ship', { ...ref(part), qty: '50' });
    expect(await sql('select sum(amount_fen)::text n from biz_ar')).toEqual([{ n: '300000' }]);
    expect(
      await sql('select kind,sum(amount_fen)::text n from biz_ap group by kind order by kind'),
    ).toEqual([
      { kind: 'purchase_in', n: '13560' },
      { kind: 'subcontract', n: '30000' },
    ]);
    expect((await stock()).items.find((g) => g.id === 'A01')).toMatchObject({
      onHand: '0',
      reserved: '0',
    });
  });
  it('A6 20 笔独立订单并发出库，幂等重放且无尾差', async () => {
    const orders = await Promise.all(
      Array.from({ length: 20 }, () => order({ ...sale, kind: 'sale', itemId: 'trade', qty: '1' })),
    );
    const calls = orders.map((r) => ({ p: { ...ref(r), qty: '1' }, key: randomUUID() }));
    const results = await Promise.allSettled(
      calls.map(({ p, key }) => send('ship', p, worker, key)),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    const first = calls[results.findIndex((r) => r.status === 'fulfilled')]!;
    await send('ship', first.p, worker, first.key);
    expect(
      await sql(
        "select sum(qty)::int n,sum(cost_fen)::int cost,count(*)::int k from biz_inventory_ledger where item_id='trade'",
      ),
    ).toEqual([{ n: 0, cost: 0, k: 11 }]);
    expect(
      await sql(
        'select * from biz_inventory i where i.reserved_qty<>(select coalesce(sum(held_qty),0) from biz_stock_reservations r where r.item_id=i.item_id and not released)',
      ),
    ).toEqual([]);
    await expect(sql("update biz_items set item_category='新类' where id='trade'")).rejects.toThrow(
      /category locked/,
    );
  }, 30000);
  it('按岗位交办缺料，不泄露销售单，优先补关联订单并在取消时释放', async () => {
    const first = await order({ ...sale, kind: 'sale', itemId: 'R', qty: '3' });
    const second = await order({ ...sale, kind: 'sale', itemId: 'R', qty: '5' });
    const buyer: Auth = {
      ...worker,
      userId: 'buyer',
      dataScope: 'self',
      grantedApps: [{ appId: purchase, level: 'operate' }],
    };
    const d = {
      ...sale,
      kind: 'purchase',
      partner: '供货商',
      itemId: 'R',
      qty: '6',
      orderId: second.recordId,
    };
    await expect(send('draft', { draft: d }, buyer)).rejects.toMatchObject({ status: 403 });
    await send('handoff', { ...ref(second), itemId: 'R' });
    const data = (await send('snapshot', { app: purchase }, buyer)).data!;
    expect(data.demand).toEqual([{ orderId: second.recordId, itemId: 'R', buyQty: '5' }]);
    expect(JSON.stringify(data)).not.toContain(sale.partner);
    const po = await send('draft', { draft: d }, buyer);
    const approved = await send('approve', ref(await send('submit', ref(po), buyer)), boss);
    const ordered = await send('confirm', ref(approved), buyer);
    await send('receive', { ...ref(ordered), qty: '6' });
    const held = await sql(
      "select order_id,held_qty::int n from biz_stock_reservations where item_id='R' order by held_qty",
    );
    expect(held).toEqual([
      { order_id: first.recordId, n: 1 },
      { order_id: second.recordId, n: 5 },
    ]);
    await send('cancel', ref(second));
    await send('cancel', ref(first));
    expect((await stock()).items.find((i) => i.id === 'R')?.available).toBe('6');
    const compare = await send('preview', { ...d, price: '20' });
    expect(compare.comparison?.needsApproval).toBe(true);
  });
  it('已关账后收货被拒绝', async () => {
    const before = (await stock()).items.find((g) => g.id === 'R')?.onHand;
    const po = await order({ ...sale, itemId: 'R', kind: 'purchase' });
    await sql('update biz_fiscal_periods set closed=true');
    await expect(send('receive', { ...ref(po), qty: '1' })).rejects.toMatchObject({ status: 409 });
    expect((await stock()).items.find((g) => g.id === 'R')?.onHand).toBe(before);
  });
});

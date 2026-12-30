import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { describe, it, beforeAll, afterAll, expect } from 'vitest';
import { inventory, purchase, sales, statement, type Reply } from '@evowork/industrial-runtime';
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
  grantedApps: [inventory, sales, purchase, 'psi.finance'].map((appId) => ({
    appId,
    level: 'operate',
  })),
};

const ref = (r: Reply) => ({ id: r.recordId!, rowVersion: r.rowVersion! });
function company(tenantId: string, industryCode = 'industry.general-psi') {
  const owner = { ...boss, tenantId, industryCode };
  const call = (
    op: string,
    input: unknown = {},
    a: Auth = owner,
    key = randomUUID(),
    source = 'ui',
  ) => transact(pool, a, { op, input, key, source });
  const read = async () => (await call('books')).books!;
  async function order(kind: string, qty: string, price: string, taxPct = '13') {
    const a = { ...owner, userId: 'employee', roleCode: 'member' };
    const proposal = await call(
      'draft',
      {
        draft: {
          kind,
          qty,
          price,
          taxPct,
          itemId: 'A',
          partner: kind === 'sale' ? '商场' : '厂家',
        },
      },
      a,
    );
    const r = await call('submit', ref(proposal), a);
    const waiting = (await call('queue')).queue?.some(
      (d) => d.id === r.recordId && d.action === '待我审批',
    );
    return ref(await call('confirm', ref(waiting ? await call('approve', ref(r)) : r), a));
  }
  return { call, read, order, owner };
}
const item = { itemId: 'A', name: '测试', unit: '件', category: '成品', type: 'sku' };
const reason = '原单数量有误';
describe.skipIf(!uri)('A7 A8 业财与第二行业', () => {
  beforeAll(async () => {
    await admin.query('create role ' + role + ' nologin nosuperuser nobypassrls');
    await admin.query('create schema ' + role + ' authorization ' + role);
    await migrate(pool);
    await migrate(pool);
  });
  afterAll(async () => {
    await pool.end();
    await admin.query('drop schema if exists ' + role + ' cascade');
    await admin.query('drop role if exists ' + role);
    await admin.end();
  });
  it.each(['fifo', 'fefo', 'moving_weighted_avg'])(
    '%s 并发出清与原路冲销',
    async (method) => {
      const { order, call, read, owner } = company('parallel-' + method);
      await call('master', { items: [{ ...item, opening: '5', cost: '1.133' }] });
      await call('receive', {
        ...(await order('purchase', '5', '2.111', '0')),
        qty: '5',
        expiry: '2030-01-01',
      });
      await call('policy', { category: '成品', method });
      const orders = await Promise.all(
        Array.from({ length: 20 }, () => order('sale', '1', '10', '0')),
      );
      const done = await Promise.allSettled(orders.map((d) => call('ship', { ...d, qty: '1' })));
      expect(done.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
      const b = await read();
      expect(b.reports[2]?.rows).toContainEqual(['存货结存成本', '0.00']);
      expect(b.reports[0]?.rows).toContainEqual(['销售成本', '16.23']);
      const issued = b.postings.filter((p) => p.kind === 'sale_out');
      await Promise.all(issued.map((p) => call('reverse', { original: p.stock, reason })));
      const after = await read();
      expect(after.reports[2]?.rows).toContainEqual(['存货结存成本', '16.23']);
      expect(after.reports[0]?.rows).toContainEqual(['销售成本', '0.00']);
      expect(after.bills.filter((b) => b.kind === 'customer').every((v) => v.balance === '0')).toBe(
        true,
      );
      const db = await pool.connect();
      try {
        await db.query("select set_config('app.tenant_id',$1,false)", [owner.tenantId]);
        await expect(
          db.query(
            "update biz_costing_policies set costing_method='fifo' where item_category='成品'",
          ),
        ).rejects.toThrow(/immutable/);
        await expect(
          db.query('insert into biz_costing_policies select * from biz_costing_policies'),
        ).rejects.toMatchObject({ code: '23505' });
        await expect(db.query('delete from biz_ar')).rejects.toThrow(/immutable/);
        await expect(db.query('update biz_inventory_ledger set qty=0')).rejects.toThrow(
          /immutable/,
        );
        expect(
          (await db.query('select sum(remaining_cost_fen)::int n from biz_inventory_cost_layers'))
            .rows[0].n,
        ).toBe(1623);
      } finally {
        db.release(true);
      }
    },
    30000,
  );
  it('首笔出库前改用 FIFO 保留原价层，税额不可抵扣、采购退货、已核销退货回转预收', async () => {
    const { call, order, read } = company('tax');
    await call('policy', { method: 'moving_weighted_avg', deductible: false });
    await call('master', { items: [item] });
    await call('receive', { ...(await order('purchase', '2', '11.30')), qty: '2' });
    await call('receive', { ...(await order('purchase', '2', '15.82')), qty: '2' });
    await call('policy', { method: 'fifo' });
    await call('ship', { ...(await order('sale', '1', '22.60')), qty: '1' });
    const b = await read();
    expect(b.reports[0]?.rows).toContainEqual(['销售成本', '11.30']);
    const customer = b.bills.find((r) => r.kind === 'customer')!;
    await call('account', { account: '现金', opening: '0' });
    await call('pay', {
      account: '现金',
      partner: customer.partner,
      kind: 'customer',
      amount: '2260',
      allocations: [{ id: customer.id, amount: '2260' }],
    });
    await call('return_goods', { original: customer.stock, qty: '1', reason });
    const supplier = b.bills.find((r) => r.amount === '3164')!;
    await call('return_goods', { original: supplier.stock, qty: '1', reason });
    const after = await read();
    expect(after.flows[0]?.available).toBe('2260');
    expect(after.reports[2]?.rows).toContainEqual(['存货结存成本', '38.42']);
    expect(statement(after, 'supplier', '厂家').at(-1)?.at(-1)).toBe('38.42');
  });
  it.each([
    ['moving_weighted_avg', '144.00', '120.00', '120.00', '80.00'],
    ['fifo', '128.00', '100.00', '140.00', '100.00'],
    ['fefo', '160.00', '132.00', '108.00', '68.00'],
  ] as const)('%s 手算、退货、往来、关账与权限', async (method, first, cogs, stock, gross) => {
    const { call, read, order, owner } = company(method);
    await call('policy', { method, deductible: true });
    await call('master', { items: [{ ...item, attrs: { 品牌: '测试', 条码: '001' } }] });
    await expect(
      call('master', { items: [{ ...item, itemId: 'B', attrs: { 框型: '圆' } }] }),
    ).rejects.toThrow();
    await call('receive', { ...(await order('purchase', '10', '11.30')), qty: '10' });
    await call('receive', {
      ...(await order('purchase', '10', '15.82')),
      qty: '10',
      expiry: '2030-01-01',
    });
    await call('ship', { ...(await order('sale', '12', '22.60')), qty: '12', due: '2020-01-01' });
    const b = await read(),
      original = b.postings.find((r) => r.kind === 'sale_out')!;
    expect(b.reports[0]?.rows[1]).toEqual(['销售成本', first]);
    expect(b.bills[0]).toMatchObject({ amount: '27120', overdue: true });
    const ret = {
      original: original.stock,
      reason,
      qty: '2',
      layer: original.layers.find((l) => l.expiry)?.id,
    };
    await call('return_goods', ret);
    const next = await read();
    expect(next.bills[0]?.balance).toBe('22600');
    expect(next.reports[0]?.rows.slice(0, 3)).toEqual([
      ['不含税销售收入', '200.00'],
      ['销售成本', cogs],
      ['经营毛利', gross],
    ]);
    expect(next.reports[2]?.rows).toContainEqual(['存货结存成本', stock]);
    await expect(call('return_goods', { ...ret, qty: '11' })).rejects.toThrow();
    await expect(call('policy', { category: '成品', method: 'fefo' })).rejects.toMatchObject({
      status: 409,
    });
    await expect(call('policy', { method, deductible: false })).rejects.toThrow();
    await call('ship', { ...(await order('sale', '1', '22.60')), qty: '1' });
    const ar = (await read()).bills.filter((r) => r.kind === 'customer');
    await call('account', { account: '银行', opening: '0' });
    const receipt = {
      account: '银行',
      kind: 'customer',
      partner: '商场',
      amount: '25000',
      allocations: ar.map((r) => ({ id: r.id, amount: r.balance })),
    };
    await expect(call('pay', { ...receipt, amount: '1' })).rejects.toThrow();
    const key = randomUUID();
    await Promise.all([call('pay', receipt, owner, key), call('pay', receipt, owner, key)]);
    const cash = await read();
    expect(cash.flows).toHaveLength(1);
    expect(cash.flows[0]?.available).toBe('140');
    expect(statement(cash, 'customer', '商场').at(-1)?.at(-1)).toBe('-1.40');
    expect(cash.reports[2]?.rows).toContainEqual(['预收款', '1.40']);
    const ap = cash.bills.find((r) => r.kind === 'supplier')!;
    const pay = {
      ...receipt,
      kind: 'supplier',
      partner: '厂家',
      amount: '2000',
      allocations: [{ id: ap.id, amount: '1000' }],
    };
    const flow = await call('pay', pay);
    await call('allocate', { flow: flow.recordId, allocations: pay.allocations });
    expect(
      statement(await read(), 'supplier', '厂家')
        .at(-1)
        ?.at(-1),
    ).toBe('251.20');
    await call('reverse_cash', { original: flow.recordId, reason });
    expect((await read()).bills.find((r) => r.id === ap.id)?.paid).toBe('0');
    for (const op of [
      'reverse_cash',
      'pay',
      'allocate',
      'close',
      'fee_adjust',
      'return_goods',
      'reverse',
      'policy',
    ])
      await expect(call(op, {}, owner, randomUUID(), 'agent')).rejects.toMatchObject({
        status: 403,
      });
    expect(
      JSON.stringify((await call('query_finance', {}, owner, randomUUID(), 'agent')).model),
    ).not.toContain('商场');
    for (const a of [
      { ...owner, dataScope: 'self' },
      { ...owner, can_view_cost: false },
    ])
      await expect(call('books', {}, a)).rejects.toMatchObject({ status: 403 });
    await call('close', { period: b.period });
    for (const [op, input] of [
      ['pay', pay],
      ['return_goods', { ...ret, layer: undefined, qty: '1' }],
    ] as const)
      await expect(call(op, input)).rejects.toMatchObject({ status: 409 });
    expect((await read()).closed).toBe(true);
  });
  it('眼镜组装与在库和已售加工费调整、费用和三类对账', async () => {
    const { order, call, read } = company('factory', boss.industryCode);
    await call('master', {
      items: [
        { ...item, attrs: { 框型: '圆' } },
        { ...item, itemId: 'B', type: 'material', cost: '1', opening: '10' },
      ],
      boms: [
        {
          itemId: 'A',
          baseQty: '1',
          inhouse: '2',
          outside: '1',
          lines: [{ itemId: 'B', qtyPerBase: '1' }],
        },
      ],
    });
    const sale = await order('sale', '10', '10', '0');
    const built = await call('assemble', { ...sale, qty: '10', processor: '外协' });
    const original = (await read()).postings.find((r) => r.kind === 'assembly')!.stock;
    await expect(call('reverse', { original, reason })).rejects.toThrow();
    await call('cancel', ref(built));
    await call('reverse', { original, reason });
    expect((await read()).reports[2]?.rows).toContainEqual(['存货结存成本', '10.00']);
    const built2 = await call('assemble', {
      ...(await order('sale', '10', '10', '0')),
      qty: '10',
      processor: '外协',
    });
    await call('ship', { ...ref(built2), qty: '4' });
    const id = (await read()).postings.find((r) => r.kind === 'assembly')!.stock;
    await expect(call('reverse', { original: id, reason })).rejects.toThrow();
    await call('fee_adjust', { original: id, reason, delta: '1000' });
    await call('account', { account: '现金', opening: '3000' });
    await call('expense', { account: '现金', category: '人工', amount: '2000', reason });
    const b = await read();
    expect(b.reports[0]?.rows).toContainEqual(['经营净利', '20.00']);
    expect(b.reports[2]?.rows).toContainEqual(['存货结存成本', '30.00']);
    expect(statement(b, 'subcontractor', '外协').at(-1)?.at(-1)).toBe('20.00');
    const bill = b.bills.find((b) => b.stock === id)!;
    await call('pay', {
      kind: 'subcontractor',
      partner: '外协',
      account: '现金',
      amount: '500',
      allocations: [{ id: bill.id, amount: '500' }],
    });
    expect(
      statement(await read(), 'subcontractor', '外协')
        .at(-1)
        ?.at(-1),
    ).toBe('15.00');
  });
});

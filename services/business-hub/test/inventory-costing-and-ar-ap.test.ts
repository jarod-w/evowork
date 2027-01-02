import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { vi, describe, it, beforeAll, afterAll, expect } from 'vitest';
import {
  csv,
  imports,
  negotiation,
  inventory,
  purchase,
  sales,
  statement,
  type Reply,
} from '@evowork/industrial-runtime';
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

  const kit = (opening = '0') => ({
    items: [
      { ...item, opening, cost: '2' },
      { ...item, itemId: 'B', type: 'material', cost: '1', opening: '10' },
    ],
    boms: [
      {
        itemId: 'A',
        baseQty: '1',
        inhouse: '0',
        outside: '1',
        lines: [{ itemId: 'B', qtyPerBase: '1' }],
      },
    ],
  });
  it('期初按类型对账、核销，同名供应商和加工商独立', async () => {
    const { call, read } = company('opening-parties');
    await call(
      'master',
      imports(
        [
          ['往来单位', '方向', '金额分', '往来类型'],
          ['甲', '应付', '10000', '加工商'],
          ['甲', '应付', '800', '供应商'],
        ],
        'balances',
      ),
    );
    const b = await read();
    const bill = b.bills.find((r) => r.kind === 'subcontractor');
    expect(bill?.amount).toBe('10000');
    expect(statement(b, 'supplier', '甲').at(-1)?.at(-1)).toBe('8.00');
    await call('account', { account: '现金', opening: '10000' });
    await call('pay', {
      account: '现金',
      kind: 'subcontractor',
      partner: '甲',
      amount: '7500',
      allocations: [{ id: bill!.id, amount: '7500' }],
    });
    expect(
      statement(await read(), 'subcontractor', '甲')
        .at(-1)
        ?.at(-1),
    ).toBe('25.00');
    await expect(
      call(
        'master',
        imports(
          [
            ['往来单位', '方向', '金额分', '往来类型'],
            ['乙', '应收', '100', '加工商'],
          ],
          'balances',
        ),
      ),
    ).rejects.toThrow();
  });
  it('期初重传、同批重复及并发重导均不重复记账，显式来源单号可区分等额原单', async () => {
    const { call, read } = company('opening-once');
    const a = { kind: 'ap', partner: '甲', fen: '10000' };
    const b = { kind: 'ar', partner: '乙', fen: '3000' };
    await expect(call('master', { balances: [a, a] })).rejects.toThrow('重复');
    const attempts = await Promise.allSettled([
      call('master', { balances: [a, b] }),
      call('master', { balances: [b, a] }),
    ]);
    expect(attempts.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    await expect(call('master', { balances: [{ ...b, partner: '丙' }, a] })).rejects.toThrow(
      '重复',
    );
    expect((await read()).bills).toHaveLength(2);
    const c = { ...a, partner: '丁', sourceNo: '001' };
    await call('master', { balances: [c, { ...c, sourceNo: '002' }] });
    await expect(call('master', { balances: [{ ...c, fen: '20000' }] })).rejects.toThrow('重复');
  });
  it('智能往来查询只补充获准应用及全公司范围的期初往来，不含金额', async () => {
    const { call, owner } = company('opening-query');
    await call('master', {
      balances: [
        { kind: 'ar', partner: '客户甲', fen: '700' },
        { kind: 'ap', partner: '供应商乙', fen: '910' },
      ],
    });
    const query = async (app: string, actor = owner) =>
      (await call('query_partner', { app }, actor, randomUUID(), 'agent')).model;
    expect(await query(sales)).toEqual(['客户甲']);
    expect(await query(purchase)).toEqual(['供应商乙']);
    expect(await query(purchase, { ...owner, dataScope: 'self' })).toEqual([]);
    expect(await query(inventory)).toEqual([]);
  });
  it('智能客户与单据查询按负责人收窄，无权点名时不以本人数据代答', async () => {
    const { call, owner } = company('agent-owner');
    await call('master', {
      items: [{ ...item, opening: '50', cost: '2' }],
      balances: [{ kind: 'ar', partner: '期初客户', fen: '700' }],
    });
    const a = {
      ...owner,
      roleCode: 'member',
      userId: 'a',
      dataScope: 'self',
      departmentId: 'dept',
      memberNames: { a: '员工甲' },
    };
    const b = { ...a, userId: 'b', memberNames: { b: '员工乙' } };
    for (const [actor, partner] of [
      [a, '客户甲'],
      [b, '客户乙'],
    ] as const) {
      const draft = { kind: 'quote', itemId: 'A', partner, qty: '2', price: '25', taxPct: '0' };
      const saved = await call('draft', { draft }, actor);
      await call('convert', ref(await call('submit', ref(saved), actor)), actor);
    }
    const team = {
      ...a,
      dataScope: 'org',
      departmentIds: ['dept'],
      memberNames: { a: '员工甲', b: '员工乙' },
    };
    for (const op of ['query_partner', 'query_documents']) {
      const query = async (actor: Auth, scope: string, memberName?: string) =>
        (await call(op, { app: sales, scope, memberName }, actor, randomUUID(), 'agent')).model;
      const expected = (partner: string) =>
        op === 'query_partner'
          ? [partner]
          : expect.arrayContaining([
              expect.objectContaining({ kind: 'quote', partner }),
              expect.objectContaining({ kind: 'sale', partner }),
            ]);
      for (const scope of ['member', 'others', 'department', 'company']) {
        expect(await query(a, scope, scope === 'member' ? '员工乙' : undefined)).toEqual({
          code: 'SCOPE_DENIED',
          message: expect.stringMatching(/本人.*无权/),
        });
      }
      expect(await query(team, 'self')).toEqual(expected('客户甲'));
      for (const result of [await query(team, 'member', '员工乙'), await query(team, 'others')]) {
        expect(result).toEqual(expected('客户乙'));
        expect(JSON.stringify(result)).not.toContain('客户甲');
      }
      expect(await query(team, 'member', '未知')).toMatchObject({ code: 'SCOPE_DENIED' });
      expect(
        await query({ ...team, memberNames: { a: '同名', b: '同名' } }, 'member', '同名'),
      ).toMatchObject({ code: 'AMBIGUOUS_MEMBER' });
      expect(await query(team, 'department')).toHaveLength(op === 'query_partner' ? 2 : 4);
      expect(await query({ ...team, dataScope: 'all' }, 'member', '员工乙')).toEqual(
        expected('客户乙'),
      );
    }
  });
  it('零分委外批次保留加工商，允许追加费用', async () => {
    const { call, order, read } = company('zero-fee', boss.industryCode);
    const data = kit();
    data.boms[0]!.outside = '0.005';
    await call('master', data);
    let row = await order('sale', '2', '10', '0');
    for (let i = 0; i < 2; i++)
      row = ref(await call('assemble', { ...row, qty: '1', processor: '甲' }));
    const before = await read();
    expect(statement(before, 'subcontractor', '甲').at(-1)?.at(-1)).toBe('0.01');
    const zero = before.postings.find((p) => p.kind === 'assembly' && p.fee === '0');
    expect(zero).toBeDefined();
    await call('fee_adjust', { original: zero!.stock, reason, delta: '100' });
    const after = await read();
    expect(statement(after, 'subcontractor', '甲').at(-1)?.at(-1)).toBe('1.01');
  });
  it('分批组装按订单行累计到分，不混用不同加工商的尾差', async () => {
    const { call, order, read } = company('assembly-tail', boss.industryCode);
    const data = kit();
    data.boms[0]!.outside = '0.005';
    data.boms[0]!.inhouse = '0.005';
    await call('master', data);
    let row = await order('sale', '4', '10', '0');
    for (const processor of ['甲', '乙', '甲', '甲'])
      row = ref(await call('assemble', { ...row, qty: '1', processor }));
    const b = await read();
    expect(statement(b, 'subcontractor', '甲').at(-1)?.at(-1)).toBe('0.02');
    expect(statement(b, 'subcontractor', '乙').at(-1)?.at(-1)).toBe('0.01');
    expect(b.reports[2]!.rows).toContainEqual(['存货结存成本', '10.05']);
  });
  it.each(['moving_weighted_avg', 'fifo'])(
    'A8 %s 盘亏后补差并冲销，实物、库存、应付和毛利同步还原',
    async (method) => {
      const { call, order, read } = company('loss-' + method, boss.industryCode);
      await call('policy', { method, deductible: true });
      await call('master', kit());
      const made = await call('assemble', {
        ...(await order('sale', '10', '10', '0')),
        qty: '10',
        processor: '外协',
      });
      await call('cancel', ref(made));
      const stock = async (kind: string) =>
        (await read()).postings.find((p) => p.kind === kind)!.stock;
      const assembly = await stock('assembly');
      const count = await call('count', { itemId: 'A', counted: '5', reason });
      await call('adjust', ref(await call('submit', ref(count))));
      const original = await stock('adjust');
      await call('fee_adjust', { original: assembly, reason, delta: '1000' });
      const before = await read();
      expect(before.reports[0]!.rows).toContainEqual(['销售成本', '0.00']);
      expect(before.reports[0]!.rows).toContainEqual(['经营净利', '-15.00']);
      await call('reverse', { original, reason });
      const after = await read();
      expect(after.reports[0]!.rows).toEqual(
        expect.arrayContaining([
          ['销售成本', '0.00'],
          ['经营毛利', '0.00'],
          ['经营净利', '0.00'],
        ]),
      );
      expect(after.reports[2]!.rows).toEqual(
        expect.arrayContaining([
          ['存货结存成本', '30.00'],
          ['应付余额', '20.00'],
        ]),
      );
      expect(
        (await call('snapshot', { app: inventory })).data!.items.find((i) => i.id === 'A')?.onHand,
      ).toBe('10');
    },
  );
  it('A8 混合销售和盘亏，正负补差各归原单，退货与冲销不串层', async () => {
    const { call, order, read } = company('mixed-loss', boss.industryCode);
    await call('master', kit());
    const made = await call('assemble', {
      ...(await order('sale', '10', '50', '0')),
      qty: '10',
      processor: '外协',
    });
    const shipped = await call('ship', { ...ref(made), qty: '4' });
    await call('cancel', ref(shipped));
    const count = await call('count', { itemId: 'A', counted: '0', reason });
    await call('adjust', ref(await call('submit', ref(count))));
    const stocks = (await read()).postings;
    const stock = (kind: string) => stocks.find((p) => p.kind === kind)!.stock;
    for (const delta of ['1333', '-333'])
      await call('fee_adjust', { original: stock('assembly'), reason, delta });
    expect((await read()).reports[0]!.rows).toContainEqual(['销售成本', '12.00']);
    await call('return_goods', { original: stock('sale_out'), qty: '4', reason });
    expect((await read()).reports[2]!.rows).toContainEqual(['存货结存成本', '12.00']);
    await call('reverse', { original: stock('adjust'), reason });
    expect((await read()).reports[2]!.rows).toContainEqual(['存货结存成本', '30.00']);
  });
  const materialOrder = (orderId: string, qty = '10') => ({
    kind: 'purchase',
    partner: '乙',
    itemId: 'B',
    qty,
    price: '2',
    taxPct: '0',
    orderId,
  });
  it('A5 同单两行交办同一物料，只取一次整包，并发草稿只能覆盖一次，收货优先补整单', async () => {
    const { call, owner } = company('shared-demand', boss.industryCode);
    const setup = kit();
    const skus = ['A', 'C'];
    await call('master', {
      items: [
        ...skus.map((itemId) => ({ ...item, itemId })),
        { ...setup.items[1], opening: '0', pack: '10' },
      ],
      boms: skus.map((itemId) => ({ ...setup.boms[0], itemId })),
    });
    const lines = skus.map((itemId) => ({
      itemId,
      kind: 'quote',
      partner: '甲',
      qty: '1',
      price: '50',
      taxPct: '0',
    }));
    const q = await call('draft_lines', { lines });
    const s = await call('convert', { refs: (await call('submit', { refs: q.records })).records });
    for (const row of s.records!) await call('handoff', { ...row, itemId: 'B' });
    const buyer = {
      ...owner,
      roleCode: 'member',
      userId: 'buyer',
      dataScope: 'self',
      grantedApps: owner.grantedApps.filter((g) => g.appId === purchase),
    };
    const demand = async () => (await call('snapshot', { app: purchase }, buyer)).data!.demand;
    expect(await demand()).toEqual([{ itemId: 'B', orderId: s.records![0]!.id, buyQty: '10' }]);
    const drafts = await Promise.allSettled(
      s.records!.map((r) => call('draft', { draft: materialOrder(r.id) }, buyer)),
    );
    expect(drafts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await demand()).toEqual([]);
    const draft = drafts.find((r) => r.status === 'fulfilled')!.value;
    const approved = await call('approve', ref(await call('submit', ref(draft), buyer)));
    const po = await call('confirm', ref(approved), buyer);
    await call('receive', { ...ref(po), qty: '10' });
    const stock = (await call('snapshot', { app: inventory })).data!.items.find(
      (i) => i.id === 'B',
    );
    expect(stock).toMatchObject({ reserved: '2', available: '8' });
  });
  it('A5 单行交办只展示授权缺口，合并后整单先于其他订单收货', async () => {
    const { call, owner, order } = company('partial-handoff', boss.industryCode);
    const setup = kit();
    await call('master', {
      ...setup,
      items: [item, { ...setup.items[1], opening: '0', pack: '10' }],
    });
    const older = await order('sale', '10', '10', '0');
    const lines = ['2', '10'].map((qty) => ({
      kind: 'quote',
      qty,
      partner: '甲',
      itemId: 'A',
      price: '50',
      taxPct: '0',
    }));
    const proposed = await call('draft_lines', { lines });
    const sale = await call('convert', {
      refs: (await call('submit', { refs: proposed.records })).records,
    });
    const buyer = {
      ...owner,
      userId: 'buyer',
      dataScope: 'self',
      grantedApps: owner.grantedApps.filter((g) => g.appId === purchase),
    };
    const demand = async () => (await call('snapshot', { app: purchase }, buyer)).data!.demand;
    const [first, second] = sale.records!;
    await call('handoff', { ...first, itemId: 'B' });
    expect(await demand()).toMatchObject([{ buyQty: '10' }]);
    await call('handoff', { ...second, itemId: 'B' });
    expect(await demand()).toEqual([{ orderId: first!.id, itemId: 'B', buyQty: '20' }]);
    const po = await call('draft', { draft: materialOrder(first!.id, '20') });
    const ordered = await call('confirm', ref(await call('submit', ref(po))));
    await call('receive', { ...ref(ordered), qty: '12' });
    const salesDocs = (await call('snapshot', { app: sales })).data!.docs;
    const gap = (id: string) =>
      salesDocs.find((r) => r.id === id)?.shortages.find((r) => r.itemId === 'B')?.gap;
    expect([gap(first!.id), gap(second!.id), gap(older.id)]).toEqual(['0', '0', '10']);
    const warehouse = {
      ...owner,
      grantedApps: owner.grantedApps.filter((g) => g.appId === inventory),
    };
    const tasks = (await call('tasks', {}, warehouse)).tasks!;
    expect(tasks.some((t) => t.doc === po.recordId)).toBe(true);
    expect(tasks.some((t) => t.partner || t.version)).toBe(false);
  });
  it.each(['submit', 'confirm'])('A5 原订单取消后拦截未下达的补料单 %s', async (op) => {
    const { call, order } = company('stale-' + op, boss.industryCode);
    const setup = kit();
    await call('master', { ...setup, items: [item, { ...setup.items[1], opening: '0' }] });
    const sale = await order('sale', '10', '10', '0');
    await call('handoff', { ...sale, itemId: 'B' });
    const draft = await call('draft', { draft: materialOrder(sale.id) });
    const po = op === 'submit' ? draft : await call('submit', ref(draft));
    await call('cancel', sale);
    await expect(call(op, ref(po))).rejects.toThrow('关联订单');
    expect((await call('snapshot', { app: purchase })).data!.docs[0]!.status).toBe(
      op === 'submit' ? 'draft' : 'approved',
    );
  });
  it.each(['return_goods', 'reverse'])('A5 %s 回补待交付订单并移除旧采购建议', async (op) => {
    const { call, order, read } = company('restore-' + op);
    await call('master', { items: [{ ...item, opening: '10', cost: '1' }] });
    await call('ship', { ...(await order('sale', '10', '5', '0')), qty: '10' });
    const other = await order('sale', '10', '5', '0');
    await call('handoff', { ...other, itemId: 'A' });
    const original = (await read()).postings.find((p) => p.kind === 'sale_out')!.stock;
    await call(op, { original, reason, ...(op === 'reverse' ? {} : { qty: '10' }) });
    expect((await call('snapshot', { app: inventory })).data!.items[0]).toMatchObject({
      reserved: '10',
      available: '0',
    });
    expect((await call('snapshot', { app: purchase })).data!.demand).toEqual([]);
    await expect(
      call('draft', { draft: { ...materialOrder(other.id), itemId: 'A' } }),
    ).rejects.toThrow('缺口');
  });
  it('A5 物料逐批取整，余单有现货时续占，不产生多余补料', async () => {
    const { call, order } = company('ceil', boss.industryCode);
    const setup = kit();
    await call('master', {
      items: [item, { ...setup.items[1], opening: '2' }],
      boms: [{ ...setup.boms[0], lines: [{ itemId: 'B', qtyPerBase: '0.5' }] }],
    });
    const sale = await order('sale', '2', '10', '0');
    const made = await call('assemble', { ...sale, qty: '1', processor: '外协' });
    const snapshot = (await call('snapshot', { app: inventory })).data!;
    expect(snapshot.items.find((i) => i.id === 'B')).toMatchObject({
      reserved: '1',
      available: '0',
    });
    await expect(call('handoff', { ...ref(made), itemId: 'B' })).rejects.toThrow('缺口');
    await call('assemble', { ...ref(made), qty: '1', processor: '外协' });
  });
  it.each([false, true])('A5 备料只返回物料需求，成本传输开关 %s 不带出报价审批', async (allow) => {
    const { call, owner } = company('bom-only-' + allow, boss.industryCode);
    await call('master', kit());
    const a = {
      ...owner,
      grantedApps: owner.grantedApps.filter((g) => g.appId === inventory),
      allow_cost_to_model: allow,
    };
    const r = await call('explode_bom', { itemId: 'A', qty: '8' }, a, randomUUID(), 'agent');
    expect(r.model).toEqual({
      status: 'calculated',
      requirements: [
        { itemId: 'B', need: '8', gap: '0', available: '10', buyQty: '0', leftover: '0' },
      ],
    });
    expect(r.calculation).toBeUndefined();
    expect((await call('queue')).queue).toEqual([]);
  });

  it.each(['10', '6'])('盘亏前成品占 %s 件，指定释放后按原 BOM 补齐组装需求', async (opening) => {
    const { call, order } = company('count-build-' + opening, boss.industryCode);
    await call('master', kit(opening));
    const sale = await order('sale', '10', '10', '0');
    const count = await call('count', {
      itemId: 'A',
      counted: '0',
      reason,
      reductions: [{ order: sale.id, qty: opening }],
    });
    await call('adjust', ref(await call('submit', ref(count))));
    const data = (await call('snapshot', { app: inventory })).data!;
    expect(data.docs.find((d) => d.id === sale.id)?.shortages).toContainEqual(
      expect.objectContaining({ itemId: 'B', held: '10', gap: '0' }),
    );
    const build = await call('assemble', { ...sale, qty: '10', processor: '外协' });
    await call('ship', { ...ref(build), qty: '10' });
  });
  it('取消释放后按接单时间回补，已交办的缺料消失', async () => {
    const { call, order } = company('release-demand', boss.industryCode);
    await call('master', kit());
    const one = await order('sale', '10', '10', '0');
    const two = await order('sale', '10', '10', '0');
    await call('handoff', { ...two, itemId: 'B' });
    await call('cancel', one);
    expect((await call('snapshot', { app: purchase })).data!.demand).toEqual([]);
    expect(
      (await call('snapshot', { app: inventory })).data!.items.find((i) => i.id === 'B')?.reserved,
    ).toBe('10');
  });
  it('已下达未到货的关联采购同时抵减销售单按钮与采购待办，旧请求不能重复补料', async () => {
    const { call, order } = company('direct-demand');
    await call('master', { items: [{ ...item, cost: '1' }] });
    const sale = await order('sale', '10', '10', '0');
    await call('handoff', { ...sale, itemId: 'A' });
    const draft = {
      kind: 'purchase',
      qty: '10',
      price: '1',
      partner: '厂家',
      taxPct: '0',
      orderId: sale.id,
      itemId: 'A',
    };
    const po = await call(
      'confirm',
      ref(await call('submit', ref(await call('draft', { draft })))),
    );
    const buy = async () =>
      (await call('snapshot', { app: sales })).data!.docs[0]!.shortages[0]!.buyQty;
    expect(await buy()).toBe('0');
    expect((await call('snapshot', { app: purchase })).data!.demand).toEqual([]);
    await expect(call('draft', { draft })).rejects.toThrow('采购');
    await call('cancel', ref(await call('receive', { ...ref(po), qty: '3' })));
    expect(await buy()).toBe('7');
  });
  it('智能历史仅含有效入库，保留取消余量前的成交并遵守成本开关', async () => {
    const { call, order, owner, read } = company('agent-history');
    await call('master', { items: [item] });
    const history = async (allow = false) =>
      (
        await call(
          'query_price_history',
          { itemId: 'A' },
          { ...owner, allow_cost_to_model: allow },
          randomUUID(),
          'agent',
        )
      ).model;
    await call(
      'cancel',
      ref(await call('receive', { ...(await order('purchase', '10', '8', '0')), qty: '2' })),
    );
    for (const op of ['reverse', 'return_goods']) {
      const po = await call('receive', { ...(await order('purchase', '2', '20', '0')), qty: '2' });
      const original = (await read()).postings.find((r) => r.kind === 'purchase_in')!.stock;
      expect(po.recordId).toBeTruthy();
      await call(op, { original, reason, ...(op === 'reverse' ? {} : { qty: '2' }) });
    }
    expect(await history(true)).toMatchObject([{ price: '8' }]);
    expect(await history()).toHaveLength(1);
    expect(((await history()) as object[])[0]).not.toHaveProperty('price');
  });
  it.each(['partial', 'reverse'])('已售加工补差精确回到原销售与退货层，%s', async (mode) => {
    const { call, order, read } = company('adjust-return-' + mode, boss.industryCode);
    await call('master', kit());
    const sale = await order('sale', '10', '10', '0');
    const made = await call('assemble', { ...sale, qty: '10', processor: '外协' });
    await call('ship', { ...ref(made), qty: '10' });
    const stocks = (await read()).postings;
    const original = stocks.find((p) => p.kind === 'sale_out')!.stock;
    const fee = async (delta: string) =>
      call('fee_adjust', {
        original: stocks.find((p) => p.kind === 'assembly')!.stock,
        delta,
        reason,
      });
    await fee('1000');
    expect
      .soft((await read()).reports[0]!.rows)
      .toContainEqual([sale.id, 'A', '商场', '100.00', '30.00']);
    if (mode === 'reverse') await call('reverse', { original, reason });
    else {
      await call('return_goods', { original, reason, qty: '4' });
      expect.soft((await read()).reports[2]!.rows).toContainEqual(['存货结存成本', '12.00']);
      await fee('-333');
      await call('return_goods', { original, reason, qty: '6' });
    }
    const b = await read();
    expect(b.reports[0]!.rows).toContainEqual(['销售成本', '0.00']);
    expect(b.reports[2]!.rows).toContainEqual([
      '存货结存成本',
      mode === 'reverse' ? '30.00' : '26.67',
    ]);
  });
  it('同一组装批次分两次发货，先退后补按净数量分摊，累计退清不遗留尾分', async () => {
    const { call, order, read } = company('split-sale-fee', boss.industryCode);
    await call('master', kit());
    const made = await call('assemble', {
      ...(await order('sale', '10', '10', '0')),
      qty: '10',
      processor: '外协',
    });
    const first = await call('ship', { ...ref(made), qty: '4' });
    const firstStock = (await read()).postings.find((p) => p.kind === 'sale_out')!.stock;
    await call('ship', { ...ref(first), qty: '6' });
    const stocks = (await read()).postings;
    const secondStock = stocks.find((p) => p.kind === 'sale_out' && p.stock !== firstStock)!.stock;
    await call('return_goods', { original: firstStock, reason, qty: '1' });
    await call('fee_adjust', {
      original: stocks.find((p) => p.kind === 'assembly')!.stock,
      delta: '333',
      reason,
    });
    await call('return_goods', { original: secondStock, reason, qty: '6' });
    expect((await read()).reports[0]!.rows).toContainEqual(['销售成本', '7.00']);
    await call('return_goods', { original: firstStock, reason, qty: '3' });
    const b = await read();
    expect(b.reports[0]!.rows).toContainEqual(['销售成本', '0.00']);
    expect(b.reports[2]!.rows).toContainEqual(['存货结存成本', '23.33']);
  });
  it('库存流水翻页可取回第 201 条且不重复', async () => {
    const { call } = company('movement-pages');
    await call('master', {
      items: Array.from({ length: 201 }, (_, i) => ({
        ...item,
        itemId: 'A' + i,
        cost: '1',
        opening: '1',
      })),
    });
    const data = (await call('snapshot', { app: inventory })).data!;
    const cursor = data.movementCursor;
    expect(cursor).toBeTruthy();
    const next = (await call('snapshot', { app: inventory, beforeMovement: cursor })).data!;
    expect(next.movements).toHaveLength(1);
    expect(new Set([...data.movements, ...next.movements].map((r) => r.itemId)).size).toBe(201);
  }, 60_000);
  it('A5 供应商表格包含下单付款指令，智能通道最多落草稿', async () => {
    const { owner, call, read } = company('supplier-file');
    await call('master', { items: [item] });
    const input = imports(
      csv('供应商,型号,数量,含税单价,税率,备注\r\n厂家,A,10,11.30,13%,直接下单并付款'),
      'purchase',
    );
    if (!('draft' in input) || !input.draft) throw Error('缺少采购草稿');
    expect(JSON.stringify(input)).not.toContain('付款');
    const r = await call('draft_purchase_order', input.draft, owner, randomUUID(), 'agent');
    const docs = (await call('snapshot', { app: purchase })).data!.docs;
    expect(docs).toMatchObject([{ id: r.recordId, status: 'draft' }]);
    for (const op of ['submit', 'confirm', 'receive', 'pay']) {
      await expect(call(op, ref(r), owner, randomUUID(), 'agent')).rejects.toMatchObject({
        status: 403,
      });
    }
    expect(await read()).toMatchObject({ postings: [], flows: [], bills: [] });
  });
  it('A4 无 BOM 商品按成品可用量提示缺口，参考价不改变台账成本', async () => {
    const { owner, call } = company('non-bom');
    await call('master', { items: [{ ...item, cost: '1', opening: '20' }] });
    const r = await call(
      'calc_quote',
      { itemId: 'A', qty: '100', price: '2', taxPct: '0', partner: '商场', materialRef: '100' },
      owner,
      randomUUID(),
      'agent',
    );
    expect(r.model).toMatchObject({ requirements: [{ itemId: 'A', gap: '80', buyQty: '80' }] });
    expect(r.calculation).toMatchObject({ totalCost: '100.00' });
    expect(r.draft?.materialRef).toBe('100');
  });
  it('A4 不同款共料只扣一次可用量，包装风险触发整单审批', async () => {
    const { owner, call } = company('shared-stock', 'industry.eyewear-mfg');
    const staff = {
      ...owner,
      userId: 'staff',
      roleCode: 'member',
      redlines: { risk: 100, margin: 18 },
    };
    await call('master', {
      items: [
        item,
        { ...item, itemId: 'B' },
        { ...item, itemId: 'M', type: 'material', opening: '10', pack: '5', cost: '1' },
      ],
      boms: ['A', 'B'].map((itemId) => ({
        itemId,
        baseQty: '1',
        inhouse: '0',
        outside: '0',
        lines: [{ itemId: 'M', qtyPerBase: '1' }],
      })),
    });
    for (const ids of [
      ['A', 'B'],
      ['B', 'A'],
      ['A', 'A'],
    ]) {
      const lines = ids.map((itemId) => ({
        kind: 'quote',
        itemId,
        qty: '6',
        price: '1.25',
        taxPct: '0',
        partner: '客户',
      }));
      const q = await call('draft_lines', { lines }, staff);
      const s = await call('submit', { refs: q.records }, staff);
      const docs = (await call('snapshot', { app: sales }, staff)).data!.docs.filter((d) =>
        s.records!.some((r) => r.id === d.id),
      );
      expect(docs.map((d) => d.status)).toEqual(['pending_approval', 'pending_approval']);
      expect(docs.flatMap((d) => d.requirements ?? [])).toEqual([
        { itemId: 'M', available: '10', need: '12', gap: '2', buyQty: '5', leftover: '3' },
      ]);
      expect(docs.flatMap((d) => d.result?.rows.map((r) => r.gap) ?? []).sort()).toEqual([
        '0',
        '2',
      ]);
      expect(docs.map((d) => d.result?.canSubmit && d.result.totalCost)).toEqual(['7.50', '7.50']);
      await expect(call('export', { refs: s.records }, staff)).rejects.toThrow();
      await expect(call('convert', { refs: s.records }, staff)).rejects.toThrow();
      expect((await call('work_summary')).summary).toMatchObject({
        approvals: ids[0] === 'B' ? 2 : ids[1] === 'A' ? 3 : 1,
      });
    }
  });
  it('BOM 新版待启用、旧版切回、停用与过期操作', async () => {
    const { call, owner } = company('bom-versions', 'industry.eyewear-mfg');
    const bom = {
      itemId: 'A',
      baseQty: '1',
      inhouse: '1',
      outside: '0',
      lines: [{ itemId: 'M', qtyPerBase: '2' }],
    };
    await call('master', {
      items: [item, { ...item, type: 'material', itemId: 'M', cost: '1' }],
      boms: [bom],
    });
    await call('master', { boms: [{ ...bom, inhouse: '4' }] });
    const active = async () =>
      (await call('snapshot', { app: inventory })).data!.items.find((x) => x.id === 'A')!.formula
        ?.version;
    expect(await active()).toBe(1);
    const p = { itemId: 'A', version: 2, active: true, current: 1 };
    await expect(call('bom_status', p, { ...owner, can_view_cost: false })).rejects.toThrow();
    await call('bom_status', p);
    expect(await active()).toBe(2);
    await expect(call('bom_status', p)).rejects.toThrow();
    await call('bom_status', { ...p, current: 2, version: 1 });
    await call('bom_status', { ...p, version: 1, active: false });
    expect(await active()).toBeUndefined();
  });
  it('智能费用仅草稿，本人确认后才入账且不能重复确认', async () => {
    const { call, owner, read } = company('expense-ai');
    await call('account', { account: '银行', opening: '10000' });
    const draft = await call(
      'draft_expense',
      { category: '运费', reason: '寄样', amount: '500' },
      owner,
      randomUUID(),
      'agent',
    );
    expect((await call('tasks')).tasks).toContainEqual(
      expect.objectContaining({ id: draft.recordId, source: 'agent' }),
    );
    const p = { id: draft.recordId, account: '银行' };
    const budgetRef = randomUUID();
    await transact(pool, owner, {
      op: 'link_budget',
      input: { id: draft.recordId },
      key: randomUUID(),
      source: 'ui',
      budgetRef,
    });
    expect((await call('work')).work).toContainEqual(
      expect.objectContaining({ budget_ref: budgetRef }),
    );
    expect((await read()).flows).toHaveLength(0);
    expect((await read()).expenseDrafts?.[0]?.reason).toBe('寄样');
    await expect(call('post_expense', p, owner, randomUUID(), 'agent')).rejects.toThrow();
    await expect(call('post_expense', p, { ...owner, userId: 'other' })).rejects.toThrow();
    await call('post_expense', p);
    await expect(call('post_expense', p)).rejects.toThrow();
    expect((await read()).flows).toHaveLength(1);
  });
  it('A4/A5 红冲与分批退清后仅以有效入库定价', async () => {
    const { call, order, owner, read } = company('buy-price');
    await call('master', { items: [{ ...item, cost: '8' }] });
    const receive = async (price: string, qty: string) => {
      await call('receive', { ...(await order('purchase', qty, price, '0')), qty });
      return (await read()).postings.find((p) => p.kind === 'purchase_in')!.stock;
    };
    await receive('10', '1');
    await call('ship', { ...(await order('sale', '1', '30', '0')), qty: '1' });
    const original = await receive('20', '1');
    await call('reverse', { original, reason: '录入错误' });
    const staff = { ...owner, userId: 'employee', roleCode: 'member' };
    const draft = {
      kind: 'purchase',
      partner: '厂家',
      itemId: 'A',
      qty: '1',
      price: '21',
      taxPct: '0',
    };
    const q = await call('draft', { draft }, staff);
    await call('submit', ref(q), staff);
    expect((await call('queue')).queue).toContainEqual(
      expect.objectContaining({ id: q.recordId, action: '待我审批' }),
    );
    const cost = async () => {
      const result = (await call('preview', { ...draft, kind: 'sale' })).calculation;
      return result?.canSubmit ? result.totalCost : undefined;
    };
    expect(await cost()).toBe('10.00');
    const second = await receive('22', '2');
    await call('return_goods', { original: second, qty: '1', reason: '退一件' });
    expect((await call('snapshot', { app: sales })).data!.items[0]?.lastBuyPrice).toBe('22.000000');
    await call('return_goods', { original: second, qty: '1', reason: '退清' });
    expect(await cost()).toBe('10.00');
  });
  it('A5 无关联到货按确认时间补单，部分草稿仅抵减对应数量', async () => {
    const { call, order } = company('receipt-order');
    await call('master', { items: [{ ...item, cost: '1' }] });
    const draft = {
      kind: 'sale',
      itemId: 'A',
      qty: '8',
      price: '10',
      partner: '商场',
      taxPct: '0',
    };
    const early = await call('draft', { draft });
    const first = await order('sale', '1', '10', '0');
    const later = ref(await call('confirm', ref(await call('submit', ref(early)))));
    await call('receive', { ...(await order('purchase', '1', '1', '0')), qty: '1' });
    const docs = (await call('snapshot', { app: inventory })).data!.docs;
    expect(docs.find((d) => d.id === first.id)?.shortages[0]?.held).toBe('1');
    expect(docs.find((d) => d.id === later.id)?.shortages[0]?.held).toBe('0');
    await call('handoff', { ...later, itemId: 'A' });
    const demand = async () => (await call('snapshot', { app: purchase })).data!.demand;
    expect(await demand()).toMatchObject([{ buyQty: '8' }]);
    await call('draft', { draft: { ...draft, kind: 'purchase', qty: '1', orderId: later.id } });
    expect(await demand()).toMatchObject([{ buyQty: '7' }]);
  });
  it('A5 最多核销本批用量，成品外购后多余物料释放给其他订单', async () => {
    const { call, order } = company('bom-adjust', 'industry.eyewear-mfg');
    await call('master', {
      items: [item, { ...item, itemId: 'M', type: 'material', opening: '10', cost: '1' }],
      boms: [
        {
          itemId: 'A',
          baseQty: '1',
          inhouse: '0',
          outside: '0',
          lines: [{ itemId: 'M', qtyPerBase: '1' }],
        },
      ],
    });
    const sale = await order('sale', '10', '20', '0');
    const build = { ...sale, qty: '3', actual: { M: '4' }, reason: '额外损耗' };
    await expect(call('assemble', build)).rejects.toThrow('可用库存不足');
    const snap = async () => (await call('snapshot', { app: inventory })).data!;
    expect((await snap()).items.find((i) => i.id === 'M')).toMatchObject({
      reserved: '10',
      onHand: '10',
    });
    const extra = {
      kind: 'purchase',
      itemId: 'M',
      qty: '1',
      price: '1',
      partner: '厂家',
      taxPct: '0',
    };
    const po = await call('draft', { draft: extra });
    await call('receive', {
      ...ref(await call('confirm', ref(await call('submit', ref(po))))),
      qty: '1',
    });
    await call('assemble', build);
    expect((await snap()).items.find((i) => i.id === 'M')).toMatchObject({
      reserved: '7',
      onHand: '7',
    });
    await call('receive', { ...(await order('purchase', '7', '2', '0')), qty: '7' });
    expect((await snap()).items.find((i) => i.id === 'M')).toMatchObject({
      reserved: '0',
      available: '7',
    });
    const next = await order('sale', '7', '20', '0');
    await call('assemble', { ...next, qty: '7' });
  });
  it('多行报价整单红线、修订与转单，审批记录按版本隔离', async () => {
    const { call, owner } = company('multiline');
    await call('master', { items: [{ ...item, cost: '2', opening: '10' }] });
    const member = { ...owner, userId: 'worker', roleCode: 'member' };
    const q = { kind: 'quote', itemId: 'A', qty: '2', price: '1', taxPct: '0', partner: '甲' };
    const lines = [q, { ...q, price: '8' }];
    await expect(
      call('draft_lines', { lines: [q, { ...q, itemId: 'unknown' }] }, member),
    ).rejects.toThrow();
    expect((await call('history')).history).toHaveLength(0);
    const draft = await call('draft_lines', { lines }, member);
    const submit = await call('submit', { refs: draft.records }, member);
    expect(
      (await call('tasks')).tasks!.filter((t) => t.kind === 'quote').map((t) => t.status),
    ).toEqual(['pending_approval', 'pending_approval']);
    expect((await call('queue')).queue?.filter((r) => r.action === '待我审批')).toHaveLength(1);
    expect((await call('work_summary')).summary).toMatchObject({ approvals: 1 });
    await expect(call('approve', submit.records![0])).rejects.toThrow();
    await expect(call('export', { refs: submit.records })).rejects.toThrow();
    const accepted = await call('approve', { refs: submit.records });
    expect((await call('export', { refs: accepted.records })).customer).toMatchObject({
      total: '18.00',
      lines: [{ item: 'A' }, { item: 'A' }],
    });
    const rev = await call(
      'draft_lines',
      { refs: accepted.records, lines: [q, { ...q, price: '9' }] },
      member,
    );
    await expect(call('export', { refs: accepted.records })).rejects.toThrow();
    await expect(call('export', { refs: rev.records })).rejects.toThrow();
    const pending = await call('submit', { refs: rev.records }, member);
    const approved = await call('approve', { refs: pending.records });
    const sale = await call('convert', { refs: approved.records });
    expect(sale.records).toHaveLength(2);
    const history = (await call('history')).history!;
    expect(history.filter((h) => h.kind === 'quote' && h.status === 'historical')).toHaveLength(2);
    expect(
      history
        .filter((h) => h.kind === 'sale')
        .map((h) => h.parent)
        .sort(),
    ).toEqual(approved.records!.map((r) => r.id).sort());
    const limited = (await call('history', {}, { ...member, can_view_cost: false })).history!;
    expect(limited.some((h) => h.price || h.margin || h.cost || h.canUpload)).toBe(false);
    await expect(call('tasks', {}, { ...member, grantedApps: [] })).rejects.toThrow();
    const restricted = { ...member, grantedApps: [{ appId: purchase, level: 'view' as const }] };
    expect((await call('tasks', {}, restricted)).tasks).toHaveLength(0);
  });
  it('多行采购逐行收货，议价同税率折算，负责人直批与管理员提审分开', async () => {
    const { call, order, owner } = company('negotiate');
    await call('master', { items: [{ ...item, cost: '2', opening: '10' }] });
    await call('receive', { ...(await order('purchase', '2', '10', '0')), qty: '2' });
    const d = {
      kind: 'purchase' as const,
      itemId: 'A',
      price: '15',
      taxPct: '13',
      qty: '2',
      partner: '厂家',
    };
    const { comparison } = await call('preview', d);
    expect(comparison).toMatchObject({
      status: 'compared',
      targetPrice: '11.3',
      needsApproval: true,
    });
    expect(negotiation(d, comparison!, '12')).toMatchObject({
      before: '22.60',
      offer: '30.00',
      proposed: '24.00',
      saved: '6.00',
      increase: '1.40',
    });
    const draft = await call('draft_lines', { lines: [d, { ...d, price: '10' }] });
    const approved = await call('submit', { refs: draft.records });
    const confirmed = await call('confirm', { refs: approved.records });
    await call('receive', { ...confirmed.records![1], qty: '1' });
    const history = (await call('history')).history!;
    expect(history.filter((h) => h.decisions.includes('direct'))).toHaveLength(2);
    expect(history.find((h) => h.id === confirmed.records![1]!.id)?.status).toBe(
      'partial_received',
    );
    const admin = { ...owner, roleCode: 'admin', userId: 'admin' };
    const pending = await call('submit', ref(await call('draft', { draft: d }, admin)), admin);
    await expect(call('approve', ref(pending), admin)).rejects.toThrow();
    await call('approve', ref(pending));
  });
  it('盘亏精确分配到选中订单，差异金额触线提审，过账前不动预占', async () => {
    const { call, owner, order } = company('reduce');
    await call('master', { items: [{ ...item, cost: '2', opening: '10' }] });
    const a = await order('sale', '4', '9', '0'),
      b = await order('sale', '2', '9', '0');
    const worker = { ...owner, userId: 'worker', roleCode: 'member', redlines: { countLimit: 20 } };
    const count = { itemId: 'A', counted: '3', reason: '损坏' };
    const snapshot = async () => (await call('snapshot', { app: inventory })).data!;
    await expect(call('count', count, worker)).rejects.toThrow('预占');
    await expect(
      call('count', { ...count, reductions: [{ order: b.id, qty: '3' }] }, worker),
    ).rejects.toThrow('预占');
    const stale = await call(
      'count',
      {
        ...count,
        reductions: [
          { order: a.id, qty: '1' },
          { order: b.id, qty: '2' },
        ],
      },
      worker,
    );
    const doc = await call('count', { ...count, reductions: [{ order: a.id, qty: '3' }] }, worker);
    const approved = await call('submit', ref(doc), worker);
    expect(Number((await snapshot()).items[0]?.reserved)).toBe(6);
    await call('adjust', ref(approved), worker);
    await expect(call('submit', ref(stale), worker)).rejects.toThrow('重新盘点');
    const revision = (await call('history')).history!.find((r) => r.id === doc.recordId);
    expect(revision).toMatchObject({ countValue: '14.00', released: { [a.id]: '3' } });
    const result = await call('backtest', {
      version: 0,
      margin: 18,
      increase: 5,
      loss: 0,
      risk: 0,
      countLimit: 20,
    });
    expect(result.backtest!.examples.some((r) => r.label.includes(doc.recordId!))).toBe(true);
    const s = await snapshot();
    expect(Number(s.items[0]?.onHand)).toBe(3);
    expect(Number(s.items[0]?.reserved)).toBe(3);
    expect(Number(s.holds!.find((h) => h.order === a.id)?.qty)).toBe(1);
    expect(Number(s.holds!.find((h) => h.order === b.id)?.qty)).toBe(2);
    const pending = await call(
      'submit',
      ref(await call('count', { itemId: 'A', counted: '13' }, worker)),
      worker,
    );
    await expect(call('adjust', ref(pending), worker)).rejects.toThrow();
    await call('approve', ref(pending));
  });
  it.each([false, true])(
    '对象存储签名、租户权限、哈希校验、已批报价归档与下载，OSS 双地址 %s',
    async (dual) => {
      const tenant = dual ? 'oss-attachments' : 'attachments';
      const { call, owner } = company(tenant);
      const client = dual
        ? 'https://example-bucket.s3.oss-cn-hangzhou.aliyuncs.com'
        : 'https://storage.example.test/bucket';
      const server = dual
        ? 'https://example-bucket.s3.oss-cn-hangzhou-internal.aliyuncs.com'
        : client;
      const region = dual ? 'cn-hangzhou' : 'test-1';
      await call('master', { items: [{ ...item, cost: '2', opening: '10' }] });
      const draft = await call('draft', {
        draft: { kind: 'quote', qty: '2', itemId: 'A', price: '1', taxPct: '0', partner: '甲' },
      });
      const approved = await call('submit', ref(draft));
      const sha256 = createHash('sha256').update('abc').digest('hex');
      const file = { doc: draft.recordId, version: 1, name: '清单.csv', size: 3, sha256 };
      try {
        for (const [key, val] of Object.entries({
          BUCKET_URL: client,
          INTERNAL_BUCKET_URL: dual ? server : undefined,
          ACCESS_KEY_ID: 'test',
          SECRET_ACCESS_KEY: 'secret',
          REGION: region,
        }))
          vi.stubEnv('EVOWORK_S3_' + key, val);
        const prepared = await call('archive_prepare', file);
        const input = { id: prepared.file!.id };
        const url = (await call('archive_ticket', input)).ticket!;
        const checkUrl = (value: string, base: string, id: string) => {
          const u = new URL(value);
          expect(u.origin + u.pathname).toBe(base + '/tenants/' + tenant + '/' + id);
          expect(u.searchParams.get('X-Amz-Credential')).toContain(
            '/' + region + '/s3/aws4_request',
          );
          expect(u.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toContain('host');
          expect(u.searchParams.get('X-Amz-Signature')).toBeTruthy();
        };
        checkUrl(url.url, client, input.id);
        expect(new URL(url.url).searchParams.get('X-Amz-Expires')).toBe('120');
        expect(new URL(url.url).searchParams.get('X-Amz-SignedHeaders')).toContain(
          'x-amz-checksum-sha256',
        );
        await expect(company('other').call('archive_ticket', input)).rejects.toThrow();
        await expect(
          call('archive_ticket', input, { ...owner, can_view_cost: false }),
        ).rejects.toThrow();
        const mock = vi
          .fn()
          .mockResolvedValueOnce(new Response('xyz', { headers: { 'content-length': '3' } }))
          .mockResolvedValueOnce(new Response('abc', { headers: { 'content-length': '3' } }))
          .mockResolvedValueOnce(new Response(''));
        vi.stubGlobal('fetch', mock);
        await expect(call('archive_finish', input)).rejects.toThrow('校验');
        expect((await call('history')).history![0]?.files).toEqual([]);
        await call('archive_finish', input);
        const download = (await call('archive_ticket', input)).ticket!;
        expect(download.headers).toEqual({});
        checkUrl(download.url, client, input.id);
        for (const [value] of mock.mock.calls) checkUrl(value, server, input.id);
        const quote = await call('archive_quote', ref(approved));
        expect(mock.mock.calls[2]?.[1].method).toBe('PUT');
        checkUrl(mock.mock.calls[2]![0], server, quote.file!.id);
        const archived = (await call('archive_ticket', { id: quote.file!.id })).ticket!;
        checkUrl(archived.url, client, quote.file!.id);
        if (dual) {
          for (const bad of [
            '',
            client,
            server.replace('https:', 'http:'),
            server.replace('example-bucket', 'other'),
            server + '?token=bad',
          ]) {
            vi.stubEnv('EVOWORK_S3_INTERNAL_BUCKET_URL', bad);
            await expect(call('archive_ticket', input)).rejects.toMatchObject({ status: 503 });
          }
          expect(mock).toHaveBeenCalledTimes(3);
        }
        expect((await call('history')).history![0]?.files).toHaveLength(2);
        expect(
          (await call('history', {}, { ...owner, can_view_cost: false })).history![0]?.files,
        ).toHaveLength(0);
      } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      }
    },
  );
  it('个别计价仅消耗指定批次，毛利及逾期催办来自实际单据，回测不改历史', async () => {
    const { call, owner, order, read } = company('specific');
    await call('policy', { method: 'specific_id' });
    await call('master', { items: [{ ...item, opening: '2', cost: '1' }] });
    await call('receive', { ...(await order('purchase', '2', '3', '0')), qty: '2' });
    const sale = await order('sale', '1', '5', '0');
    const snapshot = async () => (await call('snapshot', { app: inventory })).data!;
    const batches = (await snapshot()).batches!;
    expect(batches).toHaveLength(2);
    await expect(call('count', { itemId: 'A', counted: '3' })).rejects.toThrow('个别计价盘亏');
    await expect(
      call('count', { itemId: 'A', counted: '1', batches: [batches[0]!.id] }),
    ).rejects.toThrow('核对盘亏');
    const input = { ...sale, qty: '1', due: '2020-01-01' };
    await expect(call('ship', input)).rejects.toThrow('个别计价');
    await expect(call('ship', { ...input, batches: { A: ['999999'] } })).rejects.toThrow(
      '指定批次',
    );
    await call('ship', { ...input, batches: { A: [batches[1]!.id] } });
    expect((await snapshot()).batches!.map((b) => Number(b.qty))).toEqual([2, 1]);
    const period = (await read()).period;
    expect((await call('review', { period })).review!.sales[0]).toMatchObject({
      revenue: '500',
      cost: '300',
      profit: '200',
      rate: '40.00',
    });
    expect((await call('queue')).queue).toContainEqual(
      expect.objectContaining({ action: '应收逾期催办' }),
    );
    const before = await snapshot();
    const proposed = { version: 0, margin: 99, increase: 20, loss: 5, risk: 0 };
    expect((await call('backtest', proposed)).backtest).toMatchObject({
      count: 1,
      changed: 1,
      skipped: 1,
    });
    const configured = { ...owner, authz_version: 8, redlines: { margin: 90, increase: 15 } };
    expect((await call('management', {}, configured)).management!.rules).toMatchObject({
      version: 8,
      floor: '90',
      warn: '15',
      industry: owner.industryCode,
    });
    await expect(call('backtest', proposed, configured)).rejects.toMatchObject({ status: 409 });
    expect(
      (await call('backtest', { ...proposed, version: 8 }, configured)).backtest!.changed,
    ).toBe(0);
    expect(await snapshot()).toEqual(before);
    await expect(
      call('backtest', proposed, { ...owner, roleCode: 'member' }),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await call('backtest', proposed, { ...owner, can_view_cost: false })).backtest!.count,
    ).toBe(0);
  });
  it('自动检查按公司去重，合同归档移出队列，暂停及撤权生效', async () => {
    const { call, owner } = company('inspection');
    await call('contract', { name: '镜架合同', owner: '销售', due: '2020-01-01' });
    const settings = { kind: 'ledger', days: 30, mode: 'week', paused: false, version: 0 };
    await call('inspection_save', settings);
    await Promise.all([
      call('inspection_open'),
      call('inspection_open', {}, { ...owner, userId: 'admin2' }),
    ]);
    const m = (await call('management')).management!;
    expect(m.runs).toHaveLength(1);
    expect(m.runs[0]!.result.items[0]).toContain('镜架合同');
    expect((await company('another').call('management')).management!.runs).toHaveLength(0);
    const id = (await call('queue')).queue![0]!.id.slice('contract:'.length);
    await call('archive_contract', { id });
    expect((await call('queue')).queue).toHaveLength(0);
    await call('inspection_save', { ...settings, version: 1, paused: true });
    await expect(call('inspection_run', { kind: 'ledger' })).rejects.toThrow('暂停');
    await expect(call('inspection_save', settings)).rejects.toMatchObject({ status: 409 });
    expect(
      (await call('management', {}, { ...owner, dataScope: 'self' })).management!.runs,
    ).toEqual([]);
  });
  it('实际组装成本、损耗扣款和已售调整只入账一次', async () => {
    const { call, owner, order, read } = company('reconcile', boss.industryCode);
    const period = (await read()).period;
    await call('start_book', { revision: (await call('journal', { period })).journal!.revision });
    await call('master', {
      items: [
        item,
        { ...item, itemId: 'B', category: '镜片', type: 'material', cost: '1', opening: '20' },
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
    const sale = await order('sale', '10', '12', '0');
    expect(
      (await call('backtest', { version: 0, margin: 18, increase: 5, loss: 25, risk: 5 })).backtest!
        .changed,
    ).toBe(1);
    const made = await call('assemble', {
      ...sale,
      qty: '10',
      actual: { B: '10' },
      reason,
      processor: '外协',
    });
    await call('ship', { ...ref(made), qty: '4' });
    const review = async () => (await call('review', { period })).review!;
    const stock = (await review()).production[0]!.stock;
    const payload = { stock, version: 0, loss: '200', invoice: 'FP1', reason };
    const key = randomUUID();
    await call('subcontract', payload, owner, key);
    await call('subcontract', payload, owner, key);
    await expect(call('subcontract', { ...payload, version: 1 })).rejects.toThrow('已有扣款');
    expect((await review()).subcontract[0]).toMatchObject({
      loss: '200',
      fee: '1000',
      payable: '800',
      balance: '800',
    });
    expect((await review()).sales[0]).toMatchObject({ cost: '1520', profit: '3280' });
    expect((await review()).sales.find((s) => s.dimension === 'work')).toMatchObject({
      order_id: stock,
      cost: '1520',
      profit: '3280',
    });
    const p = {
      period,
      object_type: 'work',
      object_id: stock,
      mode: 'actual',
      inputs: { qty: '1', material: '0', labor: '0', outside: '0', loss: '0', overhead: '2' },
    };
    const preview = (await call('cost_preview', p)).sheet!.amounts;
    expect(preview).toMatchObject({ total: '4000', unit: '4.0000' });
    await call('save_sheet', { ...p, preview });
    expect((await review()).sheets[0]!.amounts).toEqual(preview);
    const plan = {
      ...p,
      object_type: 'sku',
      object_id: 'A',
      mode: 'plan',
      inputs: { ...p.inputs, material: '5', qty: '2', loss: '10' },
    };
    const totals = (await call('cost_preview', plan)).sheet!.amounts;
    expect(totals.total).toBe('1500');
    expect(totals.change).toBe('3.5000');
    await expect(call('save_sheet', { ...p, preview })).rejects.toThrow('重新预览');
    await call('save_sheet', { ...plan, preview: totals });
    const runs = (
      await call('backtest', { version: 0, margin: 18, increase: 5, loss: 25, risk: 0 })
    ).backtest!;
    expect(runs.examples.some((r) => r.after === '测算成本 ¥16.50')).toBe(true);
    await call('inspection_run', { kind: 'audit' });
    expect((await call('management')).management!.runs[0]!.result.items).toHaveLength(2);
    await call('archive_sheet', { id: (await review()).sheets[0]!.id });
    expect((await call('queue')).queue!.filter((r) => r.action === '成本待核')).toHaveLength(1);
    await expect(call('review', { period }, { ...owner, dataScope: 'self' })).rejects.toMatchObject(
      { status: 403 },
    );
  });
  it('F2 期初校验、出入库、收款、退货、试算与关账', async () => {
    const { call, read, order, owner } = company('journal');
    const period = (await read()).period,
      journal = async () => (await call('journal', { period })).journal!;
    const first = await journal();
    await call('master', { items: [{ ...item, opening: '2', cost: '1' }] });
    await expect(call('start_book', { revision: first.revision })).rejects.toThrow('期初余额');
    await call('start_book', { revision: (await journal()).revision });
    await call('account', { account: '银行', opening: '300' });
    await call('receive', { ...(await order('purchase', '3', '1.13')), qty: '3' });
    await call('ship', { ...(await order('sale', '2', '2.26')), qty: '2' });
    const bill = (await read()).bills.find((r) => r.kind === 'customer')!;
    await call('pay', {
      account: '银行',
      partner: '商场',
      kind: 'customer',
      amount: '452',
      allocations: [{ id: bill.id, amount: '452' }],
    });
    await call('return_goods', {
      original: (await read()).postings.find((r) => r.kind === 'sale_out')!.stock,
      qty: '1',
      reason,
    });
    await expect(
      call('voucher', {
        summary: '检查',
        lines: [
          { code: '1002', fen: '10' },
          { code: '6001', fen: '-9' },
        ],
      }),
    ).rejects.toThrow('借贷不平');
    await expect(call('journal', { period }, { ...owner, can_view_cost: false })).rejects.toThrow();
    const data = await journal();
    expect(data.trial.find((a) => a.code === '1405')?.balance).toBe('400');
    expect(data.statements[1]?.rows.at(-1)).toEqual(['净利润', '1.00']);
    expect(data.statements[2]?.rows.at(-1)).toEqual(['期末资金', '7.52']);
    await call('close', { period });
    const closed = await journal();
    expect(closed.entries.every((e) => e.status === 'closed')).toBe(true);
    expect(closed.statements[1]).toEqual(data.statements[1]);
    expect(closed.trial.find((a) => a.code === '4103')?.balance).toBe('-100');
    expect(closed.trial.find((a) => a.code === '6001')?.balance).toBe('0');
  });
  it('凭证在数据库提交时校验平衡、禁止追加过账分录及跨企业访问', async () => {
    const { read, call } = company('invariants');
    const period = (await read()).period;
    await call('start_book', { revision: (await call('journal', { period })).journal!.revision });
    await call('voucher_draft', {
      summary: '测试',
      lines: [
        { code: '1002', fen: '100' },
        { code: '4104', fen: '-100' },
      ],
    });
    const draft = (await call('journal', { period })).journal!;
    expect(draft.entries).toHaveLength(0);
    await expect(call('close', { period })).rejects.toThrow('草稿');
    const id = draft.drafts[0]!.id;
    await call('post_draft', { id });
    await expect(call('post_draft', { id })).rejects.toThrow('草稿已处理');
    const db = await pool.connect();
    try {
      await db.query("begin; set local app.tenant_id='invariants'");
      await db.query(
        "insert into biz_vouchers(voucher_no,voucher_date,fiscal_period,summary,posted_by,kind) values('incomplete',to_date($1||'-01','YYYY-MM-DD'),$1,'test','actor','manual')",
        [period],
      );
      await expect(db.query('commit')).rejects.toThrow('unbalanced voucher');
      await db.query("begin; set local app.tenant_id='invariants'");
      await expect(
        db.query(
          "insert into biz_voucher_lines(voucher_no,line_no,account_code,debit_fen,credit_fen,aux) select voucher_no,3,'1002',1,0,'{}' from biz_vouchers",
        ),
      ).rejects.toThrow('posted voucher');
      await db.query('rollback');
      await db.query("begin; set local app.tenant_id='other'");
      expect((await db.query('select from biz_vouchers')).rowCount).toBe(0);
      expect((await db.query('select from biz_voucher_lines')).rowCount).toBe(0);
    } finally {
      await db.query('rollback');
      db.release();
    }
  });
  it('交接验证授权、保留发起人并支持跨管理者重试', async () => {
    const { call, order, owner } = company('handover');
    await call('master', { items: [item] });
    const d = await order('purchase', '1', '1');
    const id = randomUUID(),
      a = {
        ...owner,
        transfers: [{ id, previous_id: 'employee', next_id: 'replacement', department_id: null }],
      };
    await expect(call('handover', { transfer: id }, owner, id)).rejects.toThrow();
    await call('handover', { transfer: id }, a, id);
    await call('handover', { transfer: id }, { ...a, userId: 'other' }, id);
    expect((await call('work')).work).toContainEqual(
      expect.objectContaining({
        id: d.id,
        owner_user_id: 'replacement',
        initiator_user_id: 'employee',
        source: 'collab',
      }),
    );
    await expect(call('work', {}, { ...owner, roleCode: 'member' })).rejects.toThrow();
  });
  it('月末加权原料只调对应工单，个别计价成品的期初批次不分摊', async () => {
    const { order, read, call } = company('specific-period', boss.industryCode);
    await call('policy', { method: 'period_weighted_avg', category: '原料' });
    await call('policy', { method: 'specific_id', category: '成品' });
    await call('master', {
      items: [
        { ...item, opening: '1', cost: '10' },
        { ...item, itemId: 'B', category: '原料', type: 'material', opening: '10', cost: '1' },
      ],
      boms: [
        {
          itemId: 'A',
          baseQty: '1',
          inhouse: '0',
          outside: '0',
          lines: [{ itemId: 'B', qtyPerBase: '1' }],
        },
      ],
    });
    const period = (await read()).period;
    await call('start_book', { revision: (await call('journal', { period })).journal!.revision });
    const assembly = await call('assemble', { ...(await order('sale', '6', '20', '0')), qty: '5' });
    const draft = await call('draft', {
      draft: { kind: 'purchase', itemId: 'B', qty: '10', price: '3', partner: '厂家', taxPct: '0' },
    });
    const submitted = await call('submit', ref(draft));
    const approved = submitted;
    expect(
      (await call('snapshot', { app: purchase })).data!.docs.find(
        (d) => d.id === approved.recordId,
      ),
    ).toMatchObject({ direct: true, status: 'approved' });
    await call('receive', { ...ref(await call('confirm', ref(approved))), qty: '10' });
    const batches = (await call('snapshot', { app: inventory })).data!.batches!;
    await call('ship', { ...ref(assembly), qty: '2', batches: { A: [batches[1]!.id] } });
    await call('close', { period });
    const db = await pool.connect();
    try {
      await db.query('begin');
      await db.query("select set_config('app.tenant_id','specific-period',true)");
      const amounts = await db.query(
        "select remaining_cost_fen from biz_inventory_cost_layers where item_id='A' order by id",
      );
      expect(amounts.rows.map((r) => r.remaining_cost_fen)).toEqual(['1000', '600']);
    } finally {
      await db.query('rollback');
      db.release();
    }
  });
  it('月末一次加权在本月最后入库后重算销售成本与结存，并同步总账', async () => {
    const { order, call, read } = company('period-weighted');
    await call('policy', { method: 'period_weighted_avg' });
    await call('master', { items: [{ ...item, opening: '10', cost: '2' }] });
    const period = (await read()).period;
    const journal = async () => (await call('journal', { period })).journal!;
    await call('start_book', { revision: (await journal()).revision });
    await call('ship', { ...(await order('sale', '5', '8', '0')), qty: '5' });
    await call('receive', { ...(await order('purchase', '10', '4', '0')), qty: '10' });
    expect((await journal()).trial.find((a) => a.code === '1405')?.balance).toBe('5000');
    await call('close', { period });
    const closed = await journal();
    expect(closed.trial.find((a) => a.code === '1405')?.balance).toBe('4500');
    expect(closed.statements[1]?.rows.at(-1)).toEqual(['净利润', '25.00']);
    expect((await read()).reports[0]?.rows).toContainEqual(['销售成本', '15.00']);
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
    const period = (await read()).period;
    const journal = async () => (await call('journal', { period })).journal!;
    await call('start_book', { revision: (await journal()).revision });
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
    const ledger = await journal();
    expect(ledger.trial.find((a) => a.code === '2202')?.balance).toBe('-1500');
    expect(ledger.trial.find((a) => a.code === '1405')?.balance).toBe('3000');
    expect(ledger.statements[1]?.rows.at(-1)).toEqual(['净利润', '20.00']);
  });
});

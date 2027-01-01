import { expect, it, vi } from 'vitest';
import { defaults, finance } from '@evowork/industrial-runtime';
import { configure } from '../src/layers.js';
import type { Context } from '../src/domain.js';

function makeContext(query: Context['db']['query']): Context {
  return {
    events: [],
    period: '2027-01',
    db: { query } as unknown as Context['db'],
    a: {
      tenantId: 't1',
      userId: 'fin-1',
      industryCode: 'industry.eyewear-mfg',
      companyStatus: 'active',
      licenseExpiresAt: null,
      memberStatus: 'active',
      roleCode: 'boss',
      departmentId: null,
      departmentIds: [],
      leadDepartmentIds: [],
      dataScope: 'all',
      grantedApps: [{ appId: finance, level: 'operate' }],
      can_view_cost: true,
      allow_cost_to_model: false,
    },
    source: 'ui',
    cost: true,
    readonly: false,
    rules: defaults,
    items: [],
  };
}

it('跨年切换计价方法时自动将上年末余量成本层合并为新年度年初层，本年已锁则拒绝 409', async () => {
  const executed: string[] = [];
  const query = vi.fn(async (sql: string) => {
    executed.push(sql);
    if (sql.includes('insert into biz_costing_policies')) return { rowCount: 1, rows: [] };
    if (sql.includes('select distinct item_category'))
      return { rowCount: 1, rows: [{ item_category: '镜片' }] };
    if (sql.includes('select 1 from biz_costing_policies')) return { rowCount: 0, rows: [] };
    if (sql.includes('select costing_method from biz_costing_policies'))
      return { rowCount: 1, rows: [{ costing_method: 'moving_weighted_avg' }] };
    return { rowCount: 1, rows: [] };
  }) as unknown as Context['db']['query'];

  await configure(makeContext(query), '', 'fifo');
  // 断言执行了把 2027-01-01 UTC 之前的结存层归零并汇总为新年初层的 SQL
  expect(
    executed.some(
      (sql) =>
        sql.includes('biz_inventory_cost_layers') &&
        sql.includes('sum(remaining_qty)') &&
        sql.includes('sum(remaining_cost_fen)'),
    ),
  ).toBe(true);

  // 本年度已锁定（locked_at is not null 导致 rowCount = 0）时返回 409
  const lockedQuery = vi.fn(async () => ({
    rowCount: 0,
    rows: [],
  })) as unknown as Context['db']['query'];
  await expect(configure(makeContext(lockedQuery), '', 'fifo')).rejects.toMatchObject({
    status: 409,
  });
});

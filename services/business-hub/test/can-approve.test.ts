import { expect, it } from 'vitest';
import { canApprove, type Auth, type Context, type Document } from '../src/domain.js';
import { defaults, finance, inventory, purchase, sales } from '@evowork/industrial-runtime';

function makeContext(overrides: Partial<Auth>): Context {
  const a: Auth = {
    tenantId: 't1',
    userId: 'approver-1',
    industryCode: 'industry.eyewear-mfg',
    companyStatus: 'active',
    licenseExpiresAt: null,
    memberStatus: 'active',
    roleCode: 'boss',
    departmentId: 'd-sales',
    departmentIds: ['d-sales'],
    leadDepartmentIds: [],
    dataScope: 'all',
    grantedApps: [
      { appId: sales, level: 'operate' },
      { appId: inventory, level: 'operate' },
      { appId: purchase, level: 'operate' },
      { appId: finance, level: 'operate' },
    ],
    can_view_cost: true,
    allow_cost_to_model: false,
    ...overrides,
  };
  return {
    events: [],
    period: '2027-01',
    db: {} as Context['db'],
    a,
    source: 'ui',
    cost: true,
    readonly: false,
    rules: defaults,
    items: [],
  };
}

function makeDoc(overrides: Partial<Document> = {}): Document {
  return {
    id: 'doc-1',
    source: 'ui',
    origin_user_id: 'author-1',
    department_id: 'd-sales',
    kind: 'quote',
    status: 'pending_approval',
    content_digest: 'abc',
    content_version: 1,
    row_version: 1,
    approval_digest: null,
    fulfilled: '0',
    parent_id: null,
    snapshot: {
      draft: { kind: 'quote', itemId: 'A01', partner: '甲', qty: '10', price: '20', taxPct: '0' },
      rules: defaults,
      needsApproval: true,
    },
    ...overrides,
  };
}

it('boss 可审批他人单据，禁止自批或审批自己提交的版本', () => {
  const boss = makeContext({ roleCode: 'boss', userId: 'boss-1' });
  expect(canApprove(boss, makeDoc())).toBe(true);
  expect(canApprove(boss, makeDoc({ origin_user_id: 'boss-1' }))).toBe(false);
  expect(canApprove(boss, makeDoc({ submitted_by: 'boss-1' }))).toBe(false);
});

it('dept_lead 仅可审批所负责部门且具备操作权的单据', () => {
  const lead = makeContext({
    roleCode: 'dept_lead',
    userId: 'lead-1',
    leadDepartmentIds: ['d-sales'],
    grantedApps: [{ appId: sales, level: 'operate' }],
  });
  expect(canApprove(lead, makeDoc({ department_id: 'd-sales', kind: 'quote' }))).toBe(true);
  expect(canApprove(lead, makeDoc({ department_id: 'd-other', kind: 'quote' }))).toBe(false);
  expect(canApprove(lead, makeDoc({ department_id: null, kind: 'quote' }))).toBe(false);
  expect(canApprove(lead, makeDoc({ department_id: 'd-sales', kind: 'purchase' }))).toBe(false);
});

it('finance 角色凭借应用查看权 + 财务操作权可审批业务红线单据', () => {
  const fin = makeContext({
    roleCode: 'finance',
    userId: 'fin-1',
    grantedApps: [
      { appId: sales, level: 'view' },
      { appId: purchase, level: 'view' },
      { appId: finance, level: 'operate' },
    ],
  });
  expect(canApprove(fin, makeDoc({ kind: 'quote' }))).toBe(true);
  expect(canApprove(fin, makeDoc({ kind: 'purchase' }))).toBe(true);
  expect(canApprove(fin, makeDoc({ kind: 'stocktake' }))).toBe(false);

  const finViewOnly = makeContext({
    roleCode: 'finance',
    userId: 'fin-2',
    grantedApps: [
      { appId: sales, level: 'view' },
      { appId: finance, level: 'view' },
    ],
  });
  expect(canApprove(finViewOnly, makeDoc({ kind: 'quote' }))).toBe(false);
});

it('普通成员与管理员角色不可审批业务单据', () => {
  expect(canApprove(makeContext({ roleCode: 'member' }), makeDoc())).toBe(false);
  expect(canApprove(makeContext({ roleCode: 'admin' }), makeDoc())).toBe(false);
});

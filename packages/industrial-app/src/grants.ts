export type AccessLevel = 'none' | 'view' | 'operate';

export function evaluateAppGrant(input: {
  readonly appId: string;
  readonly entitledApps: ReadonlySet<string>;
  readonly positionTemplate: ReadonlyMap<string, 'view' | 'operate'>;
  readonly deptGrant?: 'view' | 'operate' | 'deny' | undefined;
  readonly userOverride?: 'view' | 'operate' | 'deny' | undefined;
}): {
  readonly level: AccessLevel;
  readonly reason: 'granted' | 'not_entitled' | 'denied_by_grant';
} {
  // 第一道硬门禁：公司未购买/未开通权益，任何个人例外均不可越权
  if (!input.entitledApps.has(input.appId)) {
    return { level: 'none', reason: 'not_entitled' };
  }
  // 第二道继承门禁：个人例外 ?? 部门规则 ?? 岗位模板
  const effective =
    input.userOverride ?? input.deptGrant ?? input.positionTemplate.get(input.appId) ?? 'deny';
  return effective === 'deny'
    ? { level: 'none', reason: 'denied_by_grant' }
    : { level: effective, reason: 'granted' };
}

export const PSI_APPS = [
  'psi.sales-quote',
  'psi.inventory',
  'psi.purchase',
  'psi.finance',
] as const;
export function expandLicenses(ids: readonly string[]): ReadonlySet<string> {
  return new Set(
    ids.flatMap((id) =>
      id === 'pack.psi-core' ? [...PSI_APPS] : id.startsWith('pack.') ? [] : [id],
    ),
  );
}
const templates = {
  sales: ['operate', 'view', 'none', 'none', true],
  buyer: ['none', 'view', 'operate', 'none', true],
  warehouse: ['none', 'operate', 'view', 'none', false],
  finance: ['view', 'view', 'view', 'operate', true],
  boss: ['operate', 'operate', 'operate', 'operate', true],
  general: ['none', 'none', 'none', 'none', false],
} as const;
export function positionDefaults(position: keyof typeof templates) {
  const [sales, inventory, purchase, finance, canViewCost] = templates[position];
  const levels = [sales, inventory, purchase, finance] as const;
  const positionTemplate = new Map<string, 'view' | 'operate'>();
  PSI_APPS.forEach((app, i) => {
    const level = levels[i];
    if (level && level !== 'none') positionTemplate.set(app, level);
  });
  return { positionTemplate, canViewCost };
}

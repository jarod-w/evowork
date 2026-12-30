/** 30 §5.1。令牌声明只决定入口和当前空间，业务授权必须实时查询。 */
export const ROLES = ['member', 'admin', 'boss', 'finance', 'dept_lead'] as const;
export type Role = (typeof ROLES)[number];
export const DATA_SCOPES = ['self', 'workshop', 'org', 'all'] as const;
export type DataScope = (typeof DATA_SCOPES)[number];
export const OPS_ROLES = ['super_ops', 'sales_ops', 'finance_ops', 'support_ops'] as const;
export const QUOTA_CLASSES = ['default'] as const;
export type QuotaClass = (typeof QUOTA_CLASSES)[number] | (string & {});
export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;
export const CLOCK_SKEW_SEC = 60;

export const ACCESS_CLAIM_KEYS = [
  'aud',
  'sub',
  'tenant_id',
  'exp',
  'iat',
  'scope',
  'quotaClass',
  'deviceId',
  'role',
  'position',
  'data_scope',
] as const;
export type AccessClaimKey = (typeof ACCESS_CLAIM_KEYS)[number];

interface BaseClaims {
  readonly sub: string;
  readonly exp: number;
  readonly iat: number;
  readonly scope: string;
}
export interface OpsClaims extends BaseClaims {
  readonly aud: 'evowork-ops';
  readonly role: (typeof OPS_ROLES)[number];
}
export interface AccessClaims extends BaseClaims {
  readonly aud: 'evowork-enterprise' | 'evowork-personal';
  /** 服务内沿用 tenant，JWT 中唯一的租户键是 tenant_id。 */
  readonly tenant: string;
  readonly quotaClass: QuotaClass;
  readonly deviceId: string;
  readonly role: Role;
  readonly position: string;
  readonly data_scope: DataScope;
}
export function isRole(value: string): value is Role {
  return ROLES.some((role) => role === value);
}
export function isDataScope(value: unknown): value is DataScope {
  return DATA_SCOPES.some((scope) => scope === value);
}
function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_:.@-]{1,128}$/.test(value);
}
function base(rec: Record<string, unknown>): BaseClaims | undefined {
  const { sub, exp, iat, scope } = rec;
  if (
    !isId(sub) ||
    typeof exp !== 'number' ||
    typeof iat !== 'number' ||
    !Number.isSafeInteger(exp) ||
    !Number.isSafeInteger(iat) ||
    iat <= 0 ||
    exp <= iat ||
    typeof scope !== 'string' ||
    scope.length > 64 ||
    !/^[a-zA-Z][\w./:-]*( [a-zA-Z][\w./:-]*)*$/.test(scope)
  )
    return;
  return { sub, iat, exp, scope };
}
export function parseOpsClaims(input: unknown): OpsClaims | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const rec = input as Record<string, unknown>;
  const data = base(rec);
  const role = OPS_ROLES.find((r) => r === rec.role);
  if (
    !data ||
    !role ||
    rec.aud !== 'evowork-ops' ||
    data.scope !== 'ops' ||
    'tenant_id' in rec ||
    'tenant' in rec
  )
    return;
  return { ...data, aud: rec.aud, role };
}
export function parseAccessClaims(input: unknown): AccessClaims | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const rec = input as Record<string, unknown>;
  const data = base(rec);
  const { aud, tenant_id: tenant, quotaClass, deviceId, role, position, data_scope } = rec;
  if (
    !data ||
    'tenant' in rec ||
    !isId(tenant) ||
    !isId(deviceId) ||
    !isId(quotaClass) ||
    !isId(position) ||
    typeof role !== 'string' ||
    !isRole(role) ||
    !isDataScope(data_scope) ||
    (aud !== 'evowork-enterprise' && aud !== 'evowork-personal')
  )
    return;
  if (aud === 'evowork-personal' && (role !== 'member' || data_scope !== 'self')) return;
  if (aud === 'evowork-enterprise' && tenant === 'none') return;
  return { ...data, aud, tenant, quotaClass, deviceId, role, position, data_scope };
}

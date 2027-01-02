import { restriction } from '@evowork/sensitive';
import { z } from 'zod';
import { evaluateAppGrant, expandLicenses, PSI_APPS } from '@evowork/industrial-app';
import { signPolicyPack, type PolicyPackIndustrialExt } from '@evowork/account';
import { check, digest, id, position, type Db, type Context } from './db.js';

export const app = z.enum(PSI_APPS);
const labels = ['销售报价', '库存管理', '采购管理', '财务管理'];
export async function effective(db: Db, t: string, user?: string) {
  const entitledApps = expandLicenses(
    (
      await db.query(
        "SELECT pack_or_app_id FROM tenant_app_licenses WHERE tenant_id=$1 AND status='active' AND (expires_at IS NULL OR expires_at>now())",
        [t],
      )
    ).rows.map((r) => r.pack_or_app_id),
  );
  const members = (
    await db.query(
      `SELECT m.*,coalesce(u.phone_mask,left(u.email,1)||'***@'||split_part(u.email,'@',2)) email,
 (select json_build_object('id',i.id,'channel',i.channel,'state',i.state,'delivery',v.state,'first',i.first_admin)
 from invitations i left join sms_deliveries v on v.invitation_id=i.id and v.generation=i.generation where i.tenant_id=m.tenant_id and i.user_id=m.user_id order by i.created_at desc limit 1) invitation,d.name department,coalesce((select credits_used from credit_user_monthly where tenant_id=m.tenant_id and user_id=m.user_id and period_month=to_char(now() at time zone 'UTC','YYYY-MM')),0) month_used FROM memberships m JOIN users u ON u.id=m.user_id LEFT JOIN departments d ON d.id=m.department_id
 WHERE m.tenant_id=$1 AND ($2::text IS NULL OR m.user_id=$2) ORDER BY m.user_id`,
      [t, user],
    )
  ).rows;
  const templates = (await db.query('SELECT * FROM position_app_templates WHERE tenant_id=$1', [t]))
    .rows;
  const grants = (await db.query('SELECT * FROM app_grants WHERE tenant_id=$1', [t])).rows;
  const rules = new Map(
    grants.map((g) => [[g.scope_type, g.scope_id, g.app_id].join(':'), g.effect]),
  );
  return {
    entitledApps: [...entitledApps],
    members: members.map((m) => {
      const positionTemplate = new Map<string, 'operate' | 'view'>(
        templates
          .filter((r) => r.position_code === m.position_code)
          .map((r) => [r.app_id, r.access_level]),
      );
      const apps = PSI_APPS.map((appId, i) => ({
        appId,
        appName: labels[i],
        ...evaluateAppGrant({
          appId,
          entitledApps,
          positionTemplate,
          deptGrant: rules.get('department:' + m.department_id + ':' + appId),
          userOverride: rules.get('user:' + m.user_id + ':' + appId),
        }),
      }));
      return {
        ...(m as {
          can_view_cost: boolean;
          email: string;
          member_name?: string;
          department: string | null;
        }),
        userId: String(m.user_id),
        apps,
      };
    }),
  };
}
export async function authorization(db: Db, t: string, u: string) {
  const row = (
    await db.query(
      `SELECT x.settings,x.matrix_version,pf.managed_hooks,pf.block_sharing,t.redlines,t.industry_code,t.name,t.status company_status,t.license_expires_at,t.authz_version,t.sensitive_enabled,m.*,p.single_task_credit_cap,p.allow_cost_to_model
 FROM memberships m JOIN tenants t ON t.id=m.tenant_id JOIN tenant_budget_policies p ON p.tenant_id=t.id left join data_policy_matrix x on x.tenant_id=t.id cross join platform_config pf WHERE t.id=$1 AND user_id=$2`,
      [t, u],
    )
  ).rows[0];
  check(row, 404, '未找到成员');
  const { entitledApps, members } = await effective(db, t, u);
  const active =
    row.activated &&
    row.seat_assigned &&
    row.status === 'active' &&
    row.company_status !== 'suspended';
  const depts = (
    await db.query(
      `WITH RECURSIVE tree AS (SELECT id FROM departments WHERE tenant_id=$1 AND id=$2
 UNION SELECT d.id FROM departments d JOIN tree ON tree.id=d.parent_id WHERE d.tenant_id=$1)
 SELECT id,lead_user_id,($3='all' OR ($3='org' AND id IN(SELECT id FROM tree)) OR ($3='workshop' AND id=$2 AND dept_type='workshop')) within_scope FROM departments WHERE tenant_id=$1`,
      [t, row.department_id, row.data_scope],
    )
  ).rows;
  const grantedApps = active
    ? members[0]!.apps.flatMap(({ appId, level }) => (level === 'none' ? [] : [{ appId, level }]))
    : [];
  const departmentIds = active ? depts.filter((d) => d.within_scope).map((d) => d.id) : [];
  const leadDepartmentIds = active
    ? depts.filter((d) => d.lead_user_id === u).map((d) => d.id)
    : [];
  // 只绑定实际可见范围，避免预算审批等无关的租户版本变更使对话失效。
  const businessHistoryKey = digest(
    JSON.stringify([
      t,
      u,
      active,
      row.role,
      row.position_code,
      row.data_scope,
      row.department_id,
      [...departmentIds].sort(),
      [...leadDepartmentIds].sort(),
      grantedApps.map(({ appId, level }) => [appId, level]).sort(),
      row.can_view_cost,
      row.allow_cost_to_model,
      row.matrix_version,
    ]),
  );
  return {
    businessHistoryKey,
    tenantId: t,
    userId: u,
    companyName: row.name,
    departmentId: row.department_id,
    industryCode: row.industry_code,
    redlines: row.redlines,
    companyStatus: row.company_status,
    licenseExpiresAt: row.license_expires_at,
    memberStatus: active ? 'active' : 'disabled',
    roleCode: row.role,
    positionCode: row.position_code,
    dataScope: row.data_scope,
    entitledApps,
    grantedApps,
    can_view_cost: active && row.can_view_cost,
    sensitiveEnabled: Boolean(row.sensitive_enabled),
    matrixVersion: row.matrix_version ?? 0,
    managedHooks: row.managed_hooks,
    blockSharing: row.block_sharing || !!(row.settings && !row.settings.switches.send),
    exportCost: !row.settings || !!row.settings.switches.export,
    allow_cost_to_model:
      active && row.allow_cost_to_model && (!row.settings || restriction(row.settings, 3, 0) === 0),
    departmentIds,
    leadDepartmentIds,
    authz_version: row.authz_version,
    taskCreditLimit:
      row.single_task_credit_cap === null
        ? Number.MAX_SAFE_INTEGER
        : Number(row.single_task_credit_cap),
  };
}
export async function policy(db: Db, ctx: Context, t: string, u: string) {
  const a = await authorization(db, t, u);
  const industrial: PolicyPackIndustrialExt = {
    roleCode: a.roleCode,
    positionCode: a.positionCode,
    dataScope: a.dataScope,
    entitledApps: a.entitledApps,
    grantedApps: a.grantedApps,
    canViewCost: a.can_view_cost,
    taskCreditLimit: a.taskCreditLimit,
    dataMatrixVersion: a.matrixVersion,
    businessHubUrl: ctx.businessHubUrl,
    allowCostToModel: a.allow_cost_to_model,
    showAllGeneralTools: true,
  };
  const issuedAt = Math.floor(Date.now() / 1000);
  return signPolicyPack(
    ctx.keys.privatePem,
    {
      schemaVer: 2,
      industrial,
      tenant: t,
      issuedAt,
      expiresAt: issuedAt + 3600,
      graceUntil: issuedAt + 86400,
      models: { disabled: [], allowCustom: false },
      allowManagedHooksOnly: a.managedHooks,
      disableShare: a.blockSharing,
      disableSlots: false,
      forceAudit: false,
      disabledProfiles: [],
      sensitive: {
        enabled: a.sensitiveEnabled,
        executionMode: 'cloud',
        policyVersion: a.matrixVersion,
      },
    },
    ctx.keys.kid,
    { secretKeyB64: ctx.pqcKeys.secretKeyB64, kid: ctx.pqcKeys.kid },
  );
}
const grant = z.object({
  scope: z.enum(['position', 'department', 'user']),
  target: z.string(),
  appId: app,
  level: z.enum(['deny', 'view', 'operate', 'inherit']),
  canViewCost: z.boolean().optional(),
});
export async function setGrant(db: Db, t: string, u: string, p: z.infer<typeof grant>) {
  const { scope, target, appId, level } = p;
  if (scope === 'position') {
    position.parse(target);
    await db.query(
      'DELETE FROM position_app_templates WHERE tenant_id=$1 AND position_code=$2 AND app_id=$3',
      [t, target, appId],
    );
    if (level === 'operate' || level === 'view')
      await db.query('INSERT INTO position_app_templates VALUES($1,$2,$3,$4)', [
        t,
        target,
        appId,
        level,
      ]);
    return;
  }
  check(
    (
      await db.query(
        scope === 'department'
          ? 'SELECT 1 FROM departments WHERE tenant_id=$1 AND id=$2'
          : 'SELECT 1 FROM memberships WHERE tenant_id=$1 AND user_id=$2',
        [t, target],
      )
    ).rowCount,
    404,
    '授权对象不存在',
  );
  if (scope === 'user' && p.canViewCost !== undefined)
    await db.query('UPDATE memberships SET can_view_cost=$3 WHERE tenant_id=$1 AND user_id=$2', [
      t,
      target,
      p.canViewCost,
    ]);
  if (level === 'inherit')
    await db.query(
      'DELETE FROM app_grants WHERE tenant_id=$1 AND scope_type=$2 AND scope_id=$3 AND app_id=$4',
      [t, scope, target, appId],
    );
  else
    await db.query(
      `INSERT INTO app_grants(id,tenant_id,scope_type,scope_id,app_id,effect,updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7)
 ON CONFLICT(tenant_id,scope_type,scope_id,app_id) DO UPDATE SET effect=excluded.effect,updated_by=excluded.updated_by,updated_at=now()`,
      [id(), t, scope, target, appId, level, u],
    );
}
export async function change(
  db: Db,
  t: string,
  u: string,
  version: number,
  body: unknown,
  preview: boolean,
) {
  const { revision, ...p } = grant
    .extend({ additional: z.array(app).max(3).optional(), revision: z.string().optional() })
    .parse(body);
  const before = await effective(db, t);
  const selected = new Set([p.appId, ...(p.additional ?? [])]);
  check(
    [...selected].every((k) => before.entitledApps.includes(k)),
    409,
    '该应用尚未开通',
  );
  await db.query('SAVEPOINT preview');
  for (const appId of selected) await setGrant(db, t, u, { ...p, appId });
  const after = await effective(db, t);
  const changes = after.members.flatMap((m, i) =>
    m.apps.flatMap(({ appId, appName, level }, j) => {
      const old = before.members[i]!;
      const prev = old.apps[j]!.level;
      if (prev === level && old.can_view_cost === m.can_view_cost) return [];
      return [
        {
          appId,
          appName,
          memberId: m.userId,
          name: m.member_name ? m.member_name + ' · ' + m.email : m.email,
          department: m.department ?? '未分配',
          before: { level: prev, canViewCost: old.can_view_cost },
          after: { level, canViewCost: m.can_view_cost },
        },
      ];
    }),
  );
  const stamp = digest(JSON.stringify([t, u, version, p, changes]));
  if (preview) await db.query('ROLLBACK TO preview');
  else check(revision === stamp, 409, '授权已变化，请重新预览');
  return { changes, revision: stamp };
}

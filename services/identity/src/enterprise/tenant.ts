import { destination, once, issue, manageInvitation, expireInvites } from './invitations.js';
import { privileged, sensitive, sensitiveCode } from './sms.js';
import { createDefaultSensitivePolicy, parseSensitivePolicyConfig } from '@evowork/sensitive';
import { decryptSecret, encryptSecret } from '../secret-box.js';
import { z } from 'zod';
import { DATA_SCOPES, ROLES } from '@evowork/account';
import { positionDefaults } from '@evowork/industrial-app';
import {
  amount,
  bump,
  check,
  checkSeats,
  id,
  lockCompany,
  month,
  name,
  position,
  type Db,
  type Context,
} from './db.js';
import { currentMember } from './auth.js';
import { governance } from './governance.js';
import { app, authorization, change, effective, policy, setGrant } from './grants.js';
import { requestCap, decideCap } from './credits.js';

const member = z.object({
  memberName: z.string().trim().max(60).optional(),
  departmentId: z.uuid().nullable(),
  role: z.enum(ROLES),
  position,
  seat: z.boolean(),
  dataScope: z.enum(DATA_SCOPES),
  monthlyCap: amount.nullable(),
  status: z.enum(['active', 'disabled']),
});
async function editMember(
  db: Db,
  ctx: Context,
  t: string,
  u: string,
  target: string | undefined,
  body: unknown,
) {
  const m = member.parse(body);
  if (target)
    check(
      !(
        await db.query(
          'select 1 from handovers where tenant_id=$1 and $2 in(previous_id,next_id) and completed_at is null',
          [t, target],
        )
      ).rowCount,
      409,
      '请先完成待处理交接',
    );
  check(target !== u, 409, '不能修改自己的管理权限或席位');
  if (m.departmentId)
    check(
      (
        await db.query('SELECT id FROM departments WHERE tenant_id=$1 AND id=$2', [
          t,
          m.departmentId,
        ])
      ).rowCount,
    );
  const cost = positionDefaults(m.position).canViewCost;
  const fields = [
    t,
    target,
    m.departmentId,
    m.role,
    m.position,
    m.seat && m.status === 'active',
    m.dataScope,
    m.monthlyCap,
    m.status,
    cost,
    m.memberName || null,
  ];
  if (!target) {
    const input = member.extend(destination).parse(body);
    check(
      m.status === 'active' && m.seat && (!input.phone || m.memberName),
      400,
      '请填写邀请姓名并启用成员与席位',
    );
    return once(db, ctx, 'member:' + t + ':' + u, input, async () => {
      if (privileged(m.role)) await sensitive(db, ctx, u, t, 'members', body);
      await expireInvites(db, t);
      const pending = await issue(db, ctx, t, input);
      check(pending);
      fields[1] = pending.userId;
      const inserted = await db.query(
        'INSERT INTO memberships(tenant_id,user_id,department_id,role,position_code,seat_assigned,data_scope,monthly_credit_cap,status,can_view_cost,member_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(tenant_id,user_id) DO UPDATE SET department_id=$3,role=$4,position_code=$5,seat_assigned=$6,data_scope=$7,monthly_credit_cap=$8,status=$9,can_view_cost=$10,member_name=$11 WHERE NOT memberships.activated RETURNING user_id',
        fields,
      );
      check(inserted.rowCount, 409, '成员已加入企业');
      await checkSeats(db, t);
      await bump(db, t);
      return { id: t, invitationId: pending.invitationId };
    });
  } else {
    const existing = (
      await db.query(
        'select role,status,seat_assigned,activated from memberships where tenant_id=$1 and user_id=$2',
        [t, target],
      )
    ).rows[0];
    check(existing, 404, '成员不存在');
    if (!existing.activated && m.seat)
      check(
        (
          await db.query(
            "select 1 from invitations where tenant_id=$1 and user_id=$2 and state='pending' and expires_at>now()",
            [t, target],
          )
        ).rowCount,
        409,
        '请重新邀请该成员',
      );
    if (
      (privileged(existing.role) || privileged(m.role)) &&
      (existing.role !== m.role ||
        m.status !== existing.status ||
        m.seat !== existing.seat_assigned)
    )
      await sensitive(db, ctx, u, t, 'members/' + target, body);
    if (existing.role !== m.role || m.status !== 'active' || !m.seat)
      await db.query('delete from devices where tenant_id=$1 and user_id=$2', [t, target]);
    check(
      (
        await db.query(
          `UPDATE memberships SET department_id=$3,role=$4,position_code=$5,seat_assigned=$6,data_scope=$7,monthly_credit_cap=$8,status=$9,
 member_name=CASE WHEN $12 THEN $11 ELSE member_name END,can_view_cost=CASE WHEN position_code<>$5 THEN $10 ELSE can_view_cost END WHERE tenant_id=$1 AND user_id=$2`,
          [...fields, m.memberName !== undefined],
        )
      ).rowCount,
      404,
      '成员不存在',
    );
    if (!fields[5])
      await db.query('DELETE FROM devices WHERE tenant_id=$1 AND user_id=$2', [t, target]);
    await checkSeats(db, t);
  }
}
async function department(
  db: Db,
  t: string,
  method: string,
  target: string | undefined,
  body: unknown,
) {
  if (method === 'DELETE' && target) {
    check(
      (await db.query('DELETE FROM departments WHERE id=$1 AND tenant_id=$2', [target, t]))
        .rowCount,
      404,
      '部门不存在',
    );
    await db.query(
      "DELETE FROM app_grants WHERE tenant_id=$1 AND scope_type='department' AND scope_id=$2",
      [t, target],
    );
    return;
  }
  const p = z
    .object({
      name,
      parentId: z.uuid().nullable(),
      type: z.enum(['dept', 'workshop']),
      leadUserId: z.uuid().nullable(),
    })
    .parse(body);
  if (p.leadUserId)
    check(
      (
        await db.query(
          "SELECT 1 FROM memberships WHERE tenant_id=$1 AND user_id=$2 AND status='active'",
          [t, p.leadUserId],
        )
      ).rowCount,
    );
  const params = [target ?? id(), t, p.name, p.parentId, p.type, p.leadUserId];
  if (method === 'POST' && !target)
    await db.query(
      'INSERT INTO departments(id,tenant_id,name,parent_id,dept_type,lead_user_id) VALUES($1,$2,$3,$4,$5,$6)',
      params,
    );
  else {
    check(method === 'PUT' && target);
    check(
      !(
        await db.query(
          `WITH RECURSIVE tree AS (SELECT id FROM departments WHERE tenant_id=$1 AND id=$2 UNION SELECT d.id FROM departments d JOIN tree ON d.parent_id=tree.id WHERE d.tenant_id=$1)
 SELECT id FROM tree WHERE id=$3`,
          [t, target, p.parentId],
        )
      ).rowCount,
      409,
      '部门不能移到自身或下级',
    );
    check(
      (
        await db.query(
          'UPDATE departments SET name=$3,parent_id=$4,dept_type=$5,lead_user_id=$6 WHERE id=$1 AND tenant_id=$2',
          params,
        )
      ).rowCount,
      404,
      '部门不存在',
    );
  }
}
async function summary(db: Db, ctx: Context, t: string, u: string) {
  const company = (
    await db.query(
      `SELECT t.id,t.name,t.status,t.industry_code,t.authz_version,t.seats_limit,t.license_expires_at,t.default_model,t.redlines,p.monthly_credit_budget,p.single_task_credit_cap,p.low_balance_warn_line,p.allow_cost_to_model,b.available,b.reserved,
 (SELECT coalesce(sum(credits_used),0) FROM credit_user_monthly WHERE tenant_id=$1 AND period_month=$2) month_used
 FROM tenants t JOIN tenant_budget_policies p ON p.tenant_id=t.id JOIN tenant_credit_balances b ON b.tenant_id=t.id WHERE t.id=$1`,
      [t, month()],
    )
  ).rows[0];
  const departments = (
    await db.query('SELECT * FROM departments WHERE tenant_id=$1 ORDER BY name', [t])
  ).rows;
  const accessRequests = (
    await db.query(
      "SELECT * FROM app_access_requests WHERE tenant_id=$1 AND status='pending' ORDER BY created_at",
      [t],
    )
  ).rows;
  const budgetRequests = (
    await db.query(
      "SELECT * FROM budget_topup_requests WHERE tenant_id=$1 AND period_month=$2 AND status='pending' ORDER BY created_at",
      [t, month()],
    )
  ).rows;
  const models = (
    await db.query(
      "SELECT p.id,p.display_name,p.provider,coalesce(m.endpoint,p.base_url) endpoint FROM platform_models p left join tenant_models m on m.tenant_id=$1 and m.model_id=p.id WHERE p.enabled AND p.kind='text' ORDER BY p.display_name",
      [t],
    )
  ).rows;
  const canSmsRecheck = Boolean(
    ctx.sms &&
    (
      await db.query(
        'select 1 from users where id=$1 and phone_verified_at is not null and not phone_risk',
        [u],
      )
    ).rowCount,
  );
  return {
    company,
    userId: u,
    canSmsRecheck,
    smsInvites: !!ctx.sms?.invites,
    departments,
    models: models.map(({ endpoint, ...r }) => ({ ...r, recipient: new URL(endpoint).hostname })),
    accessRequests,
    budgetRequests,
    ...(await effective(db, t)),
  };
}
export async function memberDirectory(db: Db, auth: Awaited<ReturnType<typeof authorization>>) {
  return (
    await db.query<{ user_id: string; label: string; department: string | null }>(
      "select m.user_id,coalesce(m.member_name,split_part(u.email,'@',1),u.phone_mask) label,d.name department from memberships m join users u on u.id=m.user_id left join departments d on d.id=m.department_id and d.tenant_id=m.tenant_id where m.tenant_id=$1 and (m.user_id=$2 or $3 or m.department_id=any($4))",
      [auth.tenantId, auth.userId, auth.dataScope === 'all', auth.departmentIds],
    )
  ).rows;
}
export async function tenant(
  db: Db,
  ctx: Context,
  t: string,
  u: string,
  method: string,
  path: string,
  body: unknown,
  days = 7,
) {
  const write = method !== 'GET';
  const isQuery = method === 'POST' && /^invitations\/[\w-]+\/query$/.test(path);
  if (write && !isQuery) await lockCompany(db, t);
  const m = await currentMember(db, t, u, write);
  check(m.kind === 'company');
  if (!write && path === 'me') {
    const auth = await authorization(db, t, u);
    const directory = await memberDirectory(db, auth);
    const self = directory.find((r) => r.user_id === u);
    return {
      ...auth,
      memberName: self?.label,
      departmentName: self?.department ?? '未分配',
      memberNames: Object.fromEntries(directory.map((r) => [r.user_id, r.label])),
      accessRequests: (
        await db.query(
          `select distinct on (app_id) app_id,status from app_access_requests where tenant_id=$1 and user_id=$2 order by app_id,created_at desc`,
          [t, u],
        )
      ).rows,
      pauses: (
        await db.query(
          `SELECT p.budget_ref,p.reason,p.required_credits,
          (select r.status from budget_topup_requests r where r.tenant_id=p.tenant_id and r.requested_by=p.user_id and r.budget_ref=p.budget_ref and (r.period_month=$3 or (p.reason='task_cap' and r.status='approved')) and (r.status='pending' or (r.pause_reason=p.reason and r.decided_at>=p.paused_at)) order by r.created_at desc limit 1) as decision
          FROM credit_pauses p WHERE tenant_id=$1 AND user_id=$2 AND (period_month=$3 OR reason='task_cap')`,
          [t, u, month()],
        )
      ).rows,
    };
  }
  if (!write && path === 'policy-pack') return { pack: await policy(db, ctx, t, u) };
  if (method === 'POST' && path === 'access-requests') {
    const p = z.object({ appId: app, level: z.enum(['view', 'operate']) }).parse(body);
    check((await effective(db, t, u)).entitledApps.includes(p.appId), 409, '公司未开通此应用');
    await db.query(
      'INSERT INTO app_access_requests(id,tenant_id,user_id,app_id,requested_level) VALUES($1,$2,$3,$4,$5)',
      [id(), t, u, p.appId, p.level],
    );
    return { ok: true };
  }
  if (method === 'POST' && path === 'budget/requests') {
    await requestCap(db, t, u, body);
    return { ok: true };
  }
  check(['boss', 'admin'].includes(m.role));
  if (method === 'POST' && (path === 'sms/send' || path === 'sms/verify'))
    return sensitiveCode(db, ctx, u, t, path === 'sms/verify', body);
  const invitation = /^invitations\/([\w-]+)\/(resend|revoke|query)$/.exec(path);
  if (invitation && method === 'POST')
    return manageInvitation(db, ctx, t, invitation[1]!, invitation[2]!);
  const managed = await governance(db, ctx, t, u, method, path, body);
  if (managed) return managed;
  if (!write && path === 'data-protection/stats') {
    const items = (
      await db.query(
        `SELECT version AS "policyVersion",category AS "ruleType",action,sum(hits)::integer AS count FROM sensitive_counts WHERE tenant_id=$1 AND day>current_date-$2::integer GROUP BY version,category,action`,
        [t, days],
      )
    ).rows;
    return { items, window: days + 'd', totalHits: items.reduce((sum, r) => sum + r.count, 0) };
  }
  if (path === 'data-protection') {
    const enc = (await db.query('SELECT protection_enc FROM tenants WHERE id=$1', [t])).rows[0]
      .protection_enc;
    const current = enc
      ? JSON.parse(decryptSecret(ctx.master, enc))
      : { policy: createDefaultSensitivePolicy() };
    if (!write) return { ...current, allowCustomModels: false };
    check(method === 'POST');
    let next;
    try {
      next = parseSensitivePolicyConfig(body);
    } catch {
      check(false, 400, '请检查规则或自定义词典');
    }
    const config = {
      policy: { ...next, version: current.policy.version + 1 },
      updatedAt: Date.now(),
    };
    await db.query('UPDATE tenants SET protection_enc=$2,sensitive_enabled=$3 WHERE id=$1', [
      t,
      encryptSecret(ctx.master, JSON.stringify(config)),
      next.enabled,
    ]);
    await bump(db, t);
    return { ...config, allowCustomModels: false };
  }
  if (!write) {
    const info = await summary(db, ctx, t, u);
    if (path === 'overview' || path === 'billing/summary') return info;
    if (path === 'members' || path === 'departments') return info[path];
    check(false, 404, '未知接口');
  }
  const org = /^(members|departments)(?:\/([\w-]+))?$/.exec(path);
  const review = /^(access-requests|budget\/requests)\/([\w-]+)\/(approve|reject)$/.exec(path);
  if (org?.[1] === 'members') {
    check(org[2] ? method === 'PUT' : method === 'POST');
    const result = await editMember(db, ctx, t, u, org[2], body);
    if (result) return result;
  } else if (org) await department(db, t, method, org[2], body);
  else if (method === 'POST' && path === 'grants/preview')
    return change(db, t, u, m.authz_version, body, true);
  else if (method === 'POST' && path === 'grants')
    await change(db, t, u, m.authz_version, body, false);
  else if (method === 'PUT' && path === 'budget') {
    const p = z
      .object({ monthly: amount.nullable(), task: amount.nullable(), warning: amount.nullable() })
      .parse(body);
    await db.query(
      'UPDATE tenant_budget_policies SET monthly_credit_budget=$2,single_task_credit_cap=$3,low_balance_warn_line=$4,updated_at=now() WHERE tenant_id=$1',
      [t, p.monthly, p.task, p.warning],
    );
  } else if (method === 'POST' && path === 'redlines') {
    const pct = z.number().min(0).max(100);
    const p = z
      .strictObject({
        version: z.number().int(),
        margin: pct,
        increase: pct,
        loss: pct,
        risk: pct,
        countLimit: z.number().nonnegative().max(1e10).multipleOf(0.01).optional(),
      })
      .parse(body);
    check(m.authz_version === p.version, 409, '规则已经更新，请刷新');
    await db.query('UPDATE tenants SET redlines=redlines||$2::jsonb WHERE id=$1', [
      t,
      {
        margin: p.margin,
        increase: p.increase,
        loss: p.loss,
        risk: p.risk,
        countLimit: p.countLimit,
      },
    ]);
  } else if (method === 'PUT' && path === 'settings') {
    const pct = z.number().min(0).max(100).nullable();
    const p = z
      .object({
        name,
        defaultModel: z.string().nullable(),
        allowCost: z.boolean(),
        redlines: z.object({ margin: pct, increase: pct, loss: pct }),
      })
      .parse(body);
    if (p.defaultModel)
      check(
        (
          await db.query("SELECT id FROM platform_models WHERE id=$1 AND enabled AND kind='text'", [
            p.defaultModel,
          ])
        ).rowCount,
      );
    await db.query(
      'UPDATE tenants SET name=$2,default_model=$3,redlines=redlines||$4::jsonb WHERE id=$1',
      [t, p.name, p.defaultModel, p.redlines],
    );
    await db.query('UPDATE tenant_budget_policies SET allow_cost_to_model=$2 WHERE tenant_id=$1', [
      t,
      p.allowCost,
    ]);
  } else if (method === 'POST' && review) {
    const approve = review[3] === 'approve';
    if (review[1] === 'budget/requests') await decideCap(db, t, u, review[2]!, approve);
    else {
      const request = (
        await db.query(
          `UPDATE app_access_requests SET status=$3,reviewed_by=$4,reviewed_at=now() WHERE tenant_id=$1 AND id=$2 AND status='pending' RETURNING *`,
          [t, review[2], approve ? 'approved' : 'rejected', u],
        )
      ).rows[0];
      check(request, 409, '申请不存在或已审核');
      if (approve) {
        check(
          (await effective(db, t, request.user_id)).entitledApps.includes(request.app_id),
          409,
          '该应用已停用',
        );
        await setGrant(db, t, u, {
          scope: 'user',
          target: request.user_id,
          appId: request.app_id,
          level: request.requested_level,
        });
      }
    }
  } else check(false, 404, '未知接口');
  await bump(db, t);
  return { ok: true };
}

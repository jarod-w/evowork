import { z } from 'zod';
import { encryptSecret } from '../secret-box.js';
import { validateUpstreamUrlStatic } from '../ssrf.js';
import { createPublicKey } from 'node:crypto';
import { initialPolicy } from '@evowork/sensitive';
import { bump, check, id, name, type Context, type Db } from './db.js';
import { privileged, sensitive } from './sms.js';
const policy = z.strictObject({
  matrix: z.array(z.array(z.int().min(0).max(2)).length(3)).length(5),
  switches: z.strictObject({
    cloud: z.boolean(),
    export: z.boolean(),
    send: z.boolean(),
    erp: z.boolean(),
  }),
});
const target = z.strictObject({ id: z.uuid() });
export async function changes(db: Db, t?: string) {
  return (
    await db.query(
      `select a.id,a.action,a.before_values,a.after_values,a.created_at,coalesce(u.email,m.member_name,u.phone_mask,o.email,o.phone_mask,a.actor_id) actor from admin_audit_diffs a left join users u on a.scope='tenant' and u.id=a.actor_id left join memberships m on a.scope='tenant' and m.tenant_id=a.tenant_id and m.user_id=a.actor_id left join platform_ops_users o on a.scope='ops' and o.id=a.actor_id where a.scope=$1 and a.tenant_id is not distinct from $2 order by a.id desc limit 300`,
      [t ? 'tenant' : 'ops', t ?? null],
    )
  ).rows;
}
async function snapshot(db: Db, t: string) {
  const p = (
    await db.query('select settings,matrix_version from data_policy_matrix where tenant_id=$1', [t])
  ).rows[0];
  const budget = (
    await db.query(
      'select monthly_credit_budget,single_task_credit_cap,low_balance_warn_line from tenant_budget_policies where tenant_id=$1',
      [t],
    )
  ).rows[0];
  return { settings: p?.settings ?? initialPolicy, version: p?.matrix_version ?? 0, budget };
}
async function savePolicy(db: Db, t: string, raw: unknown) {
  const value = policy.parse(raw);
  await db.query(
    'insert into data_policy_matrix values($1,1,$2) on conflict(tenant_id) do update set matrix_version=data_policy_matrix.matrix_version+1,settings=$2',
    [t, value],
  );
}
export async function governance(
  db: Db,
  ctx: Context,
  t: string,
  u: string,
  method: string,
  path: string,
  raw: unknown,
) {
  const params = [t];
  const rows = async (query: string) => (await db.query(query, params)).rows;
  if (method === 'GET') {
    switch (path) {
      case 'governance':
        return {
          ...(await snapshot(db, t)),
          connections: await rows(
            "select p.id,p.display_name,m.endpoint,m.upstream from platform_models p left join tenant_models m on p.id=m.model_id and m.tenant_id=$1 where p.kind='text' and (p.enabled or m.model_id is not null) order by p.display_name",
          ),
          external: await rows(
            `select id,partner_name,scope,expires_at,case when revoked_at is not null then '已收回' when expires_at<=now() then '已到期' else '有效' end status from external_grants where tenant_id=$1 order by created_at desc`,
          ),
          sources: await rows(
            'select id,name,endpoint,enabled from tenant_sources where tenant_id=$1 order by name',
          ),
          backups: await rows(
            'select id,created_at,created_by from tenant_backups where tenant_id=$1 order by created_at desc',
          ),
          devices: await rows(
            'select user_id,device_id,max(issued_at) issued_at,max(expires_at) expires_at from devices where tenant_id=$1 and expires_at>now() and challenge is null group by user_id,device_id order by issued_at desc',
          ),
          pending: await rows(
            'select id,previous_id,next_id from handovers where tenant_id=$1 and completed_at is null',
          ),
        };
      case 'audit':
        return { events: await changes(db, t) };
      case 'billing/detail':
        return {
          charges: await rows(
            `select c.id,c.budget_ref,c.app_id,c.step_label,c.payer_user_id,c.department_id,d.name department,c.model_id,c.tokens_in,c.tokens_out,c.credits_used,c.occurred_at from credit_charge_records c left join departments d on d.tenant_id=c.tenant_id and d.id=c.department_id where c.tenant_id=$1 order by occurred_at`,
          ),
          ledger: await rows(
            'select id,entry_type,credit_delta,paid_amount_fen,ref_no,created_at from tenant_credit_ledger where tenant_id=$1 order by created_at desc',
          ),
          paused: await rows(
            "select budget_ref,user_id,reason from credit_pauses where tenant_id=$1 and (period_month=to_char(now() at time zone 'UTC','YYYY-MM') or reason='task_cap')",
          ),
        };
    }
    return;
  }
  const match = /^members\/([\w-]+)\/handover$/.exec(path);
  if (match && method === 'POST') {
    const previous = match[1]!;
    const p = z
      .strictObject({
        next: z.uuid(),
        reason: name,
        password: z.string().max(256).optional(),
        proof: z.string().length(43).optional(),
      })
      .parse(raw);
    check(previous !== u && previous !== p.next, 409, '请选择另一位在职接收人');
    const prior = (
      await db.query(
        'select id,next_id from handovers where tenant_id=$1 and previous_id=$2 and completed_at is null',
        [t, previous],
      )
    ).rows[0];
    if (prior) {
      check(prior.next_id === p.next, 409, '请先完成已有交接');
      return { transfer: prior.id };
    }
    const pair = (
      await db.query<{ user_id: string; role: string }>(
        `select user_id,role from memberships where tenant_id=$1 and user_id=any($2) and activated and seat_assigned and status='active' for update`,
        [t, [previous, p.next]],
      )
    ).rows;
    check(pair.length === 2, 409, '交接双方需为本公司已激活的在职成员');
    const prevRow = pair.find((r) => r.user_id === previous);
    if (prevRow && privileged(prevRow.role))
      await sensitive(db, ctx, u, t, 'members/' + previous, raw);
    check(
      !(
        await db.query(
          'select 1 from handovers where tenant_id=$1 and next_id=$2 and completed_at is null',
          [t, previous],
        )
      ).rowCount,
      409,
      '请先完成接收中的交接',
    );
    const transfer = id();
    await db.query(
      'insert into handovers(id,tenant_id,previous_id,next_id,actor,reason) values($1,$2,$3,$4,$5,$6)',
      [transfer, t, previous, p.next, u, p.reason],
    );
    await db.query(
      "update memberships set status='disabled',seat_assigned=false where tenant_id=$1 and user_id=$2",
      [t, previous],
    );
    await db.query('delete from devices where tenant_id=$1 and user_id=$2', [t, previous]);
    await db.query(
      'update departments set lead_user_id=$3 where tenant_id=$1 and lead_user_id=$2',
      [t, previous, p.next],
    );
    await bump(db, t);
    return { transfer };
  }
  if (method !== 'POST') return;
  switch (path) {
    case 'policy': {
      const p = z.strictObject({ version: z.int(), settings: policy }).parse(raw);
      check(p.version === (await snapshot(db, t)).version, 409, '数据策略已更新，请刷新');
      await savePolicy(db, t, p.settings);
      break;
    }
    case 'external': {
      const p = z
        .strictObject({ partner: name, scope: name, expires: z.iso.datetime() })
        .parse(raw);
      check(Date.parse(p.expires) > Date.now(), 422, '授权到期时间须晚于现在');
      await db.query(
        'insert into external_grants(id,tenant_id,partner_name,scope,expires_at,created_by) values($1,$2,$3,$4,$5,$6)',
        [id(), t, p.partner, p.scope, p.expires, u],
      );
      break;
    }
    case 'external/revoke':
      check(
        (
          await db.query(
            'update external_grants set revoked_at=now() where tenant_id=$1 and id=$2 and revoked_at is null and expires_at>now()',
            [t, target.parse(raw).id],
          )
        ).rowCount,
        409,
        '授权已失效',
      );
      break;
    case 'devices/revoke': {
      const p = z.strictObject({ user: z.uuid(), device: z.string().min(1) }).parse(raw);
      check(
        (
          await db.query('delete from devices where tenant_id=$1 and user_id=$2 and device_id=$3', [
            t,
            p.user,
            p.device,
          ])
        ).rowCount,
        404,
        '设备已失效',
      );
      break;
    }
    case 'models/connect': {
      const p = z
        .strictObject({
          model: name,
          endpoint: z.url(),
          upstream: name,
          apiKey: z.string().trim().min(1).max(4096),
        })
        .parse(raw);
      const url = new URL(p.endpoint);
      check(
        !url.search &&
          !url.hash &&
          !url.username &&
          !url.password &&
          validateUpstreamUrlStatic(p.endpoint, false).ok,
        422,
        '请提供不含凭据的公网 HTTPS 地址',
      );
      check(
        (
          await db.query("select from platform_models where id=$1 and enabled and kind='text'", [
            p.model,
          ])
        ).rowCount,
        404,
        '请选择可用的文本模型',
      );
      await db.query(
        'insert into tenant_models values($1,$2,$3,$4,$5) on conflict(tenant_id,model_id) do update set endpoint=$3,upstream=$4,api_key_enc=$5',
        [t, p.model, p.endpoint, p.upstream, encryptSecret(ctx.master, p.apiKey)],
      );
      break;
    }
    case 'models/disconnect': {
      const { model } = z.strictObject({ model: name }).parse(raw);
      check(
        (await db.query('delete from tenant_models where tenant_id=$1 and model_id=$2', [t, model]))
          .rowCount,
        404,
        '连接不存在',
      );
      break;
    }
    case 'sources': {
      const p = z.strictObject({ name, endpoint: z.url(), key: z.string().max(8192) }).parse(raw);
      const url = new URL(p.endpoint);
      check(
        url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
        422,
        '请提供不含凭据的 HTTPS 地址',
      );
      try {
        if (!p.key.startsWith('-----BEGIN PUBLIC KEY-----')) throw new Error();
        createPublicKey(p.key);
      } catch {
        check(false, 422, '请提供 PEM 签名验证公钥');
      }
      await db.query(
        'insert into tenant_sources values($1,$2,$3,$4,$5,true) on conflict(tenant_id,endpoint) do update set name=$3,verification_key=$5,enabled=true',
        [id(), t, p.name, url.href, p.key],
      );
      break;
    }
    case 'sources/revoke':
      check(
        (
          await db.query(
            'update tenant_sources set enabled=false where tenant_id=$1 and id=$2 and enabled',
            [t, target.parse(raw).id],
          )
        ).rowCount,
      );
      break;
    case 'backup':
      await db.query(
        'insert into tenant_backups(id,tenant_id,settings,created_by) values($1,$2,$3,$4)',
        [id(), t, await snapshot(db, t), u],
      );
      break;
    case 'restore': {
      const saved = (
        await db.query('select settings from tenant_backups where tenant_id=$1 and id=$2', [
          t,
          target.parse(raw).id,
        ])
      ).rows[0]?.settings;
      check(saved, 404, '备份不存在');
      await savePolicy(db, t, saved.settings);
      const v = saved.budget;
      await db.query(
        'update tenant_budget_policies set monthly_credit_budget=$2,single_task_credit_cap=$3,low_balance_warn_line=$4,updated_at=now() where tenant_id=$1',
        [t, v.monthly_credit_budget, v.single_task_credit_cap, v.low_balance_warn_line],
      );
      break;
    }
    default:
      return;
  }
  await bump(db, t);
  return { ok: true };
}

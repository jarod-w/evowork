import { verifyPasswordAsync } from '../password.js';
import { check, Problem, type Context, type Db } from './db.js';
import { challenge, contact, consume, keyed, verify } from './sms.js';

// account() 已锁定邮箱用户与账号会话。浏览器 Cookie 以外还须匹配这次账号登录。
export async function bindPhone(
  db: Db,
  ctx: Context,
  session: string,
  user: { id: string; password_hash: string },
  input: { phone: string } & (
    | { action: 'bind_send'; password: string }
    | { action: 'bind_verify'; challengeId: string; code: string }
  ),
) {
  const account = keyed(ctx, 'bind-session', session);
  if (input.action === 'bind_send') {
    check(await verifyPasswordAsync(input.password, user.password_hash), 403, '当前密码错误');
    // 仅在验证持有号码之后提示冲突，发送接口不披露号码归属。
    return challenge(db, ctx, 'bind', input.phone, user.id, { account });
  }
  const result = await verify(db, ctx, 'bind', input);
  if (result instanceof Problem) return result;
  const target = contact(ctx, input.phone);
  check(
    result.subject === user.id &&
      result.binding.account === account &&
      result.lookup === target.lookup,
    400,
    '验证已失效，请重新获取验证码',
  );
  await consume(db, ctx, 'bind', result.proof);
  // 与邀请和其他账号并发写入时，由 users.phone_lookup 的唯一约束最终裁决。
  const changed = await db
    .query(
      `update users set phone_lookup=$2, phone_enc=$3, phone_mask=$4, phone_verified_at=clock_timestamp()
     where id=$1 and phone_lookup is null and phone_verified_at is null and not phone_risk`,
      [user.id, target.lookup, target.enc, target.mask],
    )
    .catch((error: unknown) => {
      if ((error as { code?: string }).code === '23505')
        throw new Problem(409, '手机号已关联其他账号或邀请，请联系管理员核实');
      throw error;
    });
  check(changed.rowCount, 409, '该账号暂不能绑定手机号');
  return { phoneMask: target.mask };
}

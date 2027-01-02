import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { isTokenMail } from '../src/mailer.js';
import { root, type Env } from './sms-fixture.js';

const companies = '/ops/v1/companies',
  members = '/tenant/v1/members',
  login = '/auth/v1/login',
  account = '/auth/v1/account',
  phone = '13900000201';
const employee = 'member@example.org',
  admin = 'admin@example.org';
const company = { name: '邮箱验收公司', industry: 'industry.eyewear-mfg', psi: true, seats: 4 };
const fields = {
  departmentId: null,
  role: 'member',
  position: 'sales',
  seat: true,
  memberName: '销售',
  monthlyCap: null,
  dataScope: 'self',
  status: 'active',
};

export async function codesOnly(f: Env) {
  const { call, password, pool, mailer } = f;
  const op = await root(f);
  assert.deepEqual(await call('/auth/v1/sms/status'), { codes: true, invites: false });
  const sms = { channel: 'sms', phone, requestKey: randomUUID(), memberName: '员工' };
  await call(companies, { ...company, ...sms, initialCredits: 500 }, op, 409);
  assert.equal((await call(companies, undefined, op)).companies.length, 0);
  const { id } = await call(companies, { ...company, channel: 'email', email: admin }, op);
  async function activate() {
    const mail = mailer.sent.at(-1)!;
    assert(isTokenMail(mail));
    await call('/auth/v1/activate', { token: mail.token, password });
  }
  await activate();
  const token = (await f.exchange(id, { email: admin, password }, true)).accessToken;
  await call(members, { ...fields, ...sms }, token, 409);
  await call(companies + '/' + id + '/invitations', sms, op, 409);
  await call(members, { ...fields, channel: 'email', email: employee }, token);
  await activate();
  assert.equal((await call(companies + '/' + id, undefined, op)).company.seats_used, '2');
  assert.equal(f.state.notices, 0);
  assert.equal(mailer.sent.length, 2);
  const sessionFor = async (email: string) =>
    (await call(login, { email, password, account: true })).session;
  const session = await sessionFor(employee),
    other = await sessionFor(admin);
  const before = (await pool.query('select id,password_hash from users where email=$1', [employee]))
    .rows[0];
  const send = { action: 'bind_send', session, phone, password };
  const profile = () => call(account, { action: 'read', session });
  assert.equal((await profile()).canBindPhone, true);
  await call(account, { ...send, password: 'wrong' }, '', 403);
  assert.equal(f.codes.size, 0);
  const { challengeId } = await call(account, send);
  const code = await f.receive(phone);
  await call(account, send, '', 429);
  const verify = { action: 'bind_verify', phone: '+86 ' + phone, session, code, challengeId };
  await call(account, verify, '', 400, true);
  await call(account, { ...verify, session: other }, '', 400);
  await call(account, { ...verify, session: await sessionFor(employee) }, '', 400);
  await call(account, { ...verify, phone: '13900000209' }, '', 400);
  await call('/auth/v1/sms/verify', { purpose: 'login', code, challengeId }, '', 400);
  assert.equal((await profile()).phoneMask, null);
  const result = await call(account, verify);
  assert.deepEqual(result, { phoneMask: '139****0201' });
  await call(account, verify, '', 409);
  await call(account, { ...send, phone: '13900000202' }, '', 409);
  const saved = await profile();
  assert.equal(saved.canBindPhone, false);
  assert.equal(saved.phoneMask, result.phoneMask);
  assert(!JSON.stringify(saved).includes(phone));
  assert.deepEqual(
    (await pool.query('select id,password_hash from users where email=$1', [employee])).rows[0],
    before,
  );
  assert.equal(
    (
      await pool.query(
        'select 1 from users where phone_enc is not null and phone_verified_at is not null and phone_enc not like $1',
        ['%' + phone + '%'],
      )
    ).rowCount,
    1,
  );
  assert.equal(
    (
      await pool.query(
        "select 1 from sms_challenges where purpose='bind' and (binding::text like $1 or proof_hash is not null or verifier is not null)",
        ['%' + phone + '%'],
      )
    ).rowCount,
    0,
  );
  assert.equal((await call(login, { email: employee, password })).spaces.length, 2);
  assert.equal((await call(login, { phone, password })).spaces.length, 1);
  const proof = await f.proof(phone, 'login');
  assert.equal(proof.spaces.length, 1);
  assert((await f.exchange(id, { proof: proof.proof })).accessToken);
  await call(login, { phone, password, account: true }, '', 403);
  await f.cool();
  f.codes.clear();
  const second = await call(account, { ...send, session: other });
  await call(
    account,
    { ...verify, session: other, challengeId: second.challengeId, code: await f.receive(phone) },
    '',
    409,
  );
  assert.equal((await call(account, { action: 'read', session: other })).phoneMask, null);
  // 模拟已经送达、切换开关时仍在有效期的旧短信邀请。
  const old = await call(companies, { ...company, name: '历史邀请', email: employee }, op);
  await pool.query("update invitations set channel='sms' where id=$1", [old.invitationId]);
  await pool.query(
    "update sms_deliveries set template='SMS_100', created_at=now()-interval '2 minutes' where invitation_id=$1",
    [old.invitationId],
  );
  await call(
    companies + '/' + old.id + '/invitations/' + old.invitationId + '/resend',
    {},
    op,
    409,
  );
  assert.equal(f.state.notices, 0);
  await call('/auth/v1/activate', await f.select(phone, old.id));
  assert.equal((await call(login, { phone, password })).spaces.length, 2);
  assert.equal(
    (
      await pool.query(
        "select 1 from sms_deliveries where template not in ('email','SMS_101') and invitation_id is distinct from $1",
        [old.invitationId],
      )
    ).rowCount,
    0,
  );
}

export async function bindingLimits(f: Env) {
  const { call, pool, password } = f;
  const op = await root(f);
  const { id } = await call(companies, { ...company, email: admin }, op);
  const mail = f.mailer.sent.at(-1)!;
  assert(isTokenMail(mail));
  await call('/auth/v1/activate', { token: mail.token, password });
  const { session } = await call(login, { email: admin, password, account: true });
  async function start(number: string) {
    await f.cool();
    f.codes.clear();
    const { challengeId } = await call(account, {
      action: 'bind_send',
      phone: number,
      password,
      session,
    });
    return {
      challengeId,
      session,
      phone: number,
      action: 'bind_verify',
      code: await f.receive(number),
    };
  }
  const bad = await start(phone);
  for (let n = 0; n < 5; n++)
    await call(account, { ...bad, code: bad.code === '000000' ? '111111' : '000000' }, '', 400);
  await call(account, bad, '', 400);
  const expired = await start(phone);
  await pool.query('update sms_challenges set expires_at=now() where id=$1', [expired.challengeId]);
  await call(account, expired, '', 400);
  const old = await start(phone);
  const latest = await start('13900000202');
  await call(account, old, '', 400);
  const results = await Promise.allSettled([call(account, latest), call(account, latest)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const grant = await f.proof(latest.phone, 'login');
  await f.exchange(id, { proof: grant.proof }, true, 403);
  assert((await f.exchange(id, { proof: grant.proof, password }, true)).accessToken);
}

// 两个已验证邮箱在不同会话中申请同一号码，最终只能有一个归属。
export async function ownership(f: Env) {
  const { call, pool, password } = f;
  async function prepare(email: string) {
    await call('/auth/v1/register', { email });
    const mail = f.mailer.sent.at(-1)!;
    assert(isTokenMail(mail));
    await call('/auth/v1/activate', { token: mail.token, password });
    const { session } = await call(login, { email, password, account: true });
    await f.cool();
    f.codes.clear();
    const { challengeId } = await call(account, { session, password, phone, action: 'bind_send' });
    return { session, phone, action: 'bind_verify', challengeId, code: await f.receive(phone) };
  }
  const a = await prepare(employee),
    b = await prepare(admin);
  const responses = await Promise.allSettled([call(account, a), call(account, b)]);
  const failure = responses.find((r) => r.status === 'rejected');
  assert.equal(responses.filter((r) => r.status === 'fulfilled').length, 1);
  assert(failure?.status === 'rejected' && /status 409/.test(failure.reason.message));
  assert.equal(
    (await pool.query('select id from users where phone_verified_at is not null')).rowCount,
    1,
  );
  assert.equal((await pool.query('select id from users')).rowCount, 2);
  // 个人用户绑定不创建企业成员，不能用手机号登录个人空间。
  assert.deepEqual((await call(login, { phone, password })).spaces, []);
  const stale = await prepare('expired@example.org');
  await call(account, { action: 'logout', session: stale.session });
  await call(account, stale, '', 401);
}

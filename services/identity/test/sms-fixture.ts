import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { Secret, TOTP } from 'otpauth';
import { generateCodeVerifier, codeChallengeS256 } from '@evowork/account';
import { memoryMailer, isTokenMail } from '../src/mailer.js';
import { enterpriseServer } from '../src/enterprise/server.js';
import { expireInvites } from '../src/enterprise/invitations.js';
import { transaction } from '../src/enterprise/db.js';
import { aliyunSms } from '../src/enterprise/sms-provider.js';

const company = '/ops/v1/companies',
  ops = '/ops/v1/login',
  send = '/auth/v1/sms/send',
  verify = '/auth/v1/sms/verify',
  activate = '/auth/v1/activate',
  login = '/auth/v1/login',
  oauth = '/v1/oauth/token',
  members = '/tenant/v1/members';
export async function fixture(
  connectionString: string,
  consoleOrigin = 'https://console.example.com',
  port = 0,
  invites = true,
) {
  const schema = 'smsqa_' + randomBytes(8).toString('hex');
  const admin = new Pool({ connectionString });
  await admin.query('create schema ' + schema);
  const pool = new Pool({ connectionString, options: '-c search_path=' + schema });
  const password = 'QA9!' + randomUUID(),
    mailer = memoryMailer(),
    otp = new TOTP({ secret: new Secret({ size: 20 }) });
  const operator = { email: 'root@example.org', password, secret: otp.secret.base32 };
  const codes = new Map<string, string>();
  const state = { mode: 'success', notices: 0, queries: 0 };
  const sms = aliyunSms(
    {
      EVOWORK_SMS_ENABLED: '1',
      EVOWORK_SMS_INVITE_ENABLED: invites ? '1' : '0',
      EVOWORK_SMS_ACCESS_KEY_ID: 'test',
      EVOWORK_SMS_ACCESS_KEY_SECRET: 'test',
      ...(invites ? { EVOWORK_SMS_INVITE_TEMPLATE: 'SMS_100' } : {}),
      EVOWORK_SMS_CODE_TEMPLATE: 'SMS_101',
      EVOWORK_SMS_SIGN_NAME: '隔离',
    },
    async (_url, init) => {
      const fields = new URLSearchParams(String(init?.body));
      if (fields.has('BizId')) {
        state.queries++;
        return Response.json({
          Code: 'OK',
          SmsSendDetailDTOs: { SmsSendDetailDTO: [{ OutId: fields.get('BizId'), SendStatus: 3 }] },
        });
      }
      if (fields.has('TemplateParam'))
        codes.set(fields.get('PhoneNumbers')!, JSON.parse(fields.get('TemplateParam')!).code);
      else {
        state.notices++;
        if (state.mode === 'timeout') throw new Error('timeout');
        if (state.mode === 'reject') return Response.json({ Code: 'DENIED' });
      }
      return Response.json({ Code: 'OK', BizId: fields.get('OutId') });
    },
  )!;
  async function close() {
    await pool.end();
    await admin.query('drop schema ' + schema + ' cascade');
    await admin.end();
  }
  const server = await enterpriseServer({
    pool,
    master: randomBytes(32),
    internalToken: randomUUID(),
    businessHubUrl: 'https://biz.example.org',
    consoleOrigin,
    operator,
    sms,
    mailer,
  }).catch(async (e) => {
    await close();
    throw e;
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const base = 'http://127.0.0.1:' + addr.port;
  let cookie = '';
  async function call(
    path: string,
    body?: unknown,
    jwt = '',
    status = 200,
    other = false,
    method = body ? 'POST' : 'GET',
  ) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        authorization: 'Bearer ' + jwt,
        cookie: other ? '' : cookie,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!other) cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const data = JSON.parse(await res.text());
    assert.equal(
      res.status,
      status,
      path + ' status ' + res.status + ' ' + (data.error?.message ?? ''),
    );
    return data;
  }
  async function cool() {
    await pool.query("update sms_limits set at_time=at_time-interval '61 seconds'");
  }
  async function start(phone: string, purpose: string) {
    await cool();
    codes.delete(phone);
    const { challengeId } = await call(send, { phone, purpose });
    return { challengeId, purpose, code: await receive(phone) };
  }
  async function receive(phone: string) {
    for (let i = 0; i < 100 && !codes.has(phone); i++) await new Promise((r) => setTimeout(r, 10));
    const code = codes.get(phone);
    assert(code, '未收到隔离验证码');
    return code;
  }
  async function proof(phone: string, purpose: string) {
    return call(verify, await start(phone, purpose));
  }
  async function select(phone: string, tenantId: string) {
    const list = await proof(phone, 'invite');
    const invitationId = list.invitations.find(
      (row: { tenantId: string }) => row.tenantId === tenantId,
    )?.id;
    assert(invitationId);
    const selected = await call(verify, { proof: list.proof, invitationId, purpose: 'invite' });
    return { proof: selected.proof, invitationId, tenantId, password };
  }
  async function exchange(
    tenantId: string,
    creds: Record<string, string>,
    consoleLogin = false,
    expected = 200,
    mobile = false,
  ) {
    const verifier = generateCodeVerifier(),
      device_id = mobile ? 'mob_0123456789abcdef' : 'qa',
      redirect_uri = mobile
        ? 'evowork-mobile://oauth/callback'
        : consoleLogin
          ? consoleOrigin + '/callback'
          : 'http://127.0.0.1:48123/callback';
    const result = await call(
      login,
      {
        ...creds,
        space: 'company',
        tenantId,
        device_id,
        redirect_uri,
        code_challenge: codeChallengeS256(verifier),
      },
      '',
      expected,
    );
    if (expected !== 200) return;
    return call(oauth, {
      grant_type: 'authorization_code',
      code: result.code,
      code_verifier: verifier,
      device_id,
      redirect_uri,
    });
  }
  return {
    call,
    cool,
    proof,
    receive,
    select,
    exchange,
    start,
    state,
    pool,
    password,
    otp,
    base,
    codes,
    operator,
    mailer,
    close: async () => {
      server.close();
      server.closeAllConnections();
      await close();
    },
  };
}

const adminPhone = '13900000001',
  employee = '13900000002',
  salesPhone = '13900000003';
const opening = {
  industry: 'industry.eyewear-mfg',
  psi: true,
  memberName: '管理员',
  seats: 3,
  phone: adminPhone,
  channel: 'sms',
};
const member = {
  departmentId: null,
  role: 'member',
  memberName: '员工',
  seat: true,
  dataScope: 'self',
  monthlyCap: null,
  position: 'sales',
  status: 'active',
  channel: 'sms',
  phone: employee,
};
export type Env = Awaited<ReturnType<typeof fixture>>;
export async function root(f: Env) {
  return (
    await f.call(ops, { email: f.operator.email, password: f.password, otp: f.otp.generate() })
  ).accessToken;
}
async function open(f: Env, jwt: string, name = '测试公司') {
  const { id } = await f.call(company, { ...opening, name, requestKey: randomUUID() }, jwt);
  await f.call(activate, await f.select(adminPhone, id));
  const token = (await f.exchange(id, { phone: adminPhone, password: f.password }, true))
    .accessToken;
  return { id, token };
}

export async function a1(f: Env) {
  const { call, pool, password, otp, state } = f;
  const superToken = await root(f);
  for (const role of ['sales_ops', 'finance_ops', 'support_ops'])
    await pool.query(
      "insert into platform_ops_users(id,email,password_hash,ops_role,otp_enc) select $1,$2,password_hash,$1,otp_enc from platform_ops_users where ops_role='super_ops'",
      [role, role + '@example.org'],
    );
  for (const email of [f.operator.email, 'finance_ops@example.org']) {
    const response = await call(ops, { email, password });
    assert.deepEqual(response.factors, ['totp']);
    await call(ops + '/sms', { loginId: response.loginId }, '', 403);
    await call(
      ops + '/bind',
      { email, password, otp: otp.generate(), newPhone: salesPhone },
      '',
      403,
    );
  }
  const email = 'sales_ops@example.org';
  const b = await call(ops + '/bind', {
    email,
    password,
    otp: otp.generate(),
    newPhone: salesPhone,
  });
  await call(ops + '/bind/verify', {
    challengeId: b.challengeId,
    code: await f.receive(salesPhone),
  });
  await f.cool();
  f.codes.clear();
  const { loginId, mask, factors } = await call(ops, { phone: salesPhone, password });
  assert.equal(mask, '139****0003');
  assert.deepEqual(factors, ['totp', 'sms']);
  await call(ops + '/sms', { loginId, phone: adminPhone }, '', 400);
  const { challengeId } = await call(ops + '/sms', { loginId });
  const code = await f.receive(salesPhone);
  await call(verify, { purpose: 'login', challengeId, code }, '', 400);
  const data = { loginId, challengeId, factor: 'sms', code };
  await call(ops, data, '', 401, true);
  await pool.query("update platform_ops_users set ops_role='finance_ops' where id='sales_ops'");
  await call(ops, data, '', 401);
  await pool.query("update platform_ops_users set ops_role='sales_ops' where id='sales_ops'");
  const sales = (await call(ops, data)).accessToken;
  await call(ops, data, '', 401);
  const p = { ...opening, phone: salesPhone, name: '运营开户', requestKey: randomUUID() };
  const initial = await call(company, p, sales);
  await call(activate, await f.select(salesPhone, initial.id));
  const admin = await f.exchange(initial.id, { phone: salesPhone, password }, true);
  await call(company, undefined, admin.accessToken, 403);
  await call(members, undefined, sales, 403);
  const lookups = (
    await pool.query(
      "select u.phone_lookup<>o.phone_lookup different from users u,platform_ops_users o where o.id='sales_ops'",
    )
  ).rows;
  assert.equal(lookups[0].different, true);
  state.mode = 'timeout';
  const charged = { ...opening, name: '超时重试', initialCredits: 500, requestKey: randomUUID() };
  const notices = state.notices;
  const first = await call(company, charged, superToken);
  assert.deepEqual(await call(company, charged, superToken), first);
  assert.equal(state.notices, notices + 1);
  const path = company + '/' + first.id + '/invitations/' + first.invitationId;
  assert.equal(
    (await call(company + '/' + first.id, undefined, superToken)).invitation.delivery,
    'unknown',
  );
  await call(path + '/resend', {}, superToken, 429);
  await pool.query(
    "update sms_deliveries set created_at=now()-interval '6 minutes' where invitation_id=$1",
    [first.invitationId],
  );
  state.mode = 'reject';
  await call(path + '/resend', {}, superToken);
  state.mode = 'success';
  await call(path + '/resend', {}, superToken);
  await call(path + '/query', {}, superToken);
  await call(path + '/query', {}, superToken);
  assert.equal(state.queries, 1);
  const detail = await call(company + '/' + first.id, undefined, superToken);
  assert.equal(detail.invitation.delivery, 'delivered');
  assert.equal(detail.invitation.state, 'pending');
  assert.equal(detail.hasActivatedAdmin, false);
  assert.equal(detail.ledger.length, 1);
  assert.equal(detail.company.seats_used, '1');
  assert.equal(detail.company.available, '500');
  // 撤销首发管理员邀请后可通过重新签发恢复，避免新公司死锁
  await call(path + '/revoke', {}, superToken);
  const reissued = await call(
    company + '/' + first.id + '/invitations',
    { channel: 'sms', phone: adminPhone, memberName: '管理员', requestKey: randomUUID() },
    superToken,
  );
  assert(reissued.invitationId && reissued.invitationId !== first.invitationId);
  assert.equal((await call(company, undefined, superToken)).companies.length, 2);
  await call(
    company,
    { name: '邮件', industry: opening.industry, psi: true, seats: 1, email: 'mail@example.org' },
    superToken,
  );
  const mail = f.mailer.sent.at(-1)!;
  assert(isTokenMail(mail));
  await call(activate, { token: mail.token, password });
  assert.equal((await call(login, { email: 'mail@example.org', password })).spaces.length, 2);
}
export async function a2(f: Env) {
  const { call, pool, password } = f;
  const op = await root(f),
    a = await open(f, op),
    b = await open(f, op, '第二公司');
  const row = { ...member, requestKey: randomUUID() };
  const one = await call(members, row, a.token);
  assert.deepEqual(await call(members, row, a.token), one);
  await call(members, { ...row, requestKey: randomUUID() }, a.token, 409);
  const second = await call(members, { ...row, position: 'buyer', dataScope: 'org' }, b.token);
  const wrong = await f.select(employee, a.id);
  await call(activate, { ...wrong, tenantId: b.id, invitationId: second.invitationId }, '', 400);
  await call(activate, wrong);
  await call(activate, wrong, '', 400);
  const next = await f.select(employee, b.id);
  await call(activate, { ...next, password: password + 'x' }, '', 401);
  await call(activate, next);
  const records = (
    await pool.query(
      "select user_id,position_code,data_scope from memberships where role='member' and activated order by position_code",
    )
  ).rows;
  assert.equal(records.length, 2);
  assert.equal(records[0].user_id, records[1].user_id);
  assert.deepEqual(
    records.map((r) => r.data_scope),
    ['org', 'self'],
  );
  const result = await Promise.allSettled(
    ['13900000004', '13900000005'].map((phone) =>
      call(members, { ...row, phone, requestKey: randomUUID() }, a.token),
    ),
  );
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
  const rejected = result.find((r) => r.status === 'rejected');
  assert(rejected?.status === 'rejected' && String(rejected.reason).includes('status 409'));
  const extra = result.find((r) => r.status === 'fulfilled');
  assert(extra?.status === 'fulfilled');
  const inv = extra.value.invitationId;
  const path = '/tenant/v1/invitations/' + inv;
  await call(path + '/revoke', {}, b.token, 404);
  await call(path + '/revoke', {}, a.token);
  const expired = await call(
    members,
    { ...row, phone: '13900000006', requestKey: randomUUID() },
    a.token,
  );
  await pool.query("update invitations set expires_at=now()-interval '1 minute' where id=$1", [
    expired.invitationId,
  ]);
  await transaction(pool, (db) => expireInvites(db));
  assert.equal(
    (await pool.query('select * from memberships where tenant_id=$1 and seat_assigned', [a.id]))
      .rowCount,
    2,
  );
  const target = await call(
    members,
    { ...row, phone: '13900000007', requestKey: randomUUID() },
    a.token,
  );
  const pending = await f.select('13900000007', a.id);
  await pool.query(
    'update memberships set seat_assigned=false where tenant_id=$1 and user_id=(select user_id from invitations where id=$2)',
    [a.id, target.invitationId],
  );
  await call(activate, pending, '', 403);
  await pool.query(
    'update memberships set seat_assigned=true where tenant_id=$1 and user_id=(select user_id from invitations where id=$2)',
    [a.id, target.invitationId],
  );
  const retry = '/tenant/v1/invitations/' + target.invitationId;
  await pool.query(
    "update sms_deliveries set created_at=now()-interval '2 minutes' where invitation_id=$1",
    [target.invitationId],
  );
  await call(retry + '/resend', {}, a.token);
  await call(activate, pending, '', 400);
  const final = await f.select('13900000007', a.id);
  await call(retry + '/revoke', {}, a.token);
  await call(activate, final, '', 400);
  assert(!JSON.stringify(await call(members, undefined, a.token)).includes(employee));
  assert.equal((await pool.query('select * from tenant_credit_ledger')).rowCount, 0);
  const targetId = records[0].user_id;
  const promote = { ...member, role: 'admin' };
  const pathToMember = members + '/' + targetId;
  await call(pathToMember, promote, b.token, 403, false, 'PUT');
  const low = await f.proof(employee, 'login');
  const reset = await f.proof(employee, 'reset');
  await f.cool();
  f.codes.clear();
  const challenge = await call(
    send,
    { purpose: 'sensitive', action: 'members/' + targetId },
    b.token,
  );
  const step = await call(
    verify,
    { purpose: 'sensitive', challengeId: challenge.challengeId, code: await f.receive(adminPhone) },
    b.token,
  );
  await call(pathToMember, { ...promote, proof: step.proof }, a.token, 403, false, 'PUT');
  await call(pathToMember, { ...promote, proof: step.proof }, b.token, 200, false, 'PUT');
  // 交接管理员角色成员必须经过本人二次验证，不能绕过 sensitive()
  await call(pathToMember + '/handover', { next: targetId, reason: '离职' }, b.token, 409);
  await call(members, { ...row, phone: '13900000008', requestKey: randomUUID() }, b.token);
  await call(activate, await f.select('13900000008', b.id));
  const thirdId = (await pool.query("select id from users where phone_mask='139****0008'")).rows[0]
    .id;
  await call(pathToMember + '/handover', { next: thirdId, reason: '离职' }, b.token, 403);
  await f.exchange(b.id, { proof: low.proof }, false, 403);
  await f.exchange(a.id, { proof: low.proof });
  await call('/auth/v1/reset', { proof: reset.proof, password: password + 'X' }, '', 403);
  await call(pathToMember, { ...member, proof: step.proof }, b.token, 400, false, 'PUT');
}
export async function a3(f: Env) {
  const { call, pool, password, exchange, proof } = f;
  const op = await root(f),
    a = await open(f, op);
  await call(members, { ...member, requestKey: randomUUID() }, a.token);
  await call(activate, await f.select(employee, a.id));
  const msg = await f.start(employee, 'login');
  await call(send, { phone: employee, purpose: 'login' }, '', 429);
  await call(verify, { ...msg, purpose: 'reset' }, '', 400);
  await call(verify, msg, '', 400, true);
  const pair = await Promise.allSettled([call(verify, msg), call(verify, msg)]);
  const ok = pair.find((r) => r.status === 'fulfilled');
  assert(ok?.status === 'fulfilled' && pair.some((r) => r.status === 'rejected'));
  const grant = ok.value.proof;
  await exchange(a.id, { proof: grant }, true, 403);
  const session = await exchange(a.id, { proof: grant });
  await exchange(a.id, { proof: grant }, false, 400);
  await call('/tenant/v1/me', undefined, session.accessToken);
  const mobile = await exchange(a.id, { phone: employee, password }, false, 200, true);
  assert(mobile.accessToken);
  const privileged = await proof(adminPhone, 'login');
  await exchange(a.id, { proof: privileged.proof }, true, 403);
  await exchange(a.id, { proof: privileged.proof, password }, true);
  const wrong = await f.start(employee, 'login');
  for (let i = 0; i < 5; i++)
    await call(verify, { ...wrong, code: wrong.code === '000000' ? '000001' : '000000' }, '', 400);
  await call(verify, wrong, '', 400);
  const old = await f.start(employee, 'login');
  await pool.query("update sms_challenges set expires_at=now()-interval '1 minute' where id=$1", [
    old.challengeId,
  ]);
  await call(verify, old, '', 400);
  const first = await f.start(employee, 'login');
  await f.start(employee, 'login');
  await call(verify, first, '', 400);
  const reset = await proof(employee, 'reset');
  await exchange(a.id, { proof: reset.proof }, false, 400);
  const change = { proof: reset.proof, password: password + '2' };
  await call('/auth/v1/reset', change);
  await call('/auth/v1/reset', change, '', 400);
  await call('/tenant/v1/me', undefined, session.accessToken, 401);
  await call(oauth, { grant_type: 'refresh_token', refresh_token: mobile.refreshToken }, '', 401);
  await call(login, { phone: employee, password }, '', 401);
  await exchange(a.id, { phone: employee, password: change.password });
  await call('/tenant/v1/me', undefined, session.accessToken, 401);
  await f.cool();
  f.codes.clear();
  await pool.query("update users set phone_risk=true where phone_mask='139****0002'");
  await call(send, { phone: employee, purpose: 'login' });
  await exchange(a.id, { phone: employee, password: change.password });
  const decoy = await call(send, { phone: '13900000099', purpose: 'login' });
  const blocked = await call(send, { phone: adminPhone, purpose: 'reset' });
  assert.deepEqual(Object.keys(decoy), Object.keys(blocked));
  assert.equal(f.codes.size, 0);
  assert.equal(
    (
      await pool.query(
        'select * from sms_challenges where consumed_at is not null and verifier is not null',
      )
    ).rowCount,
    0,
  );
  assert.equal((await pool.query('select * from users where email is not null')).rowCount, 0);
}
export async function runScenario(test: (f: Env) => Promise<void>, invites = true) {
  const url = process.env.EVOWORK_TEST_PG;
  assert(url);
  const f = await fixture(url, undefined, 0, invites);
  try {
    await test(f);
  } finally {
    await f.close();
  }
}

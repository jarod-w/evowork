// 独立测试入口。仅通过父进程管道传递隔离验证码，不注册调试 HTTP 路由。
import { createInterface } from 'node:readline';
import { fixture, a1, a2, a3, runScenario } from '../services/identity/test/sms-fixture.ts';
import { codesOnly, bindingLimits, ownership } from '../services/identity/test/sms-binding.ts';
import assert from 'node:assert/strict';
const url = process.env.EVOWORK_TEST_PG;
assert(url && !process.env.EVOWORK_IDENTITY_DATABASE_URL);
const reply = (value) => process.stdout.write(JSON.stringify(value) + '\n');
for (const [label, scenario] of Object.entries({ a1, a2, a3 })) {
  await runScenario(scenario);
  reply({ passed: label });
}
for (const [label, scenario] of Object.entries({ codesOnly, bindingLimits, ownership })) {
  await runScenario(scenario, false);
  reply({ passed: label });
}
let f = await fixture(url, 'https://console.test', Number(process.env.SMS_QA_PORT ?? 0));
try {
  await f.pool.query(
    "insert into platform_ops_users(id,email,password_hash,ops_role,otp_enc) select 'qa','sales@example.org',password_hash,'sales_ops',otp_enc from platform_ops_users where ops_role='super_ops'",
  );
  reply({ port: new URL(f.base).port, password: f.password });
  for await (const command of createInterface({ input: process.stdin })) {
    if (command === 'stop') break;
    if (command === 'codesOnly') {
      const port = Number(new URL(f.base).port);
      await f.close();
      f = await fixture(url, 'https://console.test', port, false);
      reply({ password: f.password });
    } else if (command === 'mail') {
      const mail = f.mailer.sent.at(-1);
      assert(mail?.template === 'invite' && mail.token);
      reply({ token: mail.token });
    } else if (command === 'counts')
      reply({ notices: f.state.notices, mail: f.mailer.sent.length });
    else if (command === 'totp') reply({ code: f.otp.generate() });
    else if (command === 'advance') {
      await f.cool();
      f.codes.clear();
      reply({ ok: true });
    } else if (/^1\d{10}$/.test(command)) reply({ code: await f.receive(command) });
    else throw Error('未知操作');
  }
} finally {
  await f.close();
}

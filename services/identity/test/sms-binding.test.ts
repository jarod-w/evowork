import { it } from 'vitest';
import { runScenario } from './sms-fixture.js';
import { codesOnly, bindingLimits, ownership } from './sms-binding.js';
it.skipIf(!process.env.EVOWORK_TEST_PG)(
  '仅验证码模式下邮件激活、首次绑号与企业登录，冲突不覆盖原账号',
  () => runScenario(codesOnly, false),
  60000,
);
it.skipIf(!process.env.EVOWORK_TEST_PG)(
  '首次绑号五次失效、过期、换目标、并发消费和管理员补验',
  () => runScenario(bindingLimits, false),
  60000,
);
it.skipIf(!process.env.EVOWORK_TEST_PG)(
  '邮箱账号并发绑定同一号码时只有一个归属，退出后无法继续验证',
  () => runScenario(ownership, false),
  60000,
);

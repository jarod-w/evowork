import { it } from 'vitest';
import { a1, a2, runScenario } from './sms-fixture.js';
it.skipIf(!process.env.EVOWORK_TEST_PG)(
  'A1 运营角色、绑定与同号隔离、超时与赠分幂等、旧邮箱兼容',
  () => runScenario(a1),
  60000,
);
it.skipIf(!process.env.EVOWORK_TEST_PG)(
  'A2 多企业、同号复用、原密码、并发席位、撤销到期与重发',
  () => runScenario(a2),
  60000,
);

import { it } from 'vitest';
import { a3, runScenario } from './sms-fixture.js';
it.skipIf(!process.env.EVOWORK_TEST_PG)(
  'A3 企业 PKCE、跨用途、并发、过期、重放、限流和重置撤销',
  () => runScenario(a3),
  60000,
);

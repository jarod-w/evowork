import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const { scripts } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const guard = 'scripts/check-mvp-db.mjs';
const db = {
  EVOWORK_TEST_PG: 'postgresql://localhost/qa',
  EVOWORK_TEST_BUSINESS_PG: 'postgresql://localhost/test',
};
it.each(Object.keys(db))('签收时缺少 %s 必须中止，不能显示跳过后的成功结果', (key) => {
  expect(scripts.check.startsWith('node ' + guard + ' && ')).toBe(true);
  const result = spawnSync(process.execPath, [resolve(root, guard)], {
    env: { ...process.env, ...db, [key]: ' ' },
    encoding: 'utf8',
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('缺少 ' + key);
});
it('可在同一隔离实例中为两组测试配置不同库', () => {
  expect(
    spawnSync(process.execPath, [resolve(root, guard)], { env: { ...process.env, ...db } }).status,
  ).toBe(0);
});

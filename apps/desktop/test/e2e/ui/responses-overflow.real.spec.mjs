import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures.mjs';

test.use({
  desktopEnv: { EVOWORK_UI_INJECT_413: '1', EVOWORK_UI_MEMORY_IMPORT: 'disabled' },
});

test('厂商 413 后同一任务下一轮自动压缩并继续回答，刷新后仍可用', async ({ page, electronApp }) => {
  const home = await electronApp.evaluate(() => globalThis.__evoworkE2E.home);
  const wire = () =>
    readFileSync(join(home, 'follow-up-wire.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  const input = page.getByLabel('需求输入');
  const composer = page.getByLabel('输入区');
  const marker = randomBytes(6).toString('hex');
  const send = async (text) => {
    await input.fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(composer).toHaveAttribute('data-run-state', /running|pending/);
    await expect(composer).toHaveAttribute('data-run-state', 'idle', { timeout: 120000 });
  };
  await send(`不调用工具，只回复 REALFOLLOW_START_${marker}`);
  await expect(page.locator('.ew-item-agent').last()).toContainText(`REALFOLLOW_START_${marker}`);
  const [task] = await page.evaluate(async () => (await window.evowork.getStartup()).tasks);
  const history = () => page.evaluate((threadId) => window.evowork.openTask({ threadId }), task.id);
  await send(`不调用工具，只回复 REALFOLLOW_OVERFLOW_${marker}`);
  await expect(page.getByRole('alert', { name: '回合失败' })).toContainText('上下文上限');
  expect(wire().filter((r) => r.type === 'injected')).toHaveLength(1);
  expect(wire().filter((r) => r.markers?.includes(`REALFOLLOW_OVERFLOW_${marker}`))).toHaveLength(
    1,
  );
  await page.reload();
  await page.getByRole('button', { name: task.title, exact: true }).click();
  await send(`不调用工具，只回复 REALFOLLOW_RECOVER_${marker}`);
  await expect(page.locator('.ew-item-agent').last()).toContainText(`REALFOLLOW_RECOVER_${marker}`);
  const after = await history();
  expect(after.turns.at(-1).status).toBe('completed');
  expect(after.items.map((i) => i.type)).toContain('contextCompaction');
  const records = wire();
  const compact = records.find(
    (r) => r.markers?.includes(`REALFOLLOW_OVERFLOW_${marker}`) && r.toolNames.length === 0,
  );
  const resumed = records.find((r) => r.markers?.includes(`REALFOLLOW_RECOVER_${marker}`));
  expect(compact.id).toBeLessThan(resumed.id);
  for (const { id } of [compact, resumed]) {
    expect(records).toContainEqual(expect.objectContaining({ type: 'response', id, status: 200 }));
  }
  await page.reload();
  await page.getByRole('button', { name: task.title, exact: true }).click();
  await expect(page.locator('.ew-item-agent').last()).toContainText(`REALFOLLOW_RECOVER_${marker}`);
});

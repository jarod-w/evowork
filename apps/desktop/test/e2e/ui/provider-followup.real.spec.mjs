import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from './command-approvals.mjs';
import { expect, startTaskInWorkspace } from './fixtures.mjs';

test('模型在工具读取和跨轮追问后仍能返回正确结果', async ({ page, electronApp }) => {
  const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  const code = randomBytes(5).toString('hex');
  writeFileSync(join(workspace, 'sample.txt'), code);
  const response = async (answer) => {
    const failure = page.getByRole('alert', { name: '回合失败' });
    await expect
      .poll(
        async () => {
          if (await failure.count()) return 'failure';
          return (
            await page
              .locator('.ew-item-agent')
              .last()
              .textContent({ timeout: 500 })
              .catch(() => '')
          )?.includes(answer) &&
            (await page.getByLabel('输入区').getAttribute('data-run-state')) === 'idle'
            ? 'ok'
            : 'waiting';
        },
        { timeout: 75000 },
      )
      .not.toBe('waiting');
    await expect(failure).toHaveCount(0, { timeout: 1000 });
    await expect(page.getByLabel('需要你确认')).toHaveCount(0, { timeout: 1000 });
    await expect(page.locator('.ew-item-agent').last()).toContainText(answer);
  };
  await startTaskInWorkspace(
    page,
    electronApp,
    '请只读当前项目中的 sample.txt 文件，不修改任何内容，不联网。只回复文件中的字符串。',
  );
  await response(code);
  await page
    .getByLabel('需求输入')
    .fill('不要调用工具。将刚才读到的字符串加上前缀 PASS-，仅回复拼接结果。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await response('PASS-' + code);
});

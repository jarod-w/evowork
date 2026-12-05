/** 真模型把一条自动化试跑跑完，历史变成成功，任务里能看到模型回复。 */
import { expect, test } from './fixtures.mjs';

test.use({ registerModels: true, hostGateway: true });

test('真模型试跑：保存后跑完并回到任务', async ({ page }) => {
  const marker = `AUTO-REAL-${Date.now()}`;
  await expect(page.getByRole('button', { name: '选择模型' })).not.toContainText('选择模型', {
    timeout: 60_000,
  });
  await page.getByRole('button', { name: '自动化' }).click();
  await page.getByRole('button', { name: '新建自动化' }).click();

  const form = page.getByRole('form', { name: '新建自动化' });
  await expect(form.getByRole('button', { name: '自动化模型' })).toContainText(/mimo/i);
  const name = `真模型 ${marker}`;
  await form.getByLabel('名称').fill(name);
  await form
    .getByLabel('任务描述')
    .fill(
      `这是自动化试跑 ${marker}。请只回复这一句，不要加标点以外的内容，不要调用任何工具：验收通过 ${marker}`,
    );
  await expect(form.getByRole('checkbox', { name: '保存并立即试跑一次' })).toBeChecked();
  await form.getByRole('button', { name: '保存' }).click();

  await expect(page.getByText('自动化已保存。')).toBeVisible();
  const history = page.getByRole('table', { name: '执行历史' });
  await expect(history.getByText('试跑')).toBeVisible();
  await expect(history.getByText('成功')).toBeVisible({ timeout: 180_000 });
  await expect(page.getByText(/成功 1 · 失败 0 · 跳过 0 · 漏跑 0/)).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(name) })).toContainText('启用中');
  await expect(page.getByRole('alert', { name: '回合失败' })).toHaveCount(0);

  await history.getByRole('button', { name: '查看任务' }).click();
  const conversation = page.getByRole('main', { name: '对话区' });
  await expect(conversation).toContainText(marker, { timeout: 30_000 });
  const task = await page.evaluate(async () => {
    const startup = await window.evowork.getStartup();
    const latest = [...startup.tasks].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const opened = await window.evowork.openTask({ threadId: latest.id });
    const reply = opened.items
      .filter((item) => item.type === 'agentMessage')
      .map((item) => String(item.text ?? ''))
      .join('\n');
    return { modelId: latest.modelId, source: latest.source, reply };
  });
  expect(task.modelId).toMatch(/mimo-v2\.6-flash$/);
  expect(task.source).toBe('automation');
  expect(task.reply).toContain(`验收通过 ${marker}`);
  expect(task.reply).not.toContain('不要调用任何工具');
});

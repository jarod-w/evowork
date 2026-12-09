/**
 * 自动化的真窗口闭环：配置时说清关机与绑定，保存后能立即运行，
 * 上一次还在跑时第二次被记成跳过，跑完不用离开页面就能看到终态。
 * 手动暂停不能说成「连续失败 3 次」。
 */
import { expect, test } from './fixtures.mjs';

test.use({ registerModels: true });

test('创建、立即运行、并发跳过、终态刷新、手动暂停与试跑', async ({ page, electronApp }) => {
  const marker = `AUTO-${Date.now()}`;
  const reply = `自动化回执-${marker}`;
  await electronApp.evaluate(
    (_electron, { marker, reply }) => {
      const gateway = globalThis.__evoworkE2E.gateway;
      const isRun = (view) => view.text.includes(marker) && view.tools.length > 0;
      gateway.scriptWhen('automation-hold', isRun, { kind: 'hold', text: reply });
      gateway.scriptWhen('automation-done', isRun, { kind: 'text', text: reply });
    },
    { marker, reply },
  );

  await expect(page.getByRole('button', { name: '选择模型' })).not.toContainText('选择模型');
  await page.getByRole('button', { name: '自动化' }).click();
  await expect(page.getByText('还没有定时任务')).toBeVisible();
  await page.getByRole('button', { name: '新建自动化' }).click();

  const form = page.getByRole('form', { name: '新建自动化' });
  await expect(form.getByText(/电脑关机或睡眠时不会执行/)).toBeVisible();
  await expect(form.getByText(/不会重复执行/)).toBeVisible();
  await expect(form.getByText(/连续失败 3 次会自动暂停/)).toBeVisible();
  await expect(form.getByText(/接下来 5 次/)).toBeVisible();

  await form.getByRole('tab', { name: '用说的' }).click();
  await form.getByLabel('用自然语言描述时间').fill('每天晚上十点');
  await expect(form.getByText('每天 22:00')).toBeVisible();
  await expect(form.getByRole('button', { name: '自动化模型' })).not.toContainText('选择模型');

  const name = `验收 ${marker}`;
  await form.getByLabel('名称').fill(name);
  await form.getByLabel('任务描述').fill(`请只回复「${reply}」。不要调用工具。标记 ${marker}`);
  await form.getByRole('checkbox', { name: '保存并立即试跑一次' }).uncheck();
  await form.getByRole('button', { name: '保存' }).click();

  await expect(page.getByText('自动化已保存。')).toBeVisible();
  const row = page.getByRole('button', { name: /执行计划/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('启用中');
  await expect(page.getByText('还没有执行过')).toBeVisible();

  const history = page.getByRole('table', { name: '执行历史' });
  await page.getByRole('button', { name: '立即运行' }).click();
  await expect(page.getByText('已立即运行。')).toBeVisible();
  await expect(history.getByText('手动')).toBeVisible();
  await expect(history.getByText('执行中')).toBeVisible();

  await page.getByRole('button', { name: '立即运行' }).click();
  await expect(history.getByText('跳过 · 上一次还在执行中')).toBeVisible();
  await expect(page.getByText(/成功 0 · 失败 0 · 跳过 1 · 漏跑 0/)).toBeVisible();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.scriptedTurnHeld()))
    .toBe(true);

  await electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.releaseScriptedTurn());
  await expect(history.getByText('成功')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/成功 1 · 失败 0 · 跳过 1 · 漏跑 0/)).toBeVisible();
  await expect(row).toContainText('最近结果：跳过 · 上一次还在执行中');

  await history.getByRole('button', { name: '查看任务' }).click();
  await expect(page.getByRole('main', { name: '对话区' })).toContainText(reply, {
    timeout: 30_000,
  });

  await page.getByRole('button', { name: '自动化', exact: true }).click();
  await page.getByRole('button', { name: '暂停' }).click();
  await expect(row).toContainText('已暂停');
  await expect(row).toContainText('下次运行：已暂停');
  await expect(page.getByText('已暂停，不会按计划运行')).toBeVisible();
  await expect(page.getByText(/连续失败 3 次后已自动暂停/)).toHaveCount(0);

  await page.getByRole('button', { name: '恢复' }).click();
  await expect(page.getByText('启用中')).toBeVisible();

  await page.getByRole('button', { name: '试跑' }).click();
  await expect(page.getByText('试跑已开始。')).toBeVisible();
  await expect(history.getByText('试跑')).toBeVisible();
  await expect(history.getByText('成功').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/成功 2 · 失败 0 · 跳过 1 · 漏跑 0/)).toBeVisible();
});

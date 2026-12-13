import { expect, test } from './fixtures.mjs';

test('超限后重新打开任务仍说明如何恢复，/compact 只在压缩完成后发送后续要求', async ({
  page,
  electronApp,
}) => {
  await electronApp.evaluate(() => {
    const gateway = globalThis.__evoworkE2E.gateway;
    gateway.scriptWhen('overflow', (r) => r.text.includes('OVERFLOW-TEST'), {
      kind: 'fail',
      code: 'context_length_exceeded',
      text: 'input too long',
    });
    gateway.scriptWhen('compact', (r) => r.text.includes('OVERFLOW-TEST') && !r.tools.length, {
      kind: 'text',
      text: 'SUMMARY-TEST',
    });
    gateway.scriptWhen('continue', (r) => r.text.includes('CONTINUE-TEST'), {
      kind: 'text',
      text: '已接着做完',
    });
  });
  const input = page.getByLabel('需求输入');
  const submit = async (text) => {
    await input.fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(input).toHaveValue('');
  };
  await submit('OVERFLOW-TEST');
  const failure = page.getByRole('alert', { name: '回合失败' });
  await expect(failure).toContainText('上下文上限');
  const [task] = await page.evaluate(async () => (await window.evowork.getStartup()).tasks);
  await page.reload();
  await page.getByRole('button', { name: task.title, exact: true }).click();
  await expect(failure).toContainText('上下文上限', { timeout: 4000 });
  await expect(failure).not.toContainText('Codex');
  await submit('/compact 继续 CONTINUE-TEST');
  await expect(page.locator('.ew-item-agent').last()).toContainText('已接着做完');
  const history = () => page.evaluate((threadId) => window.evowork.openTask({ threadId }), task.id);
  const items = (await history()).items;
  expect(items.filter((item) => item.type === 'contextCompaction')).toHaveLength(1);
  expect(items.filter((item) => item.type === 'userMessage')).toHaveLength(2);
  const sent = await electronApp.evaluate(() =>
    globalThis.__evoworkE2E.gateway.matchedBody('continue'),
  );
  expect(sent).toContain('SUMMARY-TEST');
  expect(sent).not.toContain('/compact');
  await submit('/compact');
  const after = (await history()).items;
  expect(after.filter((item) => item.type === 'contextCompaction')).toHaveLength(2);
  expect(after.filter((item) => item.type === 'userMessage')).toHaveLength(2);
});

test('点继续任务先压缩，压缩请求也超限时缩短历史再试，完成前不投递继续指令', async ({
  page,
  electronApp,
}) => {
  await electronApp.evaluate(() => {
    const gateway = globalThis.__evoworkE2E.gateway;
    const overflow = { kind: 'fail', code: 'context_length_exceeded', text: 'input too long' };
    gateway.scriptWhen('overflow', (r) => r.text.includes('FULL-TEST'), overflow);
    gateway.scriptWhen(
      'compact-full',
      (r) => !r.tools.length && r.text.includes('FULL-TEST'),
      overflow,
    );
    gateway.scriptWhen('compact-retry', (r) => !r.tools.length && r.text.includes('FULL-TEST'), {
      kind: 'hold',
      completeMessage: true,
      text: 'SHORT-SUMMARY',
    });
    gateway.scriptWhen('resumed', (r) => r.text.includes('继续完成这个任务。先核对'), {
      kind: 'text',
      text: '已从进度恢复',
    });
  });
  const input = page.getByLabel('需求输入');
  for (const text of ['先准备历史', 'FULL-TEST']) {
    await input.fill(text);
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(input).toHaveValue('');
    await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', 'idle');
  }
  await expect(page.getByRole('alert', { name: '回合失败' })).toContainText('上下文上限');
  await page.getByRole('button', { name: '继续任务', exact: true }).click();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.scriptedTurnHeld()))
    .toBe(true);
  const resume = () =>
    electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.matchedBody('resumed'));
  expect(await resume()).toBeUndefined();
  await expect(page.getByText('正在压缩早期对话…')).toBeVisible({ timeout: 3000 });
  await electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.releaseScriptedTurn());
  await expect(page.locator('.ew-item-agent').last()).toContainText('已从进度恢复');
  expect(await resume()).toContain('SHORT-SUMMARY');
  await expect(page.getByRole('alert', { name: '回合失败' })).toHaveCount(0);
});

test('压缩中断时保留草稿，重新发送同一命令只投递一次后续要求', async ({ page, electronApp }) => {
  await electronApp.evaluate(() => {
    const gateway = globalThis.__evoworkE2E.gateway;
    gateway.scriptWhen('start', (r) => r.text.includes('INTERRUPT-START'), {
      kind: 'text',
      text: '准备完成',
    });
    gateway.scriptWhen('wait', (r) => !r.tools.length && r.text.includes('INTERRUPT-START'), {
      kind: 'hold',
    });
    gateway.scriptWhen('retry', (r) => !r.tools.length && r.text.includes('INTERRUPT-START'), {
      kind: 'text',
      text: 'RETRIED-SUMMARY',
    });
    gateway.scriptWhen('finish', (r) => r.text.includes('INTERRUPT-END'), {
      kind: 'text',
      text: '继续成功',
    });
  });
  const input = page.getByLabel('需求输入');
  const send = page.getByRole('button', { name: '发送', exact: true });
  await input.fill('INTERRUPT-START');
  await send.click();
  await expect(page.locator('.ew-item-agent').last()).toContainText('准备完成');
  await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', 'idle');
  const draft = '/compact 继续 INTERRUPT-END';
  await input.fill(draft);
  await send.click();
  await expect
    .poll(() => electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.scriptedTurnHeld()))
    .toBe(true);
  await page.getByRole('button', { name: '停止', exact: true }).click({ timeout: 5000 });
  await expect(input).toHaveValue(draft);
  await expect(page.getByText(/本条消息未发送/)).toBeVisible();
  const deliveries = () =>
    electronApp.evaluate(() =>
      globalThis.__evoworkE2E.gateway.requestBodies.filter((body) =>
        body.includes('INTERRUPT-END'),
      ),
    );
  expect(await deliveries()).toHaveLength(0);
  await electronApp.evaluate(() => globalThis.__evoworkE2E.gateway.releaseScriptedTurn());
  await send.click();
  await expect(input).toHaveValue('');
  await expect(page.locator('.ew-item-agent').last()).toContainText('继续成功');
  const sent = await deliveries();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain('RETRIED-SUMMARY');
});

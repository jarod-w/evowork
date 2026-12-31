/** DeepSeek 对话驱动 Seedream 生图。密钥只从进程环境进入，不写进本文件。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect, startTaskInWorkspace } from './fixtures.mjs';

const imageModel = 'doubao-seedream-5-0-flash-260915';
const prompt =
  '请用 AI 图片模型生成一张横版天空图片：晴朗蓝天和少量白云，不要文字。请直接生成一张图给我。';

test.use({
  realModel: true,
  hostGateway: true,
  registerModels: true,
  desktopEnv: {
    EVOWORK_UI_MODEL_PRESET: 'deepseek-flash-root',
    ...(process.env.ARK_API_KEY ? { ARK_API_KEY: process.env.ARK_API_KEY } : {}),
  },
});
test.describe.configure({ retries: 0, timeout: 720_000 });

test('DeepSeek 对话调用 Seedream 生成天空图片并落盘', async ({ page, electronApp }, info) => {
  if (!process.env.ARK_API_KEY) throw new Error('需要 ARK_API_KEY');
  await page.evaluate(
    (model) =>
      window.evowork.upsertImageModel({
        provider: 'ark-seedream',
        name: 'Seedream 5.0 Flash',
        upstreamModel: model,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
        reuseSharedArkKey: true,
        setAsDefault: true,
      }),
    imageModel,
  );
  const config = await page.evaluate(() => window.evowork.getImageSettings());
  expect(config.hasKey).toBe(true);
  await page.reload();
  await page.getByLabel('需求输入').waitFor();
  await startTaskInWorkspace(page, electronApp, prompt);
  const threadId = await page.evaluate(async () => (await window.evowork.getStartup()).tasks[0].id);
  const approve = page.getByRole('button', { name: '确认本次上传与费用', exact: true });
  const deadline = Date.now() + 600_000;
  let approved = false;
  let op;
  while (Date.now() < deadline) {
    if (!approved && (await approve.isVisible().catch(() => false))) {
      await page.screenshot({ path: info.outputPath('approval.png') });
      await approve.click();
      approved = true;
    }
    const rows = await page.evaluate(
      (id) => window.evowork.getImageOperations({ threadId: id }),
      threadId,
    );
    if (rows[0] && ['failed', 'cancelled', 'outcomeUnknown'].includes(rows[0].status)) {
      throw new Error('IMAGE_' + rows[0].status + '_' + (rows[0].errorCode ?? ''));
    }
    if (rows[0]?.status === 'completed') {
      op = rows[0];
      break;
    }
    const task = await page.evaluate(
      async (id) => (await window.evowork.getStartup()).tasks.find((t) => t.id === id),
      threadId,
    );
    if (task?.status === 'failed') throw new Error('TASK_FAILED');
    await page.waitForTimeout(1000);
  }
  expect(approved, '应出现图片费用确认卡').toBe(true);
  expect(op, '图片操作应完成').toMatchObject({
    status: 'completed',
    model: imageModel,
    submitted: true,
  });
  const results = await page.evaluate(
    (id) => window.evowork.getTaskResults({ threadId: id }),
    threadId,
  );
  const file = results.artifacts.find((a) => a.id === op.artifactId)?.path;
  expect(file).toBeTruthy();
  const bytes = readFileSync(file);
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  writeFileSync(info.outputPath('deepseek-seedream.png'), bytes);
  await expect(
    page.getByLabel('AI 图片操作').getByRole('img', { name: 'AI 生成的图片' }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('completed-window.png') });
});

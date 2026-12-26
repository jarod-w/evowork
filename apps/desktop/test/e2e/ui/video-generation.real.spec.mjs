/** 真实 Seedance 镜头生成。密钥只从进程环境进入，不写进本文件。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from './fixtures.mjs';

const videoModel = 'doubao-seedance-2-5-260628';

test.use({
  realModel: true,
  hostGateway: true,
  registerModels: true,
  desktopEnv: {
    EVOWORK_UI_MODEL_PRESET: 'deepseek-flash-root',
    ...(process.env.ARK_API_KEY ? { ARK_API_KEY: process.env.ARK_API_KEY } : {}),
    ...(process.env.ARK_VIDEO_API_KEY
      ? { ARK_VIDEO_API_KEY: process.env.ARK_VIDEO_API_KEY }
      : process.env.ARK_API_KEY
        ? { ARK_VIDEO_API_KEY: process.env.ARK_API_KEY }
        : {}),
  },
});
test.describe.configure({ retries: 0, timeout: 900_000 });

test('视频工作室调用真实 Seedance 生成一个镜头并落盘', async ({ page, electronApp }, info) => {
  if (!process.env.ARK_API_KEY && !process.env.ARK_VIDEO_API_KEY) {
    throw new Error('需要 ARK_API_KEY 或 ARK_VIDEO_API_KEY');
  }
  await page.evaluate(
    (model) =>
      window.evowork.upsertVideoModel({
        provider: 'ark-seedance',
        name: 'Seedance 2.5',
        upstreamModel: model,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
        setAsDefault: true,
      }),
    videoModel,
  );
  const settings = await page.evaluate(() => window.evowork.getVideoSettings());
  expect(settings.hasKey).toBe(true);
  const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  const project = await page.evaluate(async (workspacePath) => {
    return window.evowork.saveVideoStudioProject({
      title: '真实 Seedance 验收',
      workspacePath,
      aspectRatio: '16:9',
      resolution: '720p',
      scriptText: '蓝天白云缓慢移动',
      scriptStyle: 'hook',
      targetDurationSec: 4,
      subtitles: [],
      shots: [
        {
          id: 'S1',
          title: '天空空镜',
          prompt: '晴朗蓝天，少量白云缓慢飘过，稳定空镜，不要文字',
          resolution: '720p',
          durationSec: 4,
          generateAudio: false,
          includeInCompose: true,
          referenceImageRefs: [],
          referenceImageNames: [],
          referencePreviewUrls: [],
        },
      ],
    });
  }, workspace);
  await page.reload();
  await page.getByLabel('需求输入').waitFor();
  await page.getByRole('button', { name: '视频工作室', exact: true }).click();
  await expect(page.getByLabel('视频工作室')).toBeVisible();
  await page.getByRole('button', { name: '真实 Seedance 验收', exact: true }).click();
  await page.getByRole('tab', { name: '2. 镜头' }).click();
  await page.getByLabel('镜头分辨率').selectOption('720p');
  await page.getByLabel('镜头时长').selectOption('4');
  const audio = page.getByRole('checkbox', { name: '开启 Seedance 原生环境音效' });
  if (await audio.isChecked()) await audio.uncheck();
  await page.getByRole('button', { name: '调用 Seedance 生成 / 重做本镜' }).click();
  const dialog = page.getByRole('dialog', { name: /确认调用云端视频模型/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('720p');
  await page.screenshot({ path: info.outputPath('approval.png') });
  await dialog.getByRole('button', { name: '确认本次上传与费用' }).click();

  const deadline = Date.now() + 720_000;
  let op;
  while (Date.now() < deadline) {
    const rows = await page.evaluate(
      (id) => window.evowork.getVideoOperations({ threadId: id }),
      project.id,
    );
    const current = rows[0];
    if (current && ['failed', 'cancelled', 'outcomeUnknown'].includes(current.status)) {
      throw new Error('VIDEO_' + current.status + '_' + (current.errorCode ?? current.message ?? ''));
    }
    if (current?.status === 'completed') {
      op = current;
      break;
    }
    await page.waitForTimeout(2000);
  }
  expect(op, '视频操作应完成').toMatchObject({ status: 'completed' });
  const results = await page.evaluate(
    (id) => window.evowork.getTaskResults({ threadId: id }),
    project.id,
  );
  const artifact =
    results.artifacts.find((a) => a.id === op.artifactId) ??
    results.artifacts.find((a) => String(a.path ?? '').toLowerCase().endsWith('.mp4'));
  expect(artifact?.path).toBeTruthy();
  const bytes = readFileSync(artifact.path);
  expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
  writeFileSync(info.outputPath('seedance-shot.mp4'), bytes);
  await expect(page.getByText(/镜头 S1 已生成并落盘/)).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: info.outputPath('completed-window.png') });
});

import { test, expect, startTaskInWorkspace } from './fixtures.mjs';

test.use({ desktopEnv: { EVOWORK_UI_VIDEO_FIXTURE: '1', EVOWORK_AUDIT_DESKTOP_TENANT: '' } });

test.beforeEach(async ({ page }) => {
  await page.evaluate(async () => {
    await window.evowork.upsertVideoModel({
      provider: 'ark-seedance',
      name: 'Seedance 2.5',
      upstreamModel: 'doubao-seedance-2-5-260628',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
      setAsDefault: true,
    });
  });
});

test('对话中两个镜头只需一次确认，最近的镜头可以撤销', async ({ page, electronApp }) => {
  await electronApp.evaluate(() => {
    const { gateway } = globalThis.__evoworkE2E;
    for (const shotId of ['S1', 'S2']) {
      let tool;
      gateway.scriptWhen(
        shotId,
        (v) => {
          tool = v.tools.find((name) => name.endsWith('video_clip_submit'));
          return tool && v.text.includes('生成产品视频的两个镜头');
        },
        { tool: () => tool, args: { shotId, prompt: '产品展示 ' + shotId, generateAudio: false } },
      );
    }
  });
  await startTaskInWorkspace(page, electronApp, '生成产品视频的两个镜头');
  const authorize = page.getByRole('button', { name: '本任务连续授权 10 次' });
  await expect(authorize).toBeVisible();
  const posts = () => electronApp.evaluate(() => globalThis.__evoworkE2E.videoPosts());
  expect(await posts()).toBe(0);
  await authorize.click();
  await expect.poll(posts).toBe(2);
  await expect(page.getByLabel('输入区')).toHaveAttribute('data-run-state', 'idle');
  await expect(page.getByText(/本任务连续授权剩余 8 次/)).toBeVisible();
  await expect(page.getByRole('button', { name: /增加本任务/ })).toHaveCount(0);
  const revoke = page.getByRole('button', { name: '撤销连续授权' });
  await expect(revoke).toHaveCount(1);
  await revoke.click();
  await expect(page.getByText(/已撤销连续授权/)).toBeVisible();
  expect(await posts()).toBe(2);
});

test('工作室连续授权按项目隔离，超出规格、用完和撤销后再确认', async ({
  page,
  electronApp,
}, testInfo) => {
  const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  const posts = () => electronApp.evaluate(() => globalThis.__evoworkE2E.videoPosts());
  await page.evaluate(async (workspacePath) => {
    await window.evowork.saveVideoStudioProject({
      title: '授权测试',
      workspacePath,
      aspectRatio: '16:9',
      resolution: '720p',
      scriptText: '产品展示',
      scriptStyle: 'hook',
      targetDurationSec: 5,
      subtitles: [],
      shots: [
        {
          id: 'S1',
          title: '产品特写',
          prompt: '产品缓慢旋转',
          resolution: '720p',
          durationSec: 5,
          generateAudio: false,
          includeInCompose: true,
          referenceImageRefs: [],
          referenceImageNames: [],
          referencePreviewUrls: [],
        },
      ],
    });
  }, workspace);
  await page.getByRole('button', { name: '视频工作室', exact: true }).click();
  const tab = page.getByRole('tab', { name: '2. 镜头' });
  await tab.click();
  const generate = page.getByRole('button', { name: '调用 Seedance 生成 / 重做本镜' });
  const dialog = page.getByRole('dialog', { name: /确认调用云端视频模型/ });
  const batch = dialog.getByRole('checkbox', { name: /本项目连续授权 10 次/ });
  await generate.click();
  await expect(batch).not.toBeChecked();
  expect(await posts()).toBe(0);
  await batch.check();
  await dialog.getByText('确认连续授权并生成').click();
  await expect(page.getByText('本项目连续授权剩余 9 次')).toBeVisible();
  await page.getByLabel('镜头时长').selectOption('8');
  await generate.click();
  await expect(dialog).toContainText('超出原授权范围');
  await dialog.getByText('取消').click();
  expect(await posts()).toBe(1);
  await page.getByLabel('镜头时长').selectOption('5');
  await page.getByRole('button', { name: '新建广告视频' }).click();
  await tab.click();
  await generate.click();
  await expect(batch).not.toBeChecked();
  await dialog.getByText('取消').click();
  await page.getByRole('button', { name: '授权测试', exact: true }).click();
  await tab.click();
  await expect(page.getByText('本项目连续授权剩余 9 次')).toBeVisible();
  for (let i = 2; i <= 10; i++) {
    await generate.click();
    await expect.poll(posts).toBe(i);
    await expect(generate).toBeEnabled();
  }
  await generate.click();
  await expect(dialog).toContainText('连续授权次数已用完');
  expect(await posts()).toBe(10);
  await batch.check();
  await page.screenshot({ path: testInfo.outputPath('video-renewal.png') });
  await dialog.getByText('确认连续授权并生成').click();
  await expect(page.getByText('本项目连续授权剩余 9 次')).toBeVisible();
  await page.getByRole('button', { name: '撤销连续授权' }).click();
  await expect(page.getByText(/已撤销连续授权/)).toBeVisible();
  await generate.click();
  await expect(batch).not.toBeChecked();
  await dialog.getByText('取消').click();
  expect(await posts()).toBe(11);
});

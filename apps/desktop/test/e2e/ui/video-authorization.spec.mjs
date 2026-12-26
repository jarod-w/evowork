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
          title: '镜头 1',
          narration: '产品展示',
          prompt: '产品缓慢旋转',
          resolution: '720p',
          durationSec: 5,
          generateAudio: false,
          included: true,
          referenceImageRefs: [],
          referenceImageNames: [],
          referencePreviewUrls: [],
          operationId: null,
        },
      ],
    });
    await window.evowork.saveVideoStudioProject({
      title: '隔离项目',
      workspacePath,
      aspectRatio: '16:9',
      resolution: '720p',
      scriptText: '另一个产品',
      scriptStyle: 'hook',
      targetDurationSec: 5,
      subtitles: [],
      shots: [
        {
          id: 'S1',
          title: '镜头 1',
          narration: '另一个产品',
          prompt: '桌面静态展示',
          resolution: '720p',
          durationSec: 5,
          generateAudio: false,
          included: true,
          referenceImageRefs: [],
          referenceImageNames: [],
          referencePreviewUrls: [],
          operationId: null,
        },
      ],
    });
  }, workspace);

  await page.getByRole('button', { name: '视频工作室', exact: true }).click();
  await page.locator('.ew-vs-vid-open', { hasText: '授权测试' }).click();
  await expect(page.getByRole('heading', { name: '生成镜头' })).toBeVisible();

  await page.getByRole('button', { name: '打开镜头 1' }).click();
  const drawer = page.getByRole('complementary', { name: '镜头 1 设置' });
  const dialog = page.getByRole('dialog');
  const batch = dialog.getByRole('checkbox');

  await drawer.getByRole('button', { name: '只生成这个镜头' }).click();
  await expect(dialog).toBeVisible();
  await expect(batch).toBeChecked();
  expect(await posts()).toBe(0);
  await dialog.getByRole('button', { name: '确认并生成（含连续授权）' }).click();
  await expect(page.getByText(/已连续授权，剩 9 镜/)).toBeVisible();

  // 超出时长范围 → 重新确认
  await drawer.getByLabel('镜头时长').selectOption('8');
  await drawer.getByRole('button', { name: '按新设置重新生成' }).click();
  await expect(dialog).toContainText('超出原授权范围');
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(await posts()).toBe(1);
  await drawer.getByLabel('镜头时长').selectOption('5');

  // 切到另一个项目 → 授权隔离，必须重新确认
  await page.getByRole('button', { name: '返回视频工作室' }).click();
  await page.locator('.ew-vs-vid-open', { hasText: '隔离项目' }).click();
  await page.getByRole('button', { name: '打开镜头 1' }).click();
  await drawer.getByRole('button', { name: '只生成这个镜头' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();

  // 回到「授权测试」继续复用剩余 9 次（零弹窗）
  await page.getByRole('button', { name: '返回视频工作室' }).click();
  await page.locator('.ew-vs-vid-open', { hasText: '授权测试' }).click();
  // 已完成镜头会落到成片页，切回步骤「镜头」
  await page
    .getByRole('navigation', { name: '制作步骤' })
    .getByRole('button', { name: '镜头' })
    .click();
  await expect(page.getByText(/已连续授权，剩 9 镜/)).toBeVisible();
  await page.getByRole('button', { name: '打开镜头 1' }).click();

  for (let i = 2; i <= 10; i++) {
    await drawer.getByRole('button', { name: /重新生成/ }).click();
    await expect.poll(posts).toBe(i);
    await expect(drawer.getByRole('button', { name: /重新生成/ })).toBeEnabled();
  }

  // 第 11 次：次数用完重新弹出确认
  await drawer.getByRole('button', { name: /重新生成/ }).click();
  await expect(dialog).toContainText('连续授权次数已用完');
  expect(await posts()).toBe(10);
  await page.screenshot({ path: testInfo.outputPath('video-renewal.png') });
  await dialog.getByRole('button', { name: '确认并生成（含连续授权）' }).click();
  await expect(page.getByText(/已连续授权，剩 9 镜/)).toBeVisible();

  // 撤销连续授权后再次点击必须弹窗
  await page.locator('.ew-vs-auth-pill').getByRole('button', { name: '撤销' }).click();
  await expect(page.getByText('已撤销本视频连续授权')).toBeVisible();
  await drawer.getByRole('button', { name: /重新生成/ }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(await posts()).toBe(11);
});

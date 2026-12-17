import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, startTaskInWorkspace } from './fixtures.mjs';
import { scriptFileTools, settle } from './file-results-support.mjs';
import { localNodeCommand } from './shell-commands.mjs';

test('视频自动登记、过程折叠、播放和时间点批注', async ({ page, electronApp }) => {
  const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(12);
    const video = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const chunks = [];
    video.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((resolve) => {
      video.onstop = resolve;
    });
    video.start();
    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = i % 2 ? '#386' : '#625';
      ctx.fillRect(0, 0, 160, 90);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    video.stop();
    await done;
    stream.getTracks().forEach((track) => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  });
  writeFileSync(join(workspace, 'source.bin'), Buffer.from(bytes));
  await scriptFileTools(
    electronApp,
    'VIDEO-PREVIEW',
    [
      {
        tool: 'exec_command',
        args: {
          cmd: localNodeCommand(['-e', "require('fs').copyFileSync('source.bin','clip.webm')"]),
        },
      },
    ],
    '视频处理完毕',
  );
  await startTaskInWorkspace(page, electronApp, 'VIDEO-PREVIEW');
  await settle(page, '视频处理完毕', 24000);
  const pill = page.locator('button.ew-turn-status-pill').first();
  await expect(pill).toHaveAttribute('aria-expanded', 'false');
  await pill.click();
  await expect(page.locator('.ew-turn-trace')).toBeVisible();
  await pill.click();
  await expect(page.locator('.ew-turn-trace')).toHaveCount(0);
  const player = page.getByLabel('视频播放：clip.webm');
  await expect(player).toBeVisible({ timeout: 5000 });
  await player.evaluate(async (el) => {
    el.muted = true;
    await el.play();
  });
  await expect.poll(() => player.evaluate((el) => el.currentTime)).toBeGreaterThan(0.1);
  await player.evaluate((el) => el.pause());
  await page.locator('.ew-timeline-video-card .ew-timeline-artifact-main').click();
  const preview = page.getByLabel('视频预览：clip.webm');
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate((el) => el.readyState)).toBeGreaterThan(0);
  await preview.evaluate((el) => {
    el.currentTime = 1.1;
  });
  await expect.poll(() => preview.evaluate((el) => !el.seeking && el.currentTime >= 1)).toBe(true);
  const annotate = page.getByRole('button', { name: '添加批注' });
  await annotate.click();
  await expect(page.locator('.ew-file-annotation blockquote')).toHaveText('时间点 00:01');
  await annotate.click();
  await preview.evaluate((el) => {
    el.currentTime = 0;
  });
  await annotate.click();
  await expect(page.locator('.ew-file-annotation blockquote')).toHaveText('时间点 00:00', {
    timeout: 1500,
  });
  await page.getByLabel('批注内容').fill('调整开头');
  await page.getByRole('button', { name: '加入修改请求' }).click();
  await expect(page.getByLabel('需求输入')).toContainText('时间点 00:00');
});

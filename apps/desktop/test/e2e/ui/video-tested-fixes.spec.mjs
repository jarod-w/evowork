import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures.mjs';

test.use({
  desktopEnv: {
    EVOWORK_UI_VIDEO_FIXTURE: '1',
    EVOWORK_UI_VIDEO_PLAYABLE: '1',
    EVOWORK_AUDIT_DESKTOP_TENANT: '',
  },
});

async function selectCategory(page, label) {
  const nav = page.getByRole('navigation', { name: '设置分类' });
  if (await nav.isVisible()) await nav.getByRole('button', { name: label, exact: true }).click();
  else {
    await page.getByRole('button', { name: '设置分类', exact: true }).click();
    await page.getByRole('menuitem', { name: label, exact: true }).click();
  }
}

async function openSettings(page, label = '模型') {
  await page.getByRole('button', { name: /菜单$/ }).click();
  await page.getByRole('menuitem', { name: '设置', exact: true }).click();
  await selectCategory(page, label);
  await expect(page.getByRole('heading', { name: label, exact: true, level: 1 })).toBeVisible();
}

test('默认工作目录可保存品牌 VI，新增视频模型不抢默认，本机合成能写出成片', async ({
  page,
  electronApp,
}) => {
  const directory = await page.evaluate(() => window.evowork.getWorkingDirectory());
  expect(directory.isDefault).toBe(true);
  expect(existsSync(directory.path)).toBe(true);

  await openSettings(page, '模型');
  const fallback = page.getByRole('button', { name: /以明文文件保存/ });
  if (await fallback.isVisible()) {
    await fallback.click();
    await expect(fallback).toBeHidden();
  }
  await page.getByRole('tab', { name: '视频模型' }).click();
  await expect(page.getByRole('heading', { name: '视频模型' })).toBeVisible();

  await page.getByRole('button', { name: '配置品牌尾板' }).click();
  const brandDialog = page.getByRole('dialog', { name: '企业品牌包装（VI）' });
  await brandDialog.getByLabel('品牌名称').fill('默认目录品牌');
  await brandDialog.getByRole('button', { name: '保存品牌 VI' }).click();
  await expect(
    page.getByText(
      '企业品牌 VI 已保存到工作区 .evowork/brand-vi.json（仅本机合成使用，永不上传云端）。',
    ),
  ).toBeVisible();
  expect(existsSync(join(directory.path, '.evowork', 'brand-vi.json'))).toBe(true);
  expect(
    JSON.parse(readFileSync(join(directory.path, '.evowork', 'brand-vi.json'), 'utf8')).brandName,
  ).toBe('默认目录品牌');

  // 先添加默认 Seedance 2.5，再新增第二个模型不抢默认
  await page.getByRole('button', { name: /快速添加 Seedance 2\.5/ }).click();
  const firstDialog = page.getByRole('dialog', { name: '添加视频模型' });
  const firstKeyInput = firstDialog.getByLabel('视频模型 API Key');
  if (await firstKeyInput.isVisible()) await firstKeyInput.fill('test-video-key');
  await firstDialog.getByRole('button', { name: '保存视频模型' }).click();
  await expect(firstDialog).toBeHidden();

  const before = await page.evaluate(() => window.evowork.getVideoSettings());
  await page.getByRole('button', { name: '添加视频模型' }).click();
  const addDialog = page.getByRole('dialog', { name: '添加视频模型' });
  await addDialog.getByLabel('视频模型显示名称').fill('Seedance 2.6 Flash（快速试跑）');
  await addDialog.getByLabel('视频上游模型 ID').fill('doubao-seedance-2-6-flash-261215');
  const secondKeyInput = addDialog.getByLabel('视频模型 API Key');
  if (await secondKeyInput.isVisible()) await secondKeyInput.fill('test-video-key-2');
  await expect(addDialog.locator('#settings-video-set-default')).not.toBeChecked();
  await addDialog.getByRole('button', { name: '保存视频模型' }).click();
  await expect(page.getByText('视频模型已添加并生效，新任务即可使用。')).toBeVisible();
  const afterAdd = await page.evaluate(() => window.evowork.getVideoSettings());
  expect(afterAdd.model).toBe(before.model);
  expect(afterAdd.configuredModels).toHaveLength((before.configuredModels?.length ?? 0) + 1);
  await expect(page.getByText('Seedance 2.6 Flash（快速试跑）')).toBeVisible();
  await expect(
    page.locator('.ew-settings-model-row').filter({ hasText: 'Seedance 2.5' }).getByText('默认'),
  ).toBeVisible();

  await page.evaluate(async (workspacePath) => {
    const { model, baseUrl } = await window.evowork.getVideoSettings();
    await window.evowork.saveVideoSettings({ enabled: true, model, baseUrl });
    await window.evowork.saveVideoStudioProject({
      title: '合成修复验证',
      workspacePath,
      aspectRatio: '16:9',
      resolution: '720p',
      scriptText: '产品展示',
      scriptStyle: 'hook',
      targetDurationSec: 5,
      subtitles: [],
      voiceEnabled: false,
      shots: [
        {
          id: 'S1',
          title: '镜头 1',
          narration: '产品展示',
          prompt: '产品缓慢旋转',
          resolution: '720p',
          durationSec: 5,
          generateAudio: true,
          included: true,
          referenceImageRefs: [],
          referenceImageNames: [],
          referencePreviewUrls: [],
          operationId: null,
        },
      ],
    });
  }, directory.path);

  await page.getByRole('button', { name: '视频工作室', exact: true }).click();
  await page.locator('.ew-vs-vid-open', { hasText: '合成修复验证' }).click();
  await expect(page.getByRole('heading', { name: '生成镜头' })).toBeVisible();
  await page.getByRole('button', { name: '生成 1 个镜头' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '确认并生成（含连续授权）' }).click();
  await expect(page.getByText('1 个镜头都好了')).toBeVisible({ timeout: 60_000 });
  expect(await electronApp.evaluate(() => globalThis.__evoworkE2E.videoPosts())).toBe(1);

  await page.getByRole('button', { name: '下一步：成片' }).click();
  await page.getByRole('button', { name: '合成视频' }).click();
  await expect(page.getByText('已在本机合成新版本（不收费）')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/VIDEO_FFMPEG_FAILED|本机合成失败/)).toHaveCount(0);
  const compositions = join(directory.path, 'artifacts', 'videos', 'compositions');
  const renders = readdirSync(compositions, { recursive: true })
    .map((name) => join(compositions, String(name)))
    .filter((path) => path.endsWith('render_v1.mp4'));
  expect(renders).toHaveLength(1);
  expect(statSync(renders[0]).size).toBeGreaterThan(1000);
});

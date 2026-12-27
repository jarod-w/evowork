/**
 * 导演级脚本工作室真实模型全链路 Playwright 验收：
 * - DeepSeek Flash (deepseek-flash @ https://api.deepseek.com/)：两段式看图+导演策划、单镜 AI 丰富、AI 改旁白对照与撤销
 * - 火山方舟 Seedance 2.5：继承全局一致性总纲 + 参考图真实出片
 * - 本机 FFmpeg：零费用成片合成与播放验证
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './fixtures.mjs';

const seedance25 = 'doubao-seedance-2-5-260628';
const seedance26Flash = 'doubao-seedance-2-6-flash-261215';

test.use({
  realModel: true,
  hostGateway: true,
  registerModels: true,
  desktopEnv: {
    EVOWORK_AUDIT_DESKTOP_TENANT: '',
    EVOWORK_UI_MODEL_PRESET: 'deepseek-flash-root',
    ...(process.env.EVOWORK_FFMPEG_BIN
      ? { EVOWORK_FFMPEG_BIN: process.env.EVOWORK_FFMPEG_BIN }
      : {}),
    ...(process.env.ARK_API_KEY ? { ARK_API_KEY: process.env.ARK_API_KEY } : {}),
    ...(process.env.ARK_VIDEO_API_KEY
      ? { ARK_VIDEO_API_KEY: process.env.ARK_VIDEO_API_KEY }
      : process.env.ARK_API_KEY
        ? { ARK_VIDEO_API_KEY: process.env.ARK_API_KEY }
        : {}),
  },
});
test.describe.configure({ retries: 0, timeout: 600_000 });

test('导演级脚本工作室全链路真实模型验收（DeepSeek Flash + Seedance + FFmpeg）', async ({
  page,
  electronApp,
}, info) => {
  const shotPath = (name) => {
    if (process.env.EVOWORK_PW_SHOTS_DIR) {
      mkdirSync(process.env.EVOWORK_PW_SHOTS_DIR, { recursive: true });
      return join(process.env.EVOWORK_PW_SHOTS_DIR, name);
    }
    return info.outputPath(name);
  };
  if (!process.env.ARK_API_KEY && !process.env.ARK_VIDEO_API_KEY) {
    throw new Error('需要 ARK_API_KEY 或 ARK_VIDEO_API_KEY');
  }

  // 1. 配置 Seedance 2.5（默认）与 Seedance 2.6 Flash
  await page.evaluate(
    async ({ m25, m26 }) => {
      await window.evowork.upsertVideoModel({
        provider: 'ark-seedance',
        name: 'Seedance 2.5',
        upstreamModel: m25,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
        setAsDefault: true,
      });
      await window.evowork.upsertVideoModel({
        provider: 'ark-seedance',
        name: 'Seedance 2.6 Flash',
        upstreamModel: m26,
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
        setAsDefault: false,
      });
    },
    { m25: seedance25, m26: seedance26Flash },
  );
  const settings = await page.evaluate(() => window.evowork.getVideoSettings());
  expect(settings.hasKey).toBe(true);
  expect(settings.configuredModels?.length).toBeGreaterThanOrEqual(2);

  // 生成本地 640x360 参考图（满足 Seedance I2V ≥300px 尺寸要求，且具清晰红帽/蓝椅视觉元素供 DeepSeek Flash 识图）
  const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  const refImgPath = join(workspace, 'mom-son-sample.png');
  const pngBytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    // 明亮候机厅背景与深蓝座椅
    ctx.fillStyle = '#d9e6f2';
    ctx.fillRect(0, 0, 640, 220);
    ctx.fillStyle = '#1e3a68';
    ctx.fillRect(0, 220, 640, 140);
    // 左人物（浅灰卫衣 + 红白圣诞帽）
    ctx.fillStyle = '#c8ccd0';
    ctx.fillRect(150, 180, 120, 150);
    ctx.fillStyle = '#f2c9a0';
    ctx.beginPath();
    ctx.arc(210, 145, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c92a2a';
    ctx.beginPath();
    ctx.moveTo(174, 125);
    ctx.lineTo(246, 125);
    ctx.lineTo(210, 70);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(170, 120, 80, 12);
    // 右人物（深藏青开衫 + 红白圣诞帽）
    ctx.fillStyle = '#1b2b4b';
    ctx.fillRect(360, 180, 120, 150);
    ctx.fillStyle = '#f2c9a0';
    ctx.beginPath();
    ctx.arc(420, 145, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c92a2a';
    ctx.beginPath();
    ctx.moveTo(384, 125);
    ctx.lineTo(456, 125);
    ctx.lineTo(420, 70);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(380, 120, 80, 12);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  writeFileSync(refImgPath, Buffer.from(pngBytes));

  // 2. 进入「视频工作室」首页，使用「母子出行短剧示例」+ 上传参考图
  await page.getByRole('button', { name: '视频工作室', exact: true }).click();
  await expect(page.getByRole('heading', { name: '想做一条什么视频？' })).toBeVisible();

  await page.getByRole('button', { name: '母子出行短剧示例' }).click();
  await expect(page.getByLabel('视频需求')).toHaveValue('帮我生成一个母子出行的视频');
  await expect(page.getByLabel('风格')).toHaveValue('drama');
  await page.getByLabel('时长').selectOption('15');
  await page.getByLabel('分辨率').selectOption('720p');
  await page.getByLabel('首页添加参考图片').setInputFiles(refImgPath);
  await expect(page.getByText('mom-son-sample.png')).toBeVisible();
  await page.screenshot({ path: shotPath('01-home-director.png'), fullPage: false });

  // 3. 点击「写脚本」触发真实两段式 AI 导演策划（DeepSeek Flash 看图识人 + 导演分镜）
  await page.getByRole('button', { name: '写脚本' }).click();
  await expect(page.getByRole('heading', { name: '确认脚本' })).toBeVisible({ timeout: 30_000 });
  // 等待两段式策划结束（「等待您确认」出现且「重新策划」按钮恢复可用）
  await expect(page.getByText('等待您确认')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: '重新策划' })).toBeEnabled({ timeout: 90_000 });

  // 校验左右双栏结构
  await expect(page.getByText('创作信息')).toBeVisible();
  await expect(page.getByText('创作进度')).toBeVisible();
  await expect(page.getByText('素材映射')).toBeVisible();
  await expect(page.getByText('生成目标')).toBeVisible();
  await expect(page.getByText('时间线继承')).toBeVisible();
  await expect(page.locator('.ew-vs-d-asset-card')).toContainText('mom-son-sample.png');
  await expect(page.locator('.ew-vs-d-entity').first()).toBeVisible();
  await expect(page.locator('.ew-vs-tl-row').first()).toBeVisible();

  const visionBadgeVisible = await page
    .getByText('视觉识别')
    .isVisible()
    .catch(() => false);
  const entityCount = await page.locator('.ew-vs-d-entity').count();
  const initialShotCount = await page.locator('.ew-vs-tl-row').count();
  const initialMasterText = (await page.getByLabel('生成目标总纲').textContent()) ?? '';
  const initialCutText = (await page.locator('.ew-vs-tl-head strong').textContent()) ?? '';
  await info.attach('after-ai-plan', {
    contentType: 'application/json',
    body: Buffer.from(
      JSON.stringify({
        visionBadgeVisible,
        entityCount,
        initialShotCount,
        initialCutText,
        masterPreview: initialMasterText.slice(0, 140),
      }),
    ),
  });
  expect(entityCount).toBeGreaterThanOrEqual(1);
  expect(initialShotCount).toBeGreaterThanOrEqual(2);
  expect(initialMasterText.length).toBeGreaterThan(20);
  await page.screenshot({ path: shotPath('02-director-script-studio.png') });

  // 4. 验证左改右联动、编译 Prompt 预览、零弹窗行内编辑与单镜 AI 丰富
  const firstEntityAppearance = page.locator('.ew-vs-d-entity textarea').first();
  const origAppearance = await firstEntityAppearance.inputValue();
  const updatedAppearance = `${origAppearance}，佩戴醒目红白绒边圣诞帽`;
  await firstEntityAppearance.fill(updatedAppearance);
  await expect(page.getByLabel('生成目标总纲')).toContainText('佩戴醒目红白绒边圣诞帽');

  await page.getByRole('button', { name: '查看编译 Prompt' }).click();
  await expect(page.locator('.ew-vs-compiled-pre')).toBeVisible();
  await expect(page.locator('.ew-vs-compiled-pre')).toContainText('佩戴醒目红白绒边圣诞帽');

  // 展开第 1 镜行内细节编辑器（零弹窗）
  await page.getByRole('button', { name: '编辑细节' }).first().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('第 1 段时长').selectOption('4');
  await page.getByLabel('第 1 段景别').selectOption('特写');
  await expect(page.locator('.ew-vs-tl-head strong')).toContainText('4');
  await page.screenshot({ path: shotPath('03-inline-edit-and-compiled.png') });

  // 单镜「✨ 丰富」调用真实 DeepSeek Flash，等待真实完成提示
  const shot1PromptBefore = await page.getByLabel('第 1 段画面').inputValue();
  await page.getByRole('button', { name: '✨ 丰富' }).first().click();
  await expect(page.getByText(/已丰富镜头 1/)).toBeVisible({ timeout: 90_000 });
  const shot1PromptAfter = await page.getByLabel('第 1 段画面').inputValue();
  await info.attach('after-enrich-shot', {
    contentType: 'application/json',
    body: Buffer.from(
      JSON.stringify({
        beforeLen: shot1PromptBefore.length,
        afterLen: shot1PromptAfter.length,
        changed: shot1PromptAfter !== shot1PromptBefore,
      }),
    ),
  });
  expect(shot1PromptAfter.trim().length).toBeGreaterThan(10);

  // 5. 验证兼容原有的「让 AI 改旁白」→ 对照 → 采纳 → 撤销
  const say1 = page.getByLabel('第 1 段旁白');
  const origSay1 = await say1.inputValue();
  await page.getByRole('button', { name: '让 AI 改旁白' }).click();
  await page.getByRole('menuitem', { name: '开头更抓人' }).click();
  await expect(page.locator('.ew-vs-compare')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: '用新版本' }).click();
  await expect(page.getByRole('button', { name: '撤销上次改写' })).toBeVisible();
  await page.getByRole('button', { name: '撤销上次改写' }).click();
  await expect(say1).toHaveValue(origSay1);

  // 6. 为控制真实 Seedance 耗时与费用，裁剪到 1 个 4 秒 720p 镜头进入第 2 步
  while ((await page.locator('.ew-vs-tl-row').count()) > 1) {
    const n = await page.locator('.ew-vs-tl-row').count();
    await page.getByRole('button', { name: `删除第 ${n} 段` }).click();
  }
  await page.getByRole('button', { name: '下一步：镜头' }).click();
  await expect(page.getByRole('heading', { name: '生成镜头' })).toBeVisible();

  // 校验第 2 步继承了时间段与景别标签
  await expect(page.locator('.ew-vs-shot').first()).toContainText('0-4秒');
  await expect(page.locator('.ew-vs-shot').first()).toContainText('特写');

  await page.getByRole('button', { name: '打开镜头 1' }).click();
  const drawer = page.getByRole('complementary', { name: '镜头 1 设置' });
  await expect(drawer.getByLabel('镜头景别')).toHaveValue('特写');
  await expect(drawer.getByText('mom-son-sample.png')).toBeVisible();
  await expect(drawer.getByText(/全局主体与场景一致性总纲/)).toBeVisible();
  await drawer.locator('summary', { hasText: '更多设置' }).click();
  const envAudio = drawer.getByRole('checkbox', { name: '生成原片环境音' });
  if (await envAudio.isChecked()) await envAudio.uncheck();

  // 弹出唯一 K6 弹窗，验证总纲 + 参考图 + 规格提示
  await drawer.getByRole('button', { name: '只生成这个镜头' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(`1 份全局一致性总纲（锁定 ${entityCount} 个主体）`);
  await expect(dialog).toContainText('mom-son-sample.png');
  await expect(dialog).toContainText('720p');
  await expect(dialog).toContainText('4 秒');
  await page.screenshot({ path: shotPath('04-k6-dialog-with-master.png') });

  // 确认并真实调用 Seedance 2.5 出片
  await dialog.getByRole('button', { name: '确认并生成（含连续授权）' }).click();
  await expect(page.locator('.ew-vs-shot').first().getByText('已完成')).toBeVisible({
    timeout: 300_000,
  });
  await page.screenshot({ path: shotPath('05-shot-completed.png') });

  // 7. 进入第 3 步「成片」，本机 FFmpeg 零费用合成并播放
  await page.getByRole('button', { name: '下一步：成片' }).click();
  await expect(page.getByRole('heading', { name: '合成视频' })).toBeVisible();
  await page.getByRole('button', { name: '合成视频' }).click();
  await expect(page.getByRole('heading', { name: '视频做好了' })).toBeVisible({
    timeout: 120_000,
  });
  const videoEl = page.locator('video').first();
  await expect(videoEl).toBeVisible();
  await expect(videoEl).toHaveAttribute('src', /http:\/\/127\.0\.0\.1:\d+\/media\//);
  await page.screenshot({ path: shotPath('06-final-composed.png') });
});

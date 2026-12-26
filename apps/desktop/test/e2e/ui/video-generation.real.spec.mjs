/** 真实模型全功能验收（DeepSeek Flash + 火山方舟 Seedance + 本机 FFmpeg）。密钥仅从进程环境读取，不写盘。 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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
test.describe.configure({ retries: 0, timeout: 900_000 });

test('视频工作室全流程真实模型验收：首页写脚本 → AI 改写与撤销 → Seedance 真实出片 → 单镜播放与连续授权 → 本机合成多版本回放 → 首页删除撤销', async ({
  page,
  electronApp,
}, info) => {
  if (!process.env.ARK_API_KEY && !process.env.ARK_VIDEO_API_KEY) {
    throw new Error('需要 ARK_API_KEY 或 ARK_VIDEO_API_KEY');
  }

  // 1. 配置 Seedance 2.5（默认）与 Seedance 2.6 Flash 两个真实模型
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

  // 生成一张真实的本地 640x360 PNG 产品示意参考图（满足火山方舟 I2V ≥300px 尺寸要求）
  const workspace = await electronApp.evaluate(() => globalThis.__evoworkE2E.workspace);
  const refImgPath = join(workspace, 'evopod-sample.png');
  const pngBytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#cfd6d3';
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = '#a9b4af';
    ctx.fillRect(0, 240, 640, 120);
    ctx.fillStyle = '#1f4538';
    ctx.fillRect(220, 110, 200, 150);
    ctx.fillStyle = '#8fe0bf';
    ctx.beginPath();
    ctx.arc(320, 185, 22, 0, Math.PI * 2);
    ctx.fill();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  writeFileSync(refImgPath, Buffer.from(pngBytes));

  // 2. 进入「视频工作室」首页，验证模型/分辨率能力联动（4K 置灰，2.6 不支持 480p）与本地图片上传
  await page.getByRole('button', { name: '视频工作室', exact: true }).click();
  await expect(page.getByRole('heading', { name: '想做一条什么视频？' })).toBeVisible();

  await page.getByLabel('首页添加参考图片').setInputFiles(refImgPath);
  await expect(page.getByText('evopod-sample.png')).toBeVisible();

  const homeResSelect = page.getByLabel('分辨率');
  await expect(homeResSelect.locator('option[value="4K"]')).toBeDisabled();
  await homeResSelect.selectOption('480p');
  await page.getByLabel('视频模型').selectOption({ label: 'Seedance 2.6 Flash' });
  await expect(page.getByText(/不支持 480p/)).toBeVisible();
  await expect(homeResSelect.locator('option[value="480p"]')).toBeDisabled();
  await page.getByLabel('视频模型').selectOption({ label: 'Seedance 2.5' });
  await homeResSelect.selectOption('720p');
  await page.getByLabel('时长').selectOption('10');

  await page
    .getByLabel('视频需求')
    .fill('智能降噪蓝牙耳机新品发布，主打清晰会议通话与长续航，面向企业办公人群。');
  await page.screenshot({ path: info.outputPath('01-home-composer.png') });

  // 3. 点击「写脚本」调用真实 DeepSeek deepseek-flash 生成分镜脚本
  await page.getByRole('button', { name: '写脚本' }).click();
  await expect(page.getByRole('heading', { name: '确认脚本' })).toBeVisible({ timeout: 60_000 });
  const say1 = page.getByLabel('第 1 段旁白');
  await expect(say1).not.toHaveValue('');
  const originalSay1 = await say1.inputValue();

  // 测试新增一段、下移/上移、删除多余段
  await page.getByRole('button', { name: '添加一段' }).click();
  const rowCountAfterAdd = await page.locator('.ew-vs-row:not(.ew-vs-row-th)').count();
  expect(rowCountAfterAdd).toBeGreaterThanOrEqual(3);
  await page.getByRole('button', { name: `删除第 ${rowCountAfterAdd} 段` }).click();
  await page.getByRole('button', { name: '第 1 段下移' }).click();
  await page.getByRole('button', { name: '第 2 段上移' }).click();

  // 4. 调用真实 DeepSeek deepseek-flash AI 改写旁白 → 验证对照 → 采纳 → 撤销上次改写
  await page.getByRole('button', { name: '让 AI 改旁白' }).click();
  await page.getByRole('menuitem', { name: '开头更抓人' }).click();
  await expect(page.locator('.ew-vs-compare')).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: info.outputPath('02-script-ai-diff.png') });
  await page.getByRole('button', { name: '用新版本' }).click();
  await expect(page.getByRole('button', { name: '撤销上次改写' })).toBeVisible();
  const rewrittenSay1 = await say1.inputValue();
  expect(rewrittenSay1.trim().length).toBeGreaterThan(0);

  await page.getByRole('button', { name: '撤销上次改写' }).click();
  await expect(say1).toHaveValue(originalSay1);

  // 为控制真实 Seedance 耗时与费用，保留 1 个清晰简短的镜头进入第 2 步
  while ((await page.locator('.ew-vs-row:not(.ew-vs-row-th)').count()) > 1) {
    const n = await page.locator('.ew-vs-row:not(.ew-vs-row-th)').count();
    await page.getByRole('button', { name: `删除第 ${n} 段` }).click();
  }
  await page
    .getByLabel('第 1 段画面')
    .fill('晴朗自然光极简桌面，深绿色蓝牙耳机盒居中，镜头缓慢平滑推近，不要文字');
  await page.getByRole('button', { name: '下一步：镜头' }).click();
  await expect(page.getByRole('heading', { name: '生成镜头' })).toBeVisible();

  // 5. 第 2 步：检查抽屉（参考图已继承、4s 720p 无声）、验证唯一 K6 弹窗取消零提交 → 确认后真实调用 Seedance 2.5
  await page.getByRole('button', { name: '打开镜头 1' }).click();
  const drawer = page.getByRole('complementary', { name: '镜头 1 设置' });
  await expect(drawer.getByText('evopod-sample.png')).toBeVisible();
  await drawer.getByLabel('镜头时长').selectOption('4');
  await drawer.locator('summary', { hasText: '更多设置' }).click();
  const envAudio = drawer.getByRole('checkbox', { name: '生成原片环境音' });
  if (await envAudio.isChecked()) await envAudio.uncheck();

  await drawer.getByRole('button', { name: '只生成这个镜头' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('evopod-sample.png');
  await expect(dialog).toContainText('720p');
  await expect(dialog).toContainText('4 秒');
  await page.screenshot({ path: info.outputPath('03-shots-k6-dialog.png') });

  // 先取消验证零调用
  await dialog.getByRole('button', { name: '取消' }).click();
  const projectsNow = await page.evaluate(() => window.evowork.listVideoStudioProjects());
  const projectId = projectsNow[0].id;
  const opsBefore = await page.evaluate(
    (id) => window.evowork.getVideoOperations({ threadId: id }),
    projectId,
  );
  expect(opsBefore).toHaveLength(0);

  // 真正确认并生成（含 10 镜连续授权）
  await drawer.getByRole('button', { name: '只生成这个镜头' }).click();
  await dialog.getByRole('button', { name: '确认并生成（含连续授权）' }).click();

  // 等待真实火山方舟 Seedance 2.5 完成并落盘
  const deadline = Date.now() + 600_000;
  let completedShotOp;
  while (Date.now() < deadline) {
    const rows = await page.evaluate(
      (id) => window.evowork.getVideoOperations({ threadId: id }),
      projectId,
    );
    const current = rows.find((o) => o.operationKind !== 'compose_local');
    if (current && ['failed', 'cancelled', 'outcomeUnknown'].includes(current.status)) {
      throw new Error('VIDEO_' + current.status + '_' + (current.errorCode ?? ''));
    }
    if (current?.status === 'completed') {
      completedShotOp = current;
      break;
    }
    await page.waitForTimeout(3000);
  }
  expect(completedShotOp, '真实 Seedance 镜头应生成完成').toMatchObject({ status: 'completed' });

  // 校验真实 MP4 文件头 ftyp
  const results = await page.evaluate(
    (id) => window.evowork.getTaskResults({ threadId: id }),
    projectId,
  );
  const clipArtifact =
    results.artifacts.find((a) => a.id === completedShotOp.artifactId) ??
    results.artifacts.find((a) =>
      String(a.path ?? '')
        .toLowerCase()
        .endsWith('.mp4'),
    );
  expect(clipArtifact?.path).toBeTruthy();
  const mp4Bytes = readFileSync(clipArtifact.path);
  expect(mp4Bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
  writeFileSync(info.outputPath('seedance-real-clip.mp4'), mp4Bytes);

  // 验证连续授权余量显示、关闭抽屉后点卡片播放按钮直达播放、撤销连续授权
  await expect(page.getByText(/已连续授权，剩 9 镜/)).toBeVisible({ timeout: 30_000 });
  await drawer.getByRole('button', { name: '关闭' }).click();
  await page.getByRole('button', { name: '播放镜头 1' }).click();
  await expect(drawer.locator('video')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: info.outputPath('04-shot-completed-player.png') });

  // 撤销连续授权
  await page.locator('.ew-vs-auth-pill').getByRole('button', { name: '撤销' }).click();
  await expect(page.getByText('已撤销本视频连续授权')).toBeVisible();

  // 6. 第 3 步：成片预览、品牌片尾实时编辑、真实 FFmpeg 16:9 合成 v1 → 9:16 零费重渲 v2 → 历史版本回放对比
  await page.getByRole('button', { name: '下一步：成片' }).click();
  await expect(page.getByRole('heading', { name: '合成视频' })).toBeVisible();

  // 点片尾片段预览品牌尾板
  await page.getByRole('button', { name: '片尾' }).click();
  await expect(page.locator('.ew-vs-outro')).toBeVisible();

  // 关闭配音开关（本次无 TTS key，测本机 FFmpeg 纯合成）
  await page.locator('.ew-vs-opt summary', { hasText: '配音' }).click();
  const voiceChk = page.getByRole('checkbox', { name: '给视频配音' });
  if (await voiceChk.isChecked()) await voiceChk.uncheck();

  // 修改片尾品牌名
  await page.locator('.ew-vs-opt summary', { hasText: '片尾' }).click();
  await page.getByLabel('品牌名').fill('EvoWork 实测品牌');
  await expect(page.locator('.ew-vs-outro')).toContainText('EvoWork 实测品牌');

  // 合成版本 1（16:9，本机 FFmpeg ¥0）
  await page.getByRole('button', { name: '合成视频' }).click();
  await expect(page.getByText('视频做好了')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.ew-vs-screen video')).toBeVisible({ timeout: 20_000 });

  // 切换输出画幅为 9:16 竖屏，零费合成版本 2
  await page.locator('.ew-vs-opt summary', { hasText: '画幅' }).click();
  await page.getByLabel('输出画幅').selectOption('9:16');
  await page.getByRole('button', { name: '合成新版本' }).click();
  await expect(page.locator('.ew-vs-ver strong', { hasText: '版本 2' })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator('.ew-vs-ver strong', { hasText: '版本 1' })).toBeVisible();

  // 验证本机磁盘产出 render_v1.mp4 与 render_v2.mp4，且始终只调用过 1 次云端 Seedance
  const allOps = await page.evaluate(
    (id) => window.evowork.getVideoOperations({ threadId: id }),
    projectId,
  );
  expect(allOps.filter((o) => o.operationKind !== 'compose_local')).toHaveLength(1);
  expect(
    allOps.filter((o) => o.operationKind === 'compose_local' && o.status === 'completed'),
  ).toHaveLength(2);
  const projectMeta = (await page.evaluate(() => window.evowork.listVideoStudioProjects())).find(
    (p) => p.id === projectId,
  );
  const effectiveDir = projectMeta?.workspacePath || workspace;
  const compDir = join(effectiveDir, 'artifacts', 'videos', 'compositions');
  expect(existsSync(compDir)).toBe(true);
  const renders = readdirSync(compDir, { recursive: true })
    .map((f) => join(compDir, String(f)))
    .filter((p) => /render_v[12]\.mp4$/.test(p));
  expect(renders.length).toBeGreaterThanOrEqual(2);
  for (const file of renders) expect(statSync(file).size).toBeGreaterThan(1000);

  // 点击版本 1 的「回放」验证版本对比回看
  const v1Row = page.locator('.ew-vs-ver').filter({ hasText: '版本 1' });
  await v1Row.getByRole('button', { name: '回放' }).click();
  await expect(page.locator('.ew-vs-ver-banner')).toContainText('版本 1');
  await page.screenshot({ path: info.outputPath('05-final-versions-replay.png') });
  await page.getByRole('button', { name: '回到当前预览' }).click();

  // 7. 返回首页验证「我的视频」封面与状态，并验证删除无弹窗 + 底部撤销恢复
  await page.getByRole('button', { name: '返回视频工作室' }).click();
  await expect(page.getByRole('heading', { name: '我的视频' })).toBeVisible();
  await expect(page.locator('.ew-vs-vid').first()).toContainText('已出片');
  await page.screenshot({ path: info.outputPath('06-home-history.png') });

  const firstTitle = await page.locator('.ew-vs-vid strong').first().textContent();
  await page.locator('.ew-vs-vid-del').first().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText(`已删除「${firstTitle}」`)).toBeVisible();
  await page.locator('.ew-vs-toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('.ew-vs-vid strong', { hasText: firstTitle ?? '' })).toBeVisible();
});

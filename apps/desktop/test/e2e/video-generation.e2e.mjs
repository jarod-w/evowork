/** 真 Electron + 真内核 + 视频 MCP + 本机 MP4 产物与受控预览；模型和服务商为确定性夹具，不产生费用。 */
import { chmodSync, existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app } from 'electron';
import { bootApp, createE2EHome, writeKernelConfig } from './harness/boot.mjs';
import { createFakeGateway } from './harness/fake-gateway.mjs';
import { waitFor, removeE2EHome, createRunner } from './harness/runner.mjs';

const { stage, report } = createRunner({
  stagePrefix: '__EVOWORK_VIDEO_E2E_STAGE__',
  resultPrefix: '__EVOWORK_VIDEO_E2E__',
});

stage('loaded');
const repoRoot = process.env.EVOWORK_E2E_REPO_ROOT;
const appServerPath = process.env.EVOWORK_APP_SERVER;
const created = createE2EHome('evowork-videos-e2e-');
const home = realpathSync(created.home);
const workspace = realpathSync(created.workspace);
const kernelHome = realpathSync(created.kernelHome);

const VALID_MP4 = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
  0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
]);

let paidCalls = 0;
let pollCalls = 0;
let directoryCalls = 0;
let downloadCalls = 0;
let ttsCalls = 0;
let lastVideoRefImageCount = 0;
const FAKE_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10]);
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const gateway = createFakeGateway({
  turnMarker: 'unused first hold marker',
  videoRoute: async (req, res, pathname) => {
    if (req.method === 'POST' && pathname === '/v1/evowork/tts-synthesize') {
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      ttsCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          audioBase64: FAKE_MP3.toString('base64'),
          format: 'mp3',
          durationMs: 1800,
          voice: body.voice ?? 'zh_female_shuangkuaisisi_moon_bigtts',
        }),
      );
      return;
    }
    if (req.method === 'GET' && pathname === '/v1/evowork/video-models') {
      directoryCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          models: [
            {
              id: 'doubao-seedance-2-5-260628',
              name: 'Seedance 2.5',
              available: true,
              evidence: 'directory',
            },
          ],
        }),
      );
      return;
    }
    if (req.method === 'POST' && pathname === '/v1/evowork/video-operations') {
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      paidCalls += 1;
      lastVideoRefImageCount = Array.isArray(body.referenceImages)
        ? body.referenceImages.length
        : 0;
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          providerTaskId: `task_seedance_${paidCalls}`,
          status: 'queued',
          model: body.model,
        }),
      );
      return;
    }
    if (req.method === 'GET' && pathname.endsWith('/download')) {
      downloadCalls += 1;
      res
        .writeHead(200, {
          'content-type': 'video/mp4',
          'content-length': String(VALID_MP4.length),
        })
        .end(VALID_MP4);
      return;
    }
    if (req.method === 'GET' && pathname.startsWith('/v1/evowork/video-operations/')) {
      const taskId = pathname.split('/').pop();
      pollCalls += 1;
      const status = pollCalls === 1 ? 'running' : 'succeeded';
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          providerTaskId: taskId,
          status,
          hasDownload: status === 'succeeded',
        }),
      );
      return;
    }
    res.writeHead(404).end();
  },
});

let booted;
async function runAll() {
  try {
    const baseUrl = await gateway.listen();
    writeKernelConfig(
      kernelHome,
      `model_provider = "evowork"
default_permissions = "evowork-workspace"
approval_policy = "never"
[model_providers.evowork]
name = "E2E Gateway"
base_url = "${baseUrl}"
wire_api = "responses"
env_key = "EVOWORK_GATEWAY_TOKEN"
[permissions.evowork-workspace]
extends = ":workspace"
`,
    );

    const fakeFfmpeg = join(home, 'fake-ffmpeg.sh');
    writeFileSync(
      fakeFfmpeg,
      [
        '#!/bin/sh',
        'out=""',
        'for arg in "$@"; do out="$arg"; done',
        'case "$out" in',
        '  *.jpg) printf \'\\377\\330\\377\\340\\000\\020JFIF\' > "$out" ;;',
        '  *) printf \'\\000\\000\\000\\030ftypisom\\000\\000\\002\\000isommp41\' > "$out" ;;',
        'esac',
      ].join('\n') + '\n',
      'utf8',
    );
    chmodSync(fakeFfmpeg, 0o755);

    stage('booting');
    booted = await bootApp({
      repoRoot,
      appServerPath,
      home,
      hostEnv: {
        EVOWORK_GATEWAY_TOKEN: 'e2e-only-token',
        ARK_API_KEY: 'e2e-only-key',
        EVOWORK_VIDEO_POLL_MS: '80',
        EVOWORK_FFMPEG_BIN: fakeFfmpeg,
        EVOWORK_AUDIT_DESKTOP_TENANT: '',
      },
      show: true,
      captureKernelProcess: true,
    });
    const { evaluate, host } = booted;
    stage('booted');

    await evaluate(
      `window.__videoApprovals=[];window.__videoEvents=[];window.evowork.onPendingApprovals(a=>window.__videoApprovals=a);window.evowork.onUiEvent(e=>window.__videoEvents.push(e));true;`,
    );

    const saved = await evaluate(
      `window.evowork.saveVideoSettings({enabled:true,model:'doubao-seedance-2-5-260628',baseUrl:'https://ark.cn-beijing.volces.com/api/v3/',ttsEnabled:true,ttsMode:'volcengine-v1',ttsAppId:'e2e-app'})`,
    );
    if (
      !saved.enabled ||
      !saved.ttsEnabled ||
      saved.keySource !== 'shared-ark' ||
      !saved.ffmpegAvailable ||
      saved.ffmpegSource !== 'env'
    ) {
      throw new Error(`VIDEO_SETTINGS_UNEXPECTED:${JSON.stringify(saved)}`);
    }

    const verifyText = await evaluate(`window.evowork.verifyVideoConnection()`);
    if (directoryCalls !== 1 || paidCalls !== 0 || !String(verifyText).includes('验证通过')) {
      throw new Error('VIDEO_VERIFY_FAILED');
    }

    // 验证桌面端品牌 VI 可视化表单 IPC（自动写入工作区 .evowork/brand-vi.json）
    const brandSaved = await evaluate(
      `window.evowork.saveVideoBrandVi(${JSON.stringify({
        workspacePath: workspace,
        brandName: 'EvoWork 智造',
        slogan: 'AI 驱动的办公生产力',
        ctaText: '扫码预约演示',
      })})`,
    );
    const brandRead = await evaluate(
      `window.evowork.getVideoBrandVi(${JSON.stringify({ workspacePath: workspace })})`,
    );
    if (brandSaved.brandName !== 'EvoWork 智造' || brandRead.ctaText !== '扫码预约演示') {
      throw new Error(`VIDEO_BRAND_VI_IPC_FAILED:${JSON.stringify({ brandSaved, brandRead })}`);
    }

    const project = await evaluate(
      `window.evowork.createProject({name:'Videos E2E',path:${JSON.stringify(workspace)}})`,
    );
    if (!project.ok) throw new Error('PROJECT_NOT_CREATED');
    const workspaceId = project.projectId ?? project.projects[0]?.id;

    let videoThread;
    async function run(marker, tool, args, accept) {
      stage(marker);
      const beforeCalls = paidCalls;
      gateway.scriptWhen(marker, (v) => v.text.includes(marker), {
        tool: (body) => {
          const parsed = JSON.parse(body);
          const names = (list) => list.flatMap((e) => (e.tools ? names(e.tools) : [e.name]));
          const name = names(parsed.tools ?? []).find((n) => n?.endsWith(tool));
          if (!name) throw new Error('VIDEO_TOOL_NOT_DISCOVERED');
          return name;
        },
        args,
      });
      const result = await evaluate(
        `window.evowork.send(${JSON.stringify({
          text: marker,
          modelId: 'e2e-model',
          workspaceId,
          modeId: 'full-access',
          ...(videoThread ? { threadId: videoThread } : {}),
        })})`,
      );
      if (!videoThread) videoThread = result.threadId;

      if (accept !== null) {
        const card = await waitFor(
          () =>
            evaluate(
              `window.__videoApprovals.find(a=>a.threadId===${JSON.stringify(result.threadId)} && a.kind==='mcp' && a.options?.some(o=>o.id==='确认本次上传与费用'))`,
            ),
          '视频费用确认没有出现',
          30000,
        );
        if (paidCalls !== beforeCalls) throw new Error('PAID_BEFORE_APPROVAL');

        await evaluate(
          `window.evowork.decideApproval(${JSON.stringify({
            id: card.id,
            decision: accept ? 'accept' : 'decline',
            ...(accept
              ? { optionId: accept === 'batch' ? '本任务连续授权 10 次' : '确认本次上传与费用' }
              : {}),
          })})`,
        );
      }
      await waitFor(
        () =>
          evaluate(
            `window.__videoEvents.some(e=>e.type==='turn-completed'&&e.taskId===${JSON.stringify(result.threadId)})`,
          ),
        '视频回合未结束',
        30000,
      );
      return await evaluate(
        `window.evowork.getVideoOperations({threadId:${JSON.stringify(result.threadId)}})`,
      );
    }

    stage('generating-video');
    const rows = await run(
      'VIDEO_GEN',
      'video_clip_submit',
      {
        prompt: '新品智能会议麦克风极简桌面微距环绕光影镜头',
        resolution: '1080p',
        aspectRatio: '16:9',
        durationSec: 5,
        generateAudio: true,
        shotId: 'S1',
      },
      'batch',
    );
    const first = rows.find((o) => o.status === 'completed');
    if (!first || paidCalls !== 1 || pollCalls < 2 || downloadCalls !== 1) {
      throw new Error(
        `VIDEO_NOT_DELIVERED:${JSON.stringify({ paidCalls, pollCalls, downloadCalls, rows })}`,
      );
    }

    const results = await evaluate(
      `window.evowork.getTaskResults({threadId:${JSON.stringify(videoThread)}})`,
    );
    if (!results.artifacts.some((a) => a.id === first.artifactId && a.artifactType === 'video')) {
      throw new Error('VIDEO_ARTIFACT_NOT_INDEXED');
    }

    const preview = await evaluate(
      `window.evowork.readResultPreview({artifactId:${JSON.stringify(first.artifactId)}})`,
    );
    if (preview.kind !== 'video' || !preview.content?.startsWith('http://127.0.0.1:')) {
      throw new Error(`VIDEO_PREVIEW_MISSING:${JSON.stringify(preview)}`);
    }

    // V2.5 受控商业旁白配音（审批确认后调用网关 TTS，输出 voiceover_v1.m4a + 对齐 subtitles_v1.srt）
    await evaluate('window.__videoEvents=[]');
    await run(
      'VIDEO_VOICEOVER',
      'video_voiceover_synthesize',
      {
        script: '新品首发，智能降噪升级。限时特惠 299 元。',
        voice: 'zh_female_shuangkuaisisi_moon_bigtts',
      },
      true,
    );
    if (
      ttsCalls !== 2 ||
      !existsSync(
        join(workspace, 'artifacts', 'videos', 'voiceovers', videoThread, 'voiceover_v1.m4a'),
      ) ||
      !existsSync(
        join(workspace, 'artifacts', 'videos', 'voiceovers', videoThread, 'subtitles_v1.srt'),
      )
    ) {
      throw new Error(`VIDEO_VOICEOVER_FAILED:${JSON.stringify({ ttsCalls })}`);
    }

    // V2 本机 FFmpeg 品牌合成 + 改稿零云端费重渲（版本递增 render_v1 / render_v2，不覆写）
    await evaluate('window.__videoEvents=[]');
    const afterV1Compose = await run(
      'VIDEO_COMPOSE_V1',
      'video_compose_local',
      {
        clipRefs: [first.id],
        aspectRatio: '9:16',
        resolution: '1080p',
        title: '新品首发竖版广告',
        subtitles: [{ startSec: 0.2, endSec: 2.5, text: '新品首发 降噪升级' }],
        outro: { slogan: '限时首发价 ¥299' },
      },
      null,
    );
    const compose1 = afterV1Compose.find(
      (o) => o.operationKind === 'compose_local' && o.status === 'completed',
    );
    const resultsAfterV1 = await evaluate(
      `window.evowork.getTaskResults({threadId:${JSON.stringify(videoThread)}})`,
    );
    const compose1Artifact = resultsAfterV1.artifacts.find(
      (a) => a.id === compose1?.artifactId && a.artifactType === 'video',
    );
    if (
      !compose1 ||
      !compose1Artifact?.path?.endsWith('render_v1.mp4') ||
      !compose1.posterUrl?.startsWith('http://127.0.0.1:') ||
      paidCalls !== 1 ||
      !existsSync(join(dirname(compose1Artifact.path), 'poster_v1.jpg')) ||
      !existsSync(join(dirname(compose1Artifact.path), 'subtitles_v1.srt')) ||
      !existsSync(join(dirname(compose1Artifact.path), 'storyboard_v1.json'))
    ) {
      throw new Error(
        `VIDEO_COMPOSE_V1_FAILED:${JSON.stringify({ paidCalls, afterV1Compose, compose1Artifact })}`,
      );
    }
    const compose1Preview = await evaluate(
      `window.evowork.readResultPreview({artifactId:${JSON.stringify(compose1.artifactId)}})`,
    );
    if (compose1Preview.kind !== 'video') {
      throw new Error(`VIDEO_COMPOSE_PREVIEW_MISSING:${JSON.stringify(compose1Preview)}`);
    }

    await evaluate('window.__videoEvents=[]');
    const afterV2Compose = await run(
      'VIDEO_COMPOSE_V2',
      'video_compose_local',
      {
        clipRefs: [first.id],
        aspectRatio: '9:16',
        resolution: '1080p',
        title: '新品首发竖版广告',
        subtitles: [{ startSec: 0.2, endSec: 2.5, text: '新品首发 限时直降' }],
        outro: { slogan: '限时首发价 ¥199' },
      },
      null,
    );
    const compose2 = afterV2Compose.find(
      (o) =>
        o.operationKind === 'compose_local' && o.status === 'completed' && o.id !== compose1.id,
    );
    const resultsAfterV2 = await evaluate(
      `window.evowork.getTaskResults({threadId:${JSON.stringify(videoThread)}})`,
    );
    const compose2Artifact = resultsAfterV2.artifacts.find(
      (a) => a.id === compose2?.artifactId && a.artifactType === 'video',
    );
    if (
      !compose2 ||
      !compose2Artifact?.path?.endsWith('render_v2.mp4') ||
      !existsSync(compose1Artifact.path) ||
      paidCalls !== 1
    ) {
      throw new Error(
        `VIDEO_COMPOSE_V2_FAILED:${JSON.stringify({ paidCalls, afterV2Compose, compose2Artifact })}`,
      );
    }

    // 配音独立确认，本机合成不占视频额度，同任务下一回合免确认。
    await evaluate('window.__videoEvents=[]');
    const reused = await run('VIDEO_REUSE', 'video_clip_submit', { prompt: '第二个镜头' }, null);
    if (paidCalls !== 2 || reused[0]?.remainingAuthorized !== 8)
      throw new Error('VIDEO_BATCH_NOT_REUSED');
    await evaluate(
      `window.evowork.revokeVideoAuthorization({threadId:${JSON.stringify(videoThread)}})`,
    );
    // 审批拒绝后必须零调用
    await evaluate('window.__videoEvents=[]');
    await run('VIDEO_DECLINE', 'video_clip_submit', { prompt: '被拒绝的镜头' }, false);
    if (paidCalls !== 2) throw new Error('DECLINE_SUBMITTED');

    // 渲染层 reload + 内核强杀重启：恢复历史与预览，绝不重放付费请求
    stage('reload-and-restart');
    booted.window.webContents.reload();
    await waitFor(() => evaluate('Boolean(window.evowork)'), 'preload reload failed');
    const reopened = await evaluate(
      `window.evowork.openTask({threadId:${JSON.stringify(videoThread)}})`,
    );
    if (!JSON.stringify(reopened).includes('video_generation')) {
      throw new Error('VIDEO_HISTORY_LOST');
    }

    await evaluate(
      'window.__videoNotices=[];window.evowork.onNotice(n=>window.__videoNotices.push(n));true',
    );
    booted.killKernel();
    await waitFor(
      () => evaluate("window.__videoNotices.some(n=>n.kind==='kernel-restarted')"),
      'kernel recovery failed',
      30000,
    );

    const restored = await evaluate(
      `window.evowork.getVideoOperations({threadId:${JSON.stringify(videoThread)}})`,
    );
    const restoredPreview = await evaluate(
      `window.evowork.readResultPreview({artifactId:${JSON.stringify(first.artifactId)}})`,
    );
    if (
      restored.filter((o) => o.status === 'completed').length !== 4 ||
      restored.filter((o) => o.operationKind === 'compose_local' && o.status === 'completed')
        .length !== 2 ||
      restoredPreview.kind !== 'video' ||
      paidCalls !== 2
    ) {
      throw new Error('RESTART_REPLAY_OR_VIDEO_LOST');
    }

    // 方案 B 桌面端「视频工作室」独立视图端到端闭环：项目保存 → 本地上传产品参考图 → 未确认拒绝 → 确认后直调 Seedance → ¥0 本地合成 → 侧栏视图渲染
    stage('video-studio');
    const studioSaved = await evaluate(
      `window.evowork.saveVideoStudioProject(${JSON.stringify({
        title: '新品桌面广告 E2E',
        workspacePath: workspace,
        aspectRatio: '16:9',
        resolution: '1080p',
        scriptText: '开会杂音太多？新品智能麦克风一键降噪，限时特惠 299 元。',
        scriptStyle: 'hook',
        targetDurationSec: 15,
        shots: [
          {
            id: 'S1',
            title: '产品光影特写',
            prompt: '极简桌面智能会议麦克风特写镜头',
            durationSec: 5,
            generateAudio: true,
            includeInCompose: true,
            referenceImageRefs: [],
            referenceImageNames: [],
            referencePreviewUrls: [],
          },
        ],
        subtitles: [{ startSec: 0.2, endSec: 2.5, text: '新品智能麦克风 一键降噪' }],
      })})`,
    );
    const studioList = await evaluate(`window.evowork.listVideoStudioProjects()`);
    if (
      !studioSaved?.id ||
      !studioList.some((p) => p.id === studioSaved.id && p.title === '新品桌面广告 E2E')
    ) {
      throw new Error(
        `VIDEO_STUDIO_PROJECT_SAVE_FAILED:${JSON.stringify({ studioSaved, studioList })}`,
      );
    }

    const uploadedAsset = await evaluate(
      `window.evowork.importVideoStudioAsset(${JSON.stringify({
        studioId: studioSaved.id,
        workspacePath: workspace,
        kind: 'image',
        fileName: 'product-hero.png',
        dataBase64: TINY_PNG_BASE64,
      })})`,
    );
    if (
      !uploadedAsset?.referenceRef?.startsWith('vimg_') ||
      !uploadedAsset?.previewUrl?.startsWith('http://127.0.0.1:') ||
      !existsSync(join(workspace, uploadedAsset.relativePath))
    ) {
      throw new Error(`VIDEO_STUDIO_UPLOAD_FAILED:${JSON.stringify(uploadedAsset)}`);
    }

    // K6 闸门：未传 confirmed:true 必须拦截且零付费调用
    const unconfirmedResult = await evaluate(
      `window.evowork.studioGenerateShot(${JSON.stringify({
        studioId: studioSaved.id,
        workspacePath: workspace,
        shotId: 'S1',
        prompt: '未确认不应发起调用',
        aspectRatio: '16:9',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        confirmed: false,
      })}).then(() => ({ ok: true })).catch((e) => ({ ok: false, msg: String(e) }))`,
    );
    if (unconfirmedResult.ok || paidCalls !== 2) {
      throw new Error(
        `VIDEO_STUDIO_UNCONFIRMED_NOT_BLOCKED:${JSON.stringify({ unconfirmedResult, paidCalls })}`,
      );
    }

    const studioShotOp = await evaluate(
      `window.evowork.studioGenerateShot(${JSON.stringify({
        studioId: studioSaved.id,
        workspacePath: workspace,
        shotId: 'S1',
        prompt: '极简桌面智能会议麦克风特写镜头',
        aspectRatio: '16:9',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        referenceImageRefs: [uploadedAsset.referenceRef],
        confirmed: true,
      })})`,
    );
    if (
      studioShotOp?.status !== 'completed' ||
      studioShotOp?.operationKind !== 'i2v' ||
      !studioShotOp?.artifactId ||
      paidCalls !== 3 ||
      lastVideoRefImageCount !== 1
    ) {
      throw new Error(
        `VIDEO_STUDIO_GENERATE_FAILED:${JSON.stringify({ studioShotOp, paidCalls, lastVideoRefImageCount })}`,
      );
    }
    const studioShotPreview = await evaluate(
      `window.evowork.readResultPreview({artifactId:${JSON.stringify(studioShotOp.artifactId)}})`,
    );
    if (
      studioShotPreview.kind !== 'video' ||
      !studioShotPreview.content?.startsWith('http://127.0.0.1:')
    ) {
      throw new Error(`VIDEO_STUDIO_SHOT_PREVIEW_FAILED:${JSON.stringify(studioShotPreview)}`);
    }

    const studioComposeOp = await evaluate(
      `window.evowork.studioComposeLocal(${JSON.stringify({
        studioId: studioSaved.id,
        workspacePath: workspace,
        clipRefs: [studioShotOp.id],
        aspectRatio: '16:9',
        resolution: '1080p',
        title: '新品桌面广告 E2E',
        subtitles: [{ startSec: 0.2, endSec: 2.5, text: '新品智能麦克风 一键降噪' }],
        outro: { slogan: '扫码预约演示' },
      })})`,
    );
    if (
      studioComposeOp?.operationKind !== 'compose_local' ||
      studioComposeOp?.status !== 'completed' ||
      paidCalls !== 3 ||
      !studioComposeOp?.posterUrl?.startsWith('http://127.0.0.1:')
    ) {
      throw new Error(
        `VIDEO_STUDIO_COMPOSE_FAILED:${JSON.stringify({ studioComposeOp, paidCalls })}`,
      );
    }

    // 在真 Electron 渲染器中点击侧栏一级入口「视频工作室」并验证界面挂载与项目展示
    const studioUiMounted = await evaluate(`(async () => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent && b.textContent.includes('视频工作室')
      );
      if (!btn) return { ok: false, reason: 'sidebar-button-missing' };
      btn.click();
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const root = document.querySelector('[aria-label="视频工作室"]');
        if (root && root.textContent && root.textContent.includes('新品桌面广告 E2E')) {
          return { ok: true };
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      return { ok: false, reason: 'studio-view-not-rendered' };
    })()`);
    if (!studioUiMounted?.ok) {
      throw new Error(`VIDEO_STUDIO_UI_FAILED:${JSON.stringify(studioUiMounted)}`);
    }

    report({
      ok: true,
      directoryCalls,
      paidCalls,
      pollCalls,
      downloadCalls,
      ttsCalls,
      preview: true,
      localComposeV1: true,
      localRecomposeV2: true,
      declineZeroCalls: true,
      rendererReload: true,
      kernelRestartZeroReplay: true,
      studioProject: true,
      studioUpload: true,
      studioRefImageCount: lastVideoRefImageCount,
      studioUnconfirmedBlocked: true,
      studioDirectGenerate: true,
      studioLocalCompose: true,
      studioSidebarView: true,
    });
    await host.stop();
    gateway.close();
    removeE2EHome(home);
    app.exit(0);
  } catch (e) {
    console.error('Video E2E failed:', e.message, 'home:', home);
    if (booted) {
      console.error(
        'Approval snapshot',
        await booted.evaluate('JSON.stringify(window.__videoApprovals)').catch(() => ''),
      );
    }
    await booted?.host.stop();
    gateway.close();
    app.exit(1);
  }
}

void runAll();

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoStudioView } from '../src/renderer/views/video-studio.js';
import type {
  SaveVideoStudioProjectInput,
  StudioGenerateShotInput,
  VideoOperationView,
  VideoStudioProjectView,
} from '../src/shared/ipc.js';

afterEach(cleanup);

function sampleProject(overrides?: Partial<VideoStudioProjectView>): VideoStudioProjectView {
  return {
    id: 'studio_1',
    title: 'EvoPod Air 广告片',
    workspacePath: '/workspace/demo',
    aspectRatio: '16:9',
    resolution: '1080p',
    scriptText: 'EvoPod Air 新品首发。\n智能降噪升级。\n限时特惠 ¥299。',
    scriptStyle: 'hook',
    targetDurationSec: 15,
    shots: [
      {
        id: 'S1',
        title: '镜头 1',
        narration: 'EvoPod Air 新品首发。',
        prompt: '产品微距缓推',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        included: true,
        stale: false,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      },
      {
        id: 'S2',
        title: '镜头 2',
        narration: '智能降噪升级。',
        prompt: '开放办公区人物开会',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        included: true,
        stale: false,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      },
    ],
    subtitles: [
      { startSec: 0.2, endSec: 4.8, text: 'EvoPod Air 新品首发。' },
      { startSec: 5.2, endSec: 9.8, text: '智能降噪升级。' },
    ],
    voiceoverRef: null,
    voiceEnabled: true,
    subtitlesEnabled: true,
    outroEnabled: true,
    ttsVoice: 'zh_female_shuangkuaisisi_moon_bigtts',
    ttsSpeed: 1.05,
    bgmPath: '',
    bgmName: '',
    bgmDucking: true,
    watermarkEnabled: true,
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeSaveProject(base: VideoStudioProjectView) {
  return vi.fn(async (input: SaveVideoStudioProjectInput): Promise<VideoStudioProjectView> => ({
    ...base,
    ...input,
    id: input.id ?? base.id,
    workspacePath: input.workspacePath ?? base.workspacePath,
    voiceoverRef: input.voiceoverRef ?? base.voiceoverRef,
    ttsVoice: input.ttsVoice ?? base.ttsVoice,
    ttsSpeed: input.ttsSpeed ?? base.ttsSpeed,
    bgmPath: input.bgmPath ?? base.bgmPath,
    bgmName: input.bgmName ?? base.bgmName,
    bgmDucking: input.bgmDucking ?? base.bgmDucking,
    watermarkEnabled: input.watermarkEnabled ?? base.watermarkEnabled,
    updatedAt: Date.now(),
  }));
}

describe('桌面端「视频工作室」改版（首页起步 + 3 步向导 + 减弹窗）', () => {
  it('首页可直接粘贴多行脚本导入分镜，并在第 1 步支持 AI 改写对照、采纳与一键撤销', async () => {
    const base = sampleProject();
    const saveVideoStudioProject = makeSaveProject(base);
    const deleteVideoStudioProject = vi.fn(async () => {});
    const studioOptimizeScript = vi.fn(async () => ({
      optimizedScript: '开会太吵听不清？3 秒静音！\n99.2% 智能降噪，键盘声一键过滤。',
      badge: '黄金3秒强化版',
      notes: ['首句强化痛点钩子'],
      modelUsed: 'deepseek-chat',
    }));

    render(
      <VideoStudioView
        workspacePath="/workspace/demo"
        ports={{
          getVideoSettings: async () => ({
            enabled: true,
            model: 'doubao-seedance-2-5-260628',
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
            hasKey: true,
            keySource: 'shared-ark',
            ffmpegAvailable: true,
            ffmpegSource: 'bundled',
            ttsEnabled: true,
            models: [{ id: 'doubao-seedance-2-5-260628', name: 'Seedance 2.5' }],
            secretBackend: 'keychain',
          }),
          listVideoStudioProjects: async () => [base],
          saveVideoStudioProject,
          deleteVideoStudioProject,
          studioOptimizeScript,
          getVideoOperations: async () => [],
        }}
      />,
    );

    expect(await screen.findByText('想做一条什么视频？')).toBeTruthy();

    // 删除已有视频不弹模态窗，底部出现撤销提示条
    fireEvent.click(await screen.findByLabelText(`删除 ${base.title}`));
    expect(deleteVideoStudioProject).toHaveBeenCalledWith({ id: base.id });
    expect(await screen.findByText(`已删除「${base.title}」`)).toBeTruthy();
    fireEvent.click(screen.getByText('撤销'));
    await waitFor(() => expect(screen.getByText(base.title)).toBeTruthy());

    // 粘贴两行现成脚本，按钮切换为「导入为分镜」并进入第 1 步
    fireEvent.change(screen.getByLabelText('视频需求'), {
      target: { value: '第一段开场旁白\n第二段卖点旁白' },
    });
    fireEvent.click(screen.getByText('导入为分镜'));

    expect(await screen.findByText('确认脚本')).toBeTruthy();
    expect((screen.getByLabelText('第 1 段旁白') as HTMLTextAreaElement).value).toBe(
      '第一段开场旁白',
    );
    expect((screen.getByLabelText('第 2 段旁白') as HTMLTextAreaElement).value).toBe(
      '第二段卖点旁白',
    );

    // AI 改写菜单 → 对照 → 采纳 → 撤销上次改写
    fireEvent.click(screen.getByText('让 AI 改旁白'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '开头更抓人' }));
    await waitFor(() => expect(studioOptimizeScript).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/黄金3秒强化版/)).toBeTruthy();

    fireEvent.click(screen.getByText('用新版本'));
    await waitFor(() =>
      expect((screen.getByLabelText('第 1 段旁白') as HTMLTextAreaElement).value).toContain(
        '3 秒静音',
      ),
    );

    fireEvent.click(screen.getByText('撤销上次改写'));
    await waitFor(() =>
      expect((screen.getByLabelText('第 1 段旁白') as HTMLTextAreaElement).value).toBe(
        '第一段开场旁白',
      ),
    );
  });

  it('第 2 步支持参考图上传、唯一 K6 弹窗确认（含连续授权）、第 3 步内联配音确认与 ¥0 本机合成', async () => {
    const project = sampleProject({ shots: [sampleProject().shots[0]!] });
    const completedShotOp: VideoOperationView = {
      id: 'vid_s1',
      callId: 'c1',
      operationKind: 'i2v',
      status: 'completed',
      model: 'doubao-seedance-2-5-260628',
      providerTaskId: 'task_1',
      shotId: 'S1',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 5,
      generateAudio: true,
      artifactId: 'art_s1',
      posterUrl: 'http://127.0.0.1:19999/media/p1',
      fileSizeBytes: 1024,
      errorCode: null,
      submitted: true,
      remainingAuthorized: 9,
    };
    const composedOp: VideoOperationView = {
      ...completedShotOp,
      id: 'vidc_1',
      operationKind: 'compose_local',
      shotId: 'v1',
      artifactId: 'art_v1',
      durationSec: 8,
    };

    let ops: VideoOperationView[] = [];
    const studioGenerateShot = vi.fn(async (_input: StudioGenerateShotInput) => completedShotOp);
    const studioSynthesizeVoiceover = vi.fn(async () => ({
      voiceoverRef: 'vo_1',
      subtitles: [{ startSec: 0.2, endSec: 4.5, text: 'EvoPod Air 新品首发。' }],
      totalDurationSec: 4.5,
      voice: 'zh_female_shuangkuaisisi_moon_bigtts',
      segmentCount: 1,
      version: 1,
    }));
    const studioComposeLocal = vi.fn(async () => composedOp);
    const importVideoStudioAsset = vi.fn(async () => ({
      fileName: 'product.png',
      relativePath: 'artifacts/videos/studio-assets/product.png',
      previewUrl: 'http://127.0.0.1:19999/media/ref1',
      referenceRef: 'vref_1',
    }));
    const readResultPreview = vi.fn(async ({ artifactId }: { artifactId: string }) => ({
      name: `${artifactId}.mp4`,
      kind: 'video' as const,
      content: `http://127.0.0.1:19999/media/${artifactId}`,
    }));
    const saveResultFileCopy = vi.fn(async () => ({ saved: true }));

    render(
      <VideoStudioView
        workspacePath="/workspace/demo"
        ports={{
          getVideoSettings: async () => ({
            enabled: true,
            model: 'doubao-seedance-2-5-260628',
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
            hasKey: true,
            keySource: 'shared-ark',
            ffmpegAvailable: true,
            ffmpegSource: 'bundled',
            ttsEnabled: true,
            ttsBaseUrl: 'https://openspeech.bytedance.com/api/v1/tts',
            models: [{ id: 'doubao-seedance-2-5-260628', name: 'Seedance 2.5' }],
            secretBackend: 'keychain',
          }),
          listVideoStudioProjects: async () => [project],
          saveVideoStudioProject: makeSaveProject(project),
          getVideoOperations: async () => ops.map((o) => ({ ...o })),
          readResultPreview,
          saveResultFileCopy,
          importVideoStudioAsset,
          studioGenerateShot: async (input) => {
            ops = [completedShotOp];
            return studioGenerateShot(input);
          },
          studioSynthesizeVoiceover,
          studioComposeLocal: async (input) => {
            ops = [composedOp, completedShotOp];
            return studioComposeLocal(input);
          },
        }}
      />,
    );

    // 从首页打开项目，直接落到第 2 步「生成镜头」
    fireEvent.click(await screen.findByText(project.title));
    expect(await screen.findByText('生成镜头')).toBeTruthy();

    // 打开镜头 1 抽屉并上传参考图
    fireEvent.click(screen.getByLabelText('打开镜头 1'));
    const fileInput = screen.getByLabelText('上传镜头参考图片') as HTMLInputElement;
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'product.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    await waitFor(() => expect(importVideoStudioAsset).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('product.png')).toBeTruthy();

    // 点击「只生成这个镜头」→ 弹出唯一 K6 弹窗，取消零调用
    fireEvent.click(screen.getByText('只生成这个镜头'));
    expect(await screen.findByText('生成镜头 1？')).toBeTruthy();
    fireEvent.click(screen.getByText('取消'));
    expect(studioGenerateShot).not.toHaveBeenCalled();

    // 再次点击 → 确认并生成（默认勾选连续授权 batch）
    fireEvent.click(screen.getByText('只生成这个镜头'));
    fireEvent.click(await screen.findByText('确认并生成（含连续授权）'));
    await waitFor(() =>
      expect(studioGenerateShot).toHaveBeenCalledWith(
        expect.objectContaining({
          shotId: 'S1',
          confirmed: true,
          authorization: 'batch',
          referenceImageRefs: ['vref_1'],
        }),
      ),
    );

    // 进入第 3 步「成片」
    fireEvent.click(await screen.findByText('下一步：成片'));
    expect(await screen.findByRole('heading', { name: '合成视频' })).toBeTruthy();

    // 点击「合成视频」→ 展开底部内联配音确认条（非弹窗），确认后先 TTS 再本机合成
    fireEvent.click(screen.getByRole('button', { name: '合成视频' }));
    expect(await screen.findByText('先生成中文配音，再本机合成（无需弹窗）')).toBeTruthy();
    fireEvent.click(screen.getByText('确认配音并合成'));

    await waitFor(() => expect(studioSynthesizeVoiceover).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(studioComposeLocal).toHaveBeenCalledWith(
        expect.objectContaining({
          studioId: 'studio_1',
          clipRefs: ['vid_s1'],
          aspectRatio: '16:9',
          voiceoverRef: 'vo_1',
        }),
      ),
    );

    expect(await screen.findByText('视频做好了')).toBeTruthy();
    await waitFor(() =>
      expect(document.querySelector('video')?.getAttribute('src')).toBe(
        'http://127.0.0.1:19999/media/art_v1',
      ),
    );

    // 点击底部「另存为」直接调用 saveResultFileCopy，无多余弹窗
    const saveButtons = screen.getAllByText('另存为');
    fireEvent.click(saveButtons[saveButtons.length - 1]!);
    await waitFor(() => expect(saveResultFileCopy).toHaveBeenCalledWith({ artifactId: 'art_v1' }));
  });

  it('多模型切换透传对应 model 与 baseUrl，并在 outcomeUnknown 时阻断自动重发、支持内联风险确认', async () => {
    const project = sampleProject({ shots: [sampleProject().shots[0]!] });
    const unknownOp: VideoOperationView = {
      id: 'vid_unk',
      callId: 'c_unk',
      operationKind: 't2v',
      status: 'outcomeUnknown',
      needsRiskAcknowledgement: true,
      model: 'vid-flash',
      providerTaskId: null,
      shotId: 'S1',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 5,
      generateAudio: true,
      artifactId: null,
      fileSizeBytes: null,
      errorCode: 'VIDEO_SUBMIT_UNKNOWN',
      submitted: true,
    };

    let ops: VideoOperationView[] = [unknownOp];
    const saveVideoStudioProject = makeSaveProject(project);
    const acknowledgeVideoOutcome = vi.fn(async () => {
      ops = [];
    });
    const studioGenerateShot = vi.fn(async (_input: StudioGenerateShotInput) => ({
      ...unknownOp,
      id: 'vid_pro_1',
      status: 'completed',
      needsRiskAcknowledgement: false,
      model: 'vid-pro',
    }));

    render(
      <VideoStudioView
        workspacePath="/workspace/demo"
        ports={{
          getVideoSettings: async () => ({
            enabled: true,
            model: 'vid-flash',
            baseUrl: 'https://flash.example/api/v3/',
            hasKey: true,
            keySource: 'shared-ark',
            ffmpegAvailable: true,
            ffmpegSource: 'bundled',
            models: [
              { id: 'vid-flash', name: 'Seedance 2.6 Flash' },
              { id: 'vid-pro', name: 'Seedance 2.6 Pro' },
            ],
            configuredModels: [
              {
                id: 'vid-flash',
                name: 'Seedance 2.6 Flash',
                provider: 'ark-seedance',
                upstreamModel: 'doubao-seedance-2-6-flash-261215',
                baseUrl: 'https://flash.example/api/v3/',
                hasKey: true,
                keySource: 'shared-ark',
              },
              {
                id: 'vid-pro',
                name: 'Seedance 2.6 Pro',
                provider: 'ark-seedance',
                upstreamModel: 'doubao-seedance-2-6-261215',
                baseUrl: 'https://pro.example/api/v3/',
                hasKey: true,
                keySource: 'dedicated',
              },
            ],
            secretBackend: 'keychain',
          }),
          listVideoStudioProjects: async () => [project],
          saveVideoStudioProject,
          getVideoOperations: async () => ops.map((o) => ({ ...o })),
          acknowledgeVideoOutcome,
          studioGenerateShot,
        }}
      />,
    );

    // 打开含状态未知镜头的项目，自动落到第 2 步并展示阻断提示
    fireEvent.click(await screen.findByText(project.title));
    expect(await screen.findByText(/已阻止自动重发/)).toBeTruthy();

    // 切换项目默认模型为 Seedance 2.6 Pro
    fireEvent.change(screen.getByLabelText('项目默认视频模型'), {
      target: { value: 'vid-pro' },
    });
    await waitFor(() =>
      expect(saveVideoStudioProject).toHaveBeenCalledWith(
        expect.objectContaining({ modelId: 'vid-pro' }),
      ),
    );

    // 点卡片上的「仍要重发」展开内联风险块 → 确认风险并重发 → 弹出 K6 确认并透传新模型
    fireEvent.click(screen.getByText('仍要重发'));
    fireEvent.click(await screen.findByText('确认风险并重发'));
    await waitFor(() =>
      expect(acknowledgeVideoOutcome).toHaveBeenCalledWith({ operationId: 'vid_unk' }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Seedance 2\.6 Pro/)).toBeTruthy();
    expect(within(dialog).getByText(/https:\/\/pro\.example\/api\/v3\//)).toBeTruthy();

    fireEvent.click(within(dialog).getByText('确认并生成（含连续授权）'));
    await waitFor(() =>
      expect(studioGenerateShot).toHaveBeenCalledWith(
        expect.objectContaining({
          model: 'vid-pro',
          baseUrl: 'https://pro.example/api/v3/',
          confirmed: true,
        }),
      ),
    );
  });

  it('连续授权有效时，重生成镜头零弹窗直接走 reuse 授权，且可随时撤销', async () => {
    const project = sampleProject({ shots: [sampleProject().shots[0]!] });
    const doneOp: VideoOperationView = {
      id: 'vid_done',
      callId: 'c_done',
      operationKind: 't2v',
      status: 'completed',
      model: 'doubao-seedance-2-5-260628',
      providerTaskId: 'task_done',
      shotId: 'S1',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 5,
      generateAudio: true,
      artifactId: 'art_done',
      fileSizeBytes: 1024,
      errorCode: null,
      submitted: true,
      remainingAuthorized: 7,
    };

    const studioGenerateShot = vi.fn(async (_input: StudioGenerateShotInput) => ({
      ...doneOp,
      id: 'vid_done_2',
      remainingAuthorized: 6,
    }));
    const revokeVideoAuthorization = vi.fn(async () => {});

    render(
      <VideoStudioView
        workspacePath="/workspace/demo"
        ports={{
          getVideoSettings: async () => ({
            enabled: true,
            model: 'doubao-seedance-2-5-260628',
            baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
            hasKey: true,
            keySource: 'shared-ark',
            ffmpegAvailable: true,
            ffmpegSource: 'bundled',
            models: [{ id: 'doubao-seedance-2-5-260628', name: 'Seedance 2.5' }],
            secretBackend: 'keychain',
          }),
          listVideoStudioProjects: async () => [project],
          saveVideoStudioProject: makeSaveProject(project),
          getVideoOperations: async () => [doneOp],
          studioGenerateShot,
          revokeVideoAuthorization,
        }}
      />,
    );

    fireEvent.click(await screen.findByText(project.title));
    // 回到第 2 步查看连续授权徽章并重生成镜头（不弹模态窗）
    const stepsNav = await screen.findByLabelText('制作步骤');
    fireEvent.click(within(stepsNav).getByRole('button', { name: '镜头' }));
    expect(await screen.findByText(/已连续授权，剩 7 镜/)).toBeTruthy();

    fireEvent.click(screen.getByLabelText('打开镜头 1'));
    fireEvent.click(await screen.findByText('重新生成这个镜头'));

    await waitFor(() =>
      expect(studioGenerateShot).toHaveBeenCalledWith(
        expect.objectContaining({
          shotId: 'S1',
          confirmed: false,
          authorization: 'reuse',
        }),
      ),
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    // 点击底栏撤销授权
    fireEvent.click(screen.getByText('撤销'));
    await waitFor(() =>
      expect(revokeVideoAuthorization).toHaveBeenCalledWith({ threadId: project.id }),
    );
  });
});

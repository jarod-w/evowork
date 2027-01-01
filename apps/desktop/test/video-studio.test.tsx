// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoStudioView } from '../src/renderer/views/video-studio.js';
import type {
  SaveVideoStudioProjectInput,
  StudioComposeLocalInput,
  StudioGenerateShotInput,
  StudioPlanScriptInput,
  StudioPlanScriptResult,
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

it('预算恢复按项目 ID 定位原镜头，不自动再次提交生成', async () => {
  const project = sampleProject(),
    generate = vi.fn();
  const operations = vi.fn(async () => []);
  render(
    <VideoStudioView
      resumeProject={project.id}
      ports={{
        listVideoStudioProjects: async () => [
          sampleProject({ id: 'other', title: '其他' }),
          project,
        ],
        getVideoOperations: operations,
        studioGenerateShot: generate,
      }}
    />,
  );
  expect(await screen.findByLabelText('制作步骤')).toBeTruthy();
  expect(operations).toHaveBeenCalledWith({ threadId: project.id });
  expect(generate).not.toHaveBeenCalled();
});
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
    const studioPlanScript = vi.fn();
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
          studioPlanScript,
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

    // 直接导入跳过对话模型，忽略空行。
    fireEvent.change(screen.getByLabelText('视频需求'), {
      target: { value: '第一段开场旁白\n  \n第二段卖点旁白' },
    });
    expect(screen.getByText('写脚本')).toBeTruthy();
    fireEvent.click(screen.getByText('直接导入已有分镜'));

    expect(await screen.findByText('确认脚本')).toBeTruthy();
    expect((screen.getByLabelText('第 1 段旁白') as HTMLTextAreaElement).value).toBe(
      '第一段开场旁白',
    );
    expect((screen.getByLabelText('第 2 段旁白') as HTMLTextAreaElement).value).toBe(
      '第二段卖点旁白',
    );

    expect(studioPlanScript).not.toHaveBeenCalled();
    expect(studioOptimizeScript).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();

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
    const studioComposeLocal = vi.fn(async (_input: StudioComposeLocalInput) => composedOp);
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

  it('多行需求自动策划失败后保留初稿和原因，重新策划与丰富沿用当前对话模型', async () => {
    const brief = '场景是 MES 车间\n主管指导操作员扫码';
    const saveVideoStudioProject = makeSaveProject(sampleProject());
    const studioGenerateShot = vi.fn();
    const studioPlanScript = vi
      .fn(async (input: StudioPlanScriptInput): Promise<StudioPlanScriptResult> => ({
        title: '车间流程',
        direction: '短剧',
        beauty: '真实',
        bgmMood: '轻松',
        transition: '硬切',
        sceneContinuity: '车间',
        visionUsed: false,
        modelUsed: input.modelId ?? 'chat/default',
        assetBindings: [],
        entities: [],
        shots: [
          {
            id: 'S1',
            title: '扫码',
            durationSec: 5,
            shotSize: '近景',
            camera: '平视',
            prompt: '扫码确认',
            speaker: '主管',
            narration: '请扫码。',
            lipSync: 'lip',
          },
        ],
      }))
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'evowork:studioPlanScript': Error: 对话模型余额不足。",
        ),
      );
    const ports = { saveVideoStudioProject, studioPlanScript, studioGenerateShot };
    const { rerender } = render(
      <VideoStudioView defaultChatModelId="chat/default" ports={ports} />,
    );
    fireEvent.change(await screen.findByLabelText('视频需求'), { target: { value: brief } });
    fireEvent.click(screen.getByText('写脚本'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('对话模型余额不足');
    expect(screen.getByText('策划失败')).toBeTruthy();
    expect(alert.textContent).not.toContain('evowork:');
    expect((screen.getByLabelText('第 2 段旁白') as HTMLTextAreaElement).value).toBe(
      '主管指导操作员扫码',
    );
    expect(studioPlanScript).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'plan', modelId: 'chat/default', brief }),
    );
    fireEvent.click(screen.getByText('重新策划'));
    expect(await screen.findByText('已重新策划结构化导演分镜')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(studioPlanScript.mock.calls[1]?.[0].modelId).toBe('chat/default');
    expect(saveVideoStudioProject.mock.lastCall?.[0].lastPlanModelId).toBe('chat/default');
    rerender(<VideoStudioView defaultChatModelId="chat/new" ports={ports} />);
    expect(screen.getByText('分镜模型 · chat/new')).toBeTruthy();
    expect(screen.getByText('chat/default')).toBeTruthy();
    fireEvent.click(screen.getByText('丰富画面细节'));
    expect(await screen.findByText('已为全部镜头补充景别、动作与细节描述')).toBeTruthy();
    expect(studioPlanScript.mock.lastCall?.[0]).toMatchObject({
      mode: 'enrich-all',
      modelId: 'chat/new',
      existingShots: [{ narration: '请扫码。' }],
    });
    expect(saveVideoStudioProject.mock.lastCall?.[0].lastPlanModelId).toBe('chat/new');
    expect(studioGenerateShot).not.toHaveBeenCalled();
  });

  it('导演级脚本工作室：调用两段式 AI 导演策划、实时联动生成目标，并在第 2 步拼装总纲提示词提交', async () => {
    const planResult: StudioPlanScriptResult = {
      title: '母子出行 · 候机短剧',
      direction: '智能匹配（剧情 · 情景短剧）',
      beauty: '真实',
      bgmMood: '轻快温暖原声',
      transition: '硬切',
      sceneContinuity: '机场候机大厅蓝色联排座椅，高挑落地窗透入白天自然天光',
      visionUsed: true,
      modelUsed: 'deepseek-chat',
      assetBindings: [
        {
          tag: 'Image1',
          binding: '人物B',
          note: '补充参考图，按文中引用它的要求使用，不采用图中的文字。',
        },
      ],
      entities: [
        {
          id: 'E1',
          name: '人物A',
          appearance: '年轻男性，黑色短发，浅灰色连帽卫衣，头戴红色圣诞帽',
          voice: '少年感青年男声，轻松随性',
        },
        {
          id: 'E2',
          name: '人物B',
          appearance: '中年女性，深色长发，深藏青色针织开衫，佩戴珍珠耳钉',
          voice: '温柔亲切中年女声',
        },
      ],
      shots: [
        {
          id: 'S1',
          title: '镜头 1',
          durationSec: 4,
          shotSize: '中近景',
          camera: '正面平视机位',
          prompt: '候机厅蓝色座椅上，人物A与人物B紧挨坐着看向镜头，两人戴着红色圣诞帽',
          speaker: '人物B',
          narration: '你看，我们这帽子还挺有气氛吧？',
          lipSync: 'lip',
          refTag: 'Image1',
        },
        {
          id: 'S2',
          title: '镜头 2',
          durationSec: 5,
          shotSize: '特写',
          camera: '低角度平视',
          prompt: '人物A的手提起随身包放到膝上，圣诞帽白绒边入画',
          speaker: '人物B',
          narration: '证件和登机牌都在我这儿，你别乱跑。',
          lipSync: 'voiceover',
        },
      ],
    };

    const studioPlanScript = vi.fn(async (input: StudioPlanScriptInput) => {
      if (input.mode === 'enrich-shot') {
        return {
          ...planResult,
          shots: planResult.shots.map((s, idx) =>
            idx === 0
              ? {
                  ...s,
                  prompt: `${s.prompt}，自然日光勾勒帽檐白绒纹理与温暖笑意`,
                }
              : s,
          ),
        };
      }
      return planResult;
    });

    const importVideoStudioAsset = vi.fn(async () => ({
      id: 'asset_img1',
      kind: 'image' as const,
      fileName: 'mom-son.png',
      relativePath: '.evowork/video-studio/mom-son.png',
      previewUrl: 'data:image/png;base64,iVBORw0KGgo=',
      referenceRef: 'vref_img1',
      fileSizeBytes: 256,
    }));

    const studioGenerateShot = vi.fn(async (_input: StudioGenerateShotInput) => ({
      id: 'vid_dir_1',
      callId: 'c_dir_1',
      operationKind: 'i2v' as const,
      status: 'completed' as const,
      model: 'doubao-seedance-2-5-260628',
      providerTaskId: 'task_dir_1',
      shotId: 'S1',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 4,
      generateAudio: true,
      artifactId: 'art_dir_1',
      fileSizeBytes: 1024,
      errorCode: null,
      submitted: true,
    }));

    render(
      <VideoStudioView
        workspacePath="/workspace/demo"
        defaultChatModelId="deepseek-chat"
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
          listVideoStudioProjects: async () => [],
          saveVideoStudioProject: makeSaveProject(sampleProject()),
          getVideoOperations: async () => [],
          importVideoStudioAsset,
          studioPlanScript,
          studioGenerateShot,
        }}
      />,
    );

    // 首页点击「母子出行短剧示例」并上传参考图
    fireEvent.click(await screen.findByText('母子出行短剧示例'));
    const homeInput = screen.getByLabelText('首页添加参考图片') as HTMLInputElement;
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'mom-son.png', {
      type: 'image/png',
    });
    fireEvent.change(homeInput, { target: { files: [pngFile] } });
    expect(await screen.findByText('mom-son.png')).toBeTruthy();

    fireEvent.click(screen.getByText('写脚本'));

    await waitFor(() =>
      expect(studioPlanScript).toHaveBeenCalledWith(
        expect.objectContaining({
          brief: '帮我生成一个母子出行的视频',
          style: 'drama',
          mode: 'plan',
          referenceImages: [
            expect.objectContaining({
              tag: 'Image1',
              fileName: 'mom-son.png',
            }),
          ],
        }),
      ),
    );

    // 验证左右双栏：左侧 4 步进度 + 锁定主体，右侧生成目标 + 时间线切点
    expect(await screen.findByText('创作信息')).toBeTruthy();
    expect(await screen.findByText('等待您确认')).toBeTruthy();
    expect(screen.getByText('视觉识别')).toBeTruthy();
    expect(screen.getByText(/镜头切换时点：4秒（硬切）/)).toBeTruthy();
    expect(screen.getByLabelText('生成目标总纲').textContent).toContain('人物B为中年女性');

    // 行内修改主体外观 → 右侧「生成目标」实时联动
    fireEvent.change(screen.getByLabelText('人物B 形象'), {
      target: { value: '中年女性，身穿酒红色羊绒大衣，佩戴珍珠耳钉' },
    });
    expect(screen.getByLabelText('生成目标总纲').textContent).toContain('酒红色羊绒大衣');

    // 展开第 1 镜行内细节编辑器（零弹窗），修改时长为 6 秒 → 切点实时变为 6秒
    fireEvent.click(screen.getAllByText('编辑细节')[0]!);
    fireEvent.change(screen.getByLabelText('第 1 段时长'), { target: { value: '6' } });
    expect(screen.getByText(/镜头切换时点：6秒（硬切）/)).toBeTruthy();

    // 单镜「✨ 丰富」调用 enrich-shot
    fireEvent.click(screen.getAllByText('✨ 丰富')[0]!);
    await waitFor(() =>
      expect(studioPlanScript).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'enrich-shot',
          targetShotId: 'S1',
        }),
      ),
    );

    // 切到第 2 步「镜头」，验证 K6 弹窗展示总纲，且提交的 prompt 包含总纲与镜头景别/口型标注
    fireEvent.click(screen.getByText('下一步：镜头'));
    expect(await screen.findByText('生成镜头')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('打开镜头 1'));
    fireEvent.click(await screen.findByText('只生成这个镜头'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/1 份全局一致性总纲（锁定 2 个主体）/)).toBeTruthy();
    fireEvent.click(within(dialog).getByText('确认并生成（含连续授权）'));

    await waitFor(() =>
      expect(studioGenerateShot).toHaveBeenCalledWith(
        expect.objectContaining({
          shotId: 'S1',
          confirmed: true,
          prompt: expect.stringContaining('酒红色羊绒大衣'),
        }),
      ),
    );
    const submittedPrompt = studioGenerateShot.mock.calls[0]?.[0]?.prompt ?? '';
    expect(submittedPrompt).toContain('中近景');
    expect(submittedPrompt).toContain('口型与台词对位');
  });

  it('首页 + 按钮支持上传最多 9 张项目参考图，按分镜精准分配且第 2 步可从项目素材池一键切换（单镜 ≤4 张）', async () => {
    let importSeq = 0;
    const importVideoStudioAsset = vi.fn(async (input: { fileName: string }) => {
      importSeq += 1;
      return {
        id: `asset_${importSeq}`,
        kind: 'image' as const,
        fileName: input.fileName,
        relativePath: `.evowork/video-studio/${input.fileName}`,
        previewUrl: 'data:image/png;base64,iVBORw0KGgo=',
        referenceRef: `vref_${importSeq}`,
        fileSizeBytes: 128,
      };
    });

    const studioPlanScript = vi.fn(
      async (_input: StudioPlanScriptInput): Promise<StudioPlanScriptResult> => ({
        title: '多素材新品大片',
        direction: '智能匹配（产品 · 科技新品）',
        beauty: '质感柔光',
        bgmMood: '轻科技节奏',
        transition: '硬切',
        sceneContinuity: '现代办公室与户外多场景衔接',
        visionUsed: true,
        modelUsed: 'deepseek-flash',
        assetBindings: Array.from({ length: 6 }, (_, i) => ({
          tag: `Image${i + 1}`,
          binding: `素材${i + 1}`,
          note: '按文中引用使用。',
        })),
        entities: [{ id: 'E1', name: '主体A', appearance: '钛灰耳机与充电盒', voice: '清脆女声' }],
        shots: [
          {
            id: 'S1',
            title: '镜头 1',
            durationSec: 5,
            shotSize: '特写',
            camera: '微距缓推',
            prompt: '展示[Image2]主体细节，背景呼应[Image5]办公桌氛围',
            speaker: '旁白',
            narration: '核心外观细节一览无余。',
            lipSync: 'voiceover',
            refTag: 'Image2',
          },
        ],
      }),
    );

    render(
      <VideoStudioView
        workspacePath="/workspace/demo"
        defaultChatModelId="deepseek-flash"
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
          listVideoStudioProjects: async () => [],
          saveVideoStudioProject: makeSaveProject(sampleProject()),
          getVideoOperations: async () => [],
          importVideoStudioAsset,
          studioPlanScript,
        }}
      />,
    );

    // 验证左下角已改为 + 号按钮（aria-label="添加参考图片"）
    expect(await screen.findByRole('button', { name: '添加参考图片' })).toBeTruthy();

    // 一次选择 6 张图片（突破原 4 张限制，进入 9 张项目素材池）
    const homeInput = screen.getByLabelText('首页添加参考图片') as HTMLInputElement;
    const files = Array.from(
      { length: 6 },
      (_, i) =>
        new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], `pic-${i + 1}.png`, {
          type: 'image/png',
        }),
    );
    fireEvent.change(homeInput, { target: { files } });
    expect(await screen.findByText(/已选 6 \/ 9 张素材/)).toBeTruthy();
    expect(screen.getByText('Image6')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('视频需求'), {
      target: { value: '生成一条多场景产品宣传片\n先展示耳机，再展示充电盒' },
    });
    fireEvent.click(screen.getByText('写脚本'));

    await waitFor(() =>
      expect(studioPlanScript).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: 'plan',
          brief: '生成一条多场景产品宣传片\n先展示耳机，再展示充电盒',
          modelId: 'deepseek-flash',
          referenceImages: expect.arrayContaining([
            expect.objectContaining({ tag: 'Image1', fileName: 'pic-1.png' }),
            expect.objectContaining({ tag: 'Image6', fileName: 'pic-6.png' }),
          ]),
        }),
      ),
    );
    expect(studioPlanScript.mock.calls[0]?.[0]?.referenceImages).toHaveLength(6);

    // 进入第 2 步，检查镜头 1 只精准挂载了 Image2 + Image5（2 张，而非 6 张）
    expect(await screen.findByText('等待您确认')).toBeTruthy();
    fireEvent.click(screen.getByText('下一步：镜头'));
    fireEvent.click(await screen.findByLabelText('打开镜头 1'));

    const drawer = screen.getByRole('complementary', { name: '镜头 1 设置' });
    expect(within(drawer).getByText('图片（2 / 4）')).toBeTruthy();
    expect(within(drawer).getByText('pic-2.png')).toBeTruthy();
    expect(within(drawer).getByText('pic-5.png')).toBeTruthy();

    // 从项目素材池一键点选 Image6 加入本镜 → 变为 3 / 4，再点选 Image1 + Image3 验证上限 4 张拦截
    const pool = within(drawer).getByLabelText('从项目素材池选用');
    fireEvent.click(within(pool).getByRole('button', { name: 'Image6' }));
    expect(within(drawer).getByText('图片（3 / 4）')).toBeTruthy();
    fireEvent.click(within(pool).getByRole('button', { name: 'Image1' }));
    expect(within(drawer).getByText('图片（4 / 4）')).toBeTruthy();
    fireEvent.click(within(pool).getByRole('button', { name: 'Image3' }));
    expect(within(drawer).getByText('图片（4 / 4）')).toBeTruthy();
    expect(within(drawer).getByText(/单镜最多引用 4 张参考图/)).toBeTruthy();
  });
});

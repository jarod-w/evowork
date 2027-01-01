// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoOperationCard, VideoSettings } from '../src/renderer/components/video-settings.js';
import type { VideoOperationView, VideoSettingsView } from '../src/shared/ipc.js';

afterEach(cleanup);

const baseView: VideoSettingsView = {
  enabled: true,
  model: 'doubao-seedance-2-5-260628',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
  hasKey: true,
  keySource: 'shared-ark',
  sharedArkAvailable: true,
  sharedArkKeyLast4: '8888',
  ffmpegAvailable: true,
  ffmpegSource: 'system',
  models: [
    { id: 'doubao-seedance-2-5-260628', name: 'Seedance 2.5' },
    { id: 'doubao-seedance-2-6-flash-261215', name: 'Seedance 2.6 Flash' },
  ],
  configuredModels: [
    {
      id: 'doubao-seedance-2-5-260628',
      name: 'Seedance 2.5',
      provider: 'ark-seedance',
      upstreamModel: 'doubao-seedance-2-5-260628',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
      hasKey: true,
      keySource: 'shared-ark',
      keyLast4: '8888',
    },
  ],
  presetModels: [
    {
      id: 'doubao-seedance-2-5-260628',
      name: 'Seedance 2.5',
      provider: 'ark-seedance',
      upstreamModel: 'doubao-seedance-2-5-260628',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    },
  ],
  secretBackend: 'keychain',
};

describe('桌面端 AI 视频设置与任务操作卡（设计 29）', () => {
  it('空态提示可复用图片 Ark 密钥且无总开关，已配置模型支持直接测试连接', async () => {
    const emptyView: VideoSettingsView = {
      ...baseView,
      enabled: false,
      model: '',
      hasKey: false,
      keySource: 'none',
      configuredModels: [],
    };
    const upsertVideoModel = vi.fn(async () => baseView);
    const verifyVideoConnection = vi.fn(async () => '密钥和视频型号目录验证通过');

    render(
      <VideoSettings
        ports={{
          getVideoSettings: async () => emptyView,
          upsertVideoModel,
          verifyVideoConnection,
        }}
      />,
    );

    await screen.findByText('尚未配置视频模型');
    expect(screen.queryByLabelText('启用 AI 视频')).toBeNull();
    expect(screen.getByText(/已检测到图片模型保存的火山方舟 Ark 密钥/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '快速添加 Seedance 2.5（复用 Ark 密钥）' }));
    fireEvent.click(screen.getByRole('button', { name: '保存视频模型' }));
    await waitFor(() =>
      expect(upsertVideoModel).toHaveBeenCalledWith(
        expect.objectContaining({
          upstreamModel: 'doubao-seedance-2-5-260628',
          reuseSharedArkKey: true,
          setAsDefault: true,
        }),
      ),
    );

    fireEvent.click(await screen.findByRole('button', { name: '测试 Seedance 2.5 连接' }));
    await waitFor(() =>
      expect(verifyVideoConnection).toHaveBeenCalledWith({
        modelId: 'doubao-seedance-2-5-260628',
      }),
    );
    expect(await screen.findByText('密钥和视频型号目录验证通过')).toBeTruthy();
  });

  it('支持通过可视化品牌 VI 表单保存企业片尾配置，并在视频操作卡挂载封面 posterUrl', async () => {
    const saveVideoBrandVi = vi.fn(async (input) => ({
      workspacePath: '/workspace/demo',
      brandName: input.brandName ?? '',
      slogan: input.slogan ?? '',
      ctaText: input.ctaText ?? '',
      logoPath: input.logoPath ?? '',
      qrImagePath: input.qrImagePath ?? '',
      bgColor: input.bgColor ?? '#0f172a',
      accentColor: input.accentColor ?? '#2fa37a',
      textColor: input.textColor ?? '#ffffff',
    }));

    render(
      <VideoSettings
        ports={{
          getVideoSettings: async () => ({ ...baseView, ffmpegSource: 'bundled' }),
          getVideoBrandVi: async () => ({
            workspacePath: '/workspace/demo',
            brandName: '',
            slogan: '',
            ctaText: '',
            logoPath: '',
            qrImagePath: '',
            bgColor: '#0f172a',
            accentColor: '#2fa37a',
            textColor: '#ffffff',
          }),
          saveVideoBrandVi,
        }}
      />,
    );

    expect(await screen.findByText(/已就绪（随包）/)).toBeTruthy();
    fireEvent.click(screen.getByText('配置品牌尾板'));
    fireEvent.change(screen.getByLabelText('品牌名称'), { target: { value: 'EvoWork 智造' } });
    fireEvent.change(screen.getByLabelText('片尾 CTA'), { target: { value: '扫码预约演示' } });
    fireEvent.click(screen.getByText('保存品牌 VI'));

    await waitFor(() =>
      expect(saveVideoBrandVi).toHaveBeenCalledWith(
        expect.objectContaining({
          brandName: 'EvoWork 智造',
          ctaText: '扫码预约演示',
        }),
      ),
    );
    expect(await screen.findByText(/brand-vi\.json/)).toBeTruthy();
  });

  it('支持在设置页开启并保存商业旁白配音（TTS）配置', async () => {
    const saveVideoSettings = vi.fn(async (input) => ({
      ...baseView,
      ttsEnabled: input.ttsEnabled,
      ttsMode: input.ttsMode ?? 'volcengine-v1',
      ttsAppId: input.ttsAppId ?? '',
      ttsVoice: input.ttsVoice ?? 'zh_female_shuangkuaisisi_moon_bigtts',
      ttsHasKey: true,
    }));
    render(
      <VideoSettings
        ports={{
          getVideoSettings: async () => ({
            ...baseView,
            ttsEnabled: false,
            ttsMode: 'volcengine-v1',
            ttsBaseUrl: 'https://openspeech.bytedance.com/api/v1/tts',
            ttsVoice: 'zh_female_shuangkuaisisi_moon_bigtts',
            ttsAppId: '',
            ttsHasKey: false,
            ttsVoices: [
              {
                id: 'zh_female_shuangkuaisisi_moon_bigtts',
                name: '爽快思思（活力电商女声）',
                provider: 'volcengine',
              },
            ],
          }),
          saveVideoSettings,
        }}
      />,
    );

    fireEvent.click(await screen.findByText('配置商业配音'));
    fireEvent.click(screen.getByLabelText('启用商业旁白配音'));
    fireEvent.change(screen.getByLabelText('配音 App ID'), { target: { value: 'app-888' } });
    fireEvent.click(screen.getByText('保存配音设置'));

    await waitFor(() =>
      expect(saveVideoSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          ttsEnabled: true,
          ttsAppId: 'app-888',
        }),
      ),
    );
    expect(await screen.findByText('商业旁白配音（TTS）配置已保存。')).toBeTruthy();
  });

  it('在途任务支持取消、未知结果需显式确认后才放行、完成后展示受控视频预览', async () => {
    const cancelVideoOperation = vi.fn(async () => undefined);
    const acknowledgeVideoOutcome = vi.fn(async () => undefined);
    const onOpen = vi.fn();

    const runningOp: VideoOperationView = {
      id: 'vid_1',
      callId: 'call_1',
      status: 'running',
      model: 'doubao-seedance-2-5-260628',
      providerTaskId: 'task_1',
      shotId: 'S1',
      resolution: '1080p',
      aspectRatio: '16:9',
      durationSec: 5,
      generateAudio: true,
      artifactId: null,
      fileSizeBytes: null,
      errorCode: null,
      submitted: true,
    };

    const { rerender } = render(
      <VideoOperationCard
        ports={{
          getVideoOperations: async () => [runningOp],
          cancelVideoOperation,
          acknowledgeVideoOutcome,
        }}
        threadId="t1"
        callId="call_1"
        onOpen={onOpen}
      />,
    );

    expect(await screen.findByText('服务商正在渲染视频')).toBeTruthy();
    fireEvent.click(screen.getByText('取消生成'));
    await waitFor(() =>
      expect(cancelVideoOperation).toHaveBeenCalledWith({ threadId: 't1', operationId: 'vid_1' }),
    );

    // 切换为 outcomeUnknown：确认风险
    const unknownOp: VideoOperationView = {
      ...runningOp,
      status: 'outcomeUnknown',
      errorCode: 'VIDEO_OUTCOME_UNKNOWN',
    };
    rerender(
      <VideoOperationCard
        ports={{
          getVideoOperations: async () => [unknownOp],
          acknowledgeVideoOutcome,
        }}
        threadId="t1"
        callId="call_1"
        onOpen={onOpen}
      />,
    );
    expect(await screen.findByText('结果未知，可能已计费')).toBeTruthy();
    fireEvent.click(screen.getByText('确认可能重复计费后再生成'));
    fireEvent.click(screen.getByText('确认'));
    await waitFor(() =>
      expect(acknowledgeVideoOutcome).toHaveBeenCalledWith({ operationId: 'vid_1' }),
    );

    // 完成后渲染受控 <video>（含自动抽帧 poster）与打开按钮
    const doneOp: VideoOperationView = {
      ...runningOp,
      status: 'completed',
      artifactId: 'art_vid_1',
      posterUrl: 'http://127.0.0.1:19999/media/poster_1',
      fileSizeBytes: 1024 * 1024,
    };
    rerender(
      <VideoOperationCard
        ports={{
          getVideoOperations: async () => [doneOp],
          readResultPreview: async () => ({
            kind: 'video',
            name: 'render_v1.mp4',
            content: 'http://127.0.0.1:19999/media/art_vid_1',
          }),
        }}
        threadId="t1"
        callId="call_1"
        onOpen={onOpen}
      />,
    );
    const videoEl = (await screen.findByLabelText('AI 生成的视频')) as HTMLVideoElement;
    expect(videoEl.getAttribute('poster')).toBe('http://127.0.0.1:19999/media/poster_1');
    fireEvent.click(screen.getByText('打开视频'));
    expect(onOpen).toHaveBeenCalledWith('art_vid_1');
  });

  it('支持多视频模型列表：添加、切换默认、定向测试与删除', async () => {
    const multiView: VideoSettingsView = {
      ...baseView,
      enabled: true,
      configuredModels: [
        {
          id: 'doubao-seedance-2-5-260628',
          name: 'Seedance 2.5',
          provider: 'ark-seedance',
          upstreamModel: 'doubao-seedance-2-5-260628',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
          hasKey: true,
          keySource: 'shared-ark',
          keyLast4: '8888',
        },
        {
          id: 'doubao-seedance-2-6-flash-261215',
          name: 'Seedance 2.6 Flash',
          provider: 'ark-seedance',
          upstreamModel: 'doubao-seedance-2-6-flash-261215',
          baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
          hasKey: true,
          keySource: 'dedicated',
          keyLast4: '9999',
        },
      ],
    };
    const saveVideoSettings = vi.fn(async (input) => ({
      ...multiView,
      model: input.model,
      baseUrl: input.baseUrl,
    }));
    const upsertVideoModel = vi.fn(async (input) => ({
      ...multiView,
      configuredModels: [
        ...(multiView.configuredModels ?? []),
        {
          id: 'vid-custom',
          name: input.name ?? input.upstreamModel,
          provider: input.provider,
          upstreamModel: input.upstreamModel,
          baseUrl: input.baseUrl,
          hasKey: true,
          keySource: 'dedicated' as const,
        },
      ],
    }));
    const deleteVideoModel = vi.fn(async ({ id }: { id: string }) => ({
      ...multiView,
      configuredModels: multiView.configuredModels?.filter((m) => m.id !== id),
    }));
    const verifyVideoConnection = vi.fn(async () => 'Seedance 2.6 Flash 目录验证通过');

    render(
      <VideoSettings
        ports={{
          getVideoSettings: async () => multiView,
          saveVideoSettings,
          upsertVideoModel,
          deleteVideoModel,
          verifyVideoConnection,
        }}
      />,
    );

    await screen.findByText('Seedance 2.5');
    fireEvent.click(screen.getByRole('button', { name: '设为默认' }));
    await screen.findByText('已将默认视频模型切换为 Seedance 2.6 Flash。');
    await waitFor(() =>
      expect(saveVideoSettings).toHaveBeenCalledWith({
        enabled: true,
        model: 'doubao-seedance-2-6-flash-261215',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '测试 Seedance 2.6 Flash 连接' }));
    await screen.findByText('Seedance 2.6 Flash 目录验证通过');
    await waitFor(() =>
      expect(verifyVideoConnection).toHaveBeenCalledWith({
        modelId: 'doubao-seedance-2-6-flash-261215',
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '添加视频模型' }));
    fireEvent.change(screen.getByLabelText('视频上游模型 ID'), {
      target: { value: 'doubao-seedance-2-6-261215' },
    });
    // 关闭默认勾选的 Ark 复用，填写独立密钥
    fireEvent.click(screen.getByLabelText(/复用已保存的火山方舟 Ark 密钥/));
    fireEvent.change(screen.getByLabelText('视频模型 API Key'), {
      target: { value: 'vid-26-key' },
    });
    fireEvent.click(screen.getByRole('button', { name: '保存视频模型' }));
    await screen.findByText('视频模型已添加并生效，新任务即可使用。');
    await waitFor(() =>
      expect(upsertVideoModel).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'ark-seedance',
          upstreamModel: 'doubao-seedance-2-6-261215',
          apiKey: 'vid-26-key',
        }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: '删除 Seedance 2.5' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await screen.findByText('视频模型已删除。');
    await waitFor(() =>
      expect(deleteVideoModel).toHaveBeenCalledWith({ id: 'doubao-seedance-2-5-260628' }),
    );
  });
});

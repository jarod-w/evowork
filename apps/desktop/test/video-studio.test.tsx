// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoStudioView } from '../src/renderer/views/video-studio.js';
import type {
  StudioGenerateShotInput,
  VideoOperationView,
  VideoStudioProjectView,
} from '../src/shared/ipc.js';

afterEach(cleanup);

function sampleProject(): VideoStudioProjectView {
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
        title: '产品微距开场',
        prompt: '产品微距缓推',
        resolution: '1080p',
        durationSec: 5,
        generateAudio: true,
        included: true,
        referenceImageRefs: [],
        referenceImageNames: [],
        referencePreviewUrls: [],
        operationId: null,
      },
    ],
    subtitles: [{ startSec: 0.25, endSec: 2.5, text: 'EvoPod Air 新品首发。' }],
    voiceoverRef: null,
    ttsVoice: 'zh_female_shuangkuaisisi_moon_bigtts',
    ttsSpeed: 1.05,
    bgmPath: '',
    bgmName: '',
    bgmDucking: true,
    watermarkEnabled: true,
    updatedAt: Date.now(),
  };
}

describe('桌面端「视频工作室」（方案 B：侧栏独立一级视图，设计 29）', () => {
  it('支持 AI 优化脚本（采纳对照预览）并一键拆解同步到分镜画布', async () => {
    const project = sampleProject();
    const saveVideoStudioProject = vi.fn(async (input): Promise<VideoStudioProjectView> => ({
      ...project,
      ...input,
      id: project.id,
      workspacePath: input.workspacePath ?? project.workspacePath,
      voiceoverRef: input.voiceoverRef ?? project.voiceoverRef,
      ttsVoice: input.ttsVoice ?? project.ttsVoice,
      ttsSpeed: input.ttsSpeed ?? project.ttsSpeed,
      bgmPath: input.bgmPath ?? project.bgmPath,
      bgmName: input.bgmName ?? project.bgmName,
      bgmDucking: input.bgmDucking ?? project.bgmDucking,
      watermarkEnabled: input.watermarkEnabled ?? project.watermarkEnabled,
      updatedAt: Date.now(),
    }));
    const studioOptimizeScript = vi.fn(async () => ({
      optimizedScript: '开会太吵听不清？3 秒切换静音结界！\n99.2% 智能降噪。\n限时 ¥299 扫码体验！',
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
          listVideoStudioProjects: async () => [project],
          saveVideoStudioProject,
          studioOptimizeScript,
          getVideoOperations: async () => [],
        }}
      />,
    );

    fireEvent.click(await screen.findByText('AI 优化当前脚本'));
    await waitFor(() => expect(studioOptimizeScript).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('AI 优化建议 · 黄金3秒强化版')).toBeTruthy();

    fireEvent.click(screen.getByText('采纳优化版'));
    await waitFor(() =>
      expect((screen.getByLabelText('完整广告脚本') as HTMLTextAreaElement).value).toContain(
        '3 秒切换静音结界',
      ),
    );

    fireEvent.click(screen.getByText('一键拆解到分镜画布并同步字幕'));
    expect(await screen.findByText('S3')).toBeTruthy();
  });

  it('单镜调用 Seedance 经 K6 弹窗确认（取消零调用，确认后提交），支持上传参考图与 ¥0 本地合成', async () => {
    const project = sampleProject();
    const completedOp: VideoOperationView = {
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
      artifactId: 'art_1',
      posterUrl: 'http://127.0.0.1:19999/media/p1',
      fileSizeBytes: 1024,
      errorCode: null,
      submitted: true,
    };

    const studioGenerateShot = vi.fn(async (_input: StudioGenerateShotInput) => completedOp);
    const studioComposeLocal = vi.fn(async () => ({
      ...completedOp,
      id: 'vidc_1',
      operationKind: 'compose_local' as const,
      shotId: 'v1',
    }));
    const importVideoStudioAsset = vi.fn(async () => ({
      fileName: 'product.png',
      relativePath: 'artifacts/videos/studio-assets/product.png',
      previewUrl: 'http://127.0.0.1:19999/media/ref1',
      referenceRef: 'vref_1',
    }));

    let ops: VideoOperationView[] = [];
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
          listVideoStudioProjects: async () => [project],
          saveVideoStudioProject: async (input): Promise<VideoStudioProjectView> => ({
            ...project,
            ...input,
            id: project.id,
            workspacePath: input.workspacePath ?? project.workspacePath,
            voiceoverRef: input.voiceoverRef ?? project.voiceoverRef,
            ttsVoice: input.ttsVoice ?? project.ttsVoice,
            ttsSpeed: input.ttsSpeed ?? project.ttsSpeed,
            bgmPath: input.bgmPath ?? project.bgmPath,
            bgmName: input.bgmName ?? project.bgmName,
            bgmDucking: input.bgmDucking ?? project.bgmDucking,
            watermarkEnabled: input.watermarkEnabled ?? project.watermarkEnabled,
            updatedAt: Date.now(),
          }),
          getVideoOperations: async () => ops,
          importVideoStudioAsset,
          studioGenerateShot: async (input) => {
            ops = [completedOp];
            return studioGenerateShot(input);
          },
          studioComposeLocal,
        }}
      />,
    );

    // 切到「2. 镜头」上传本地参考图
    fireEvent.click(await screen.findByRole('tab', { name: '2. 镜头' }));
    const fileInput = screen.getByLabelText('上传镜头参考图片') as HTMLInputElement;
    const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'product.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    await waitFor(() => expect(importVideoStudioAsset).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('product.png')).toBeTruthy();

    // 点击生成本镜 → 取消零调用
    fireEvent.click(screen.getByText('调用 Seedance 生成 / 重做本镜'));
    expect(await screen.findByText(/确认调用云端视频模型生成镜头 S1/)).toBeTruthy();
    fireEvent.click(screen.getByText('取消'));
    expect(studioGenerateShot).not.toHaveBeenCalled();

    // 再次点击 → 确认后真正调用 Seedance（携带上传的 referenceRef）
    fireEvent.click(screen.getByText('调用 Seedance 生成 / 重做本镜'));
    fireEvent.click(await screen.findByText('确认本次上传与费用'));
    await waitFor(() =>
      expect(studioGenerateShot).toHaveBeenCalledWith(
        expect.objectContaining({
          shotId: 'S1',
          confirmed: true,
          referenceImageRefs: ['vref_1'],
        }),
      ),
    );

    // 一键本地合成（¥0）
    fireEvent.click(screen.getByText(/一键本地合成 16:9/));
    await waitFor(() =>
      expect(studioComposeLocal).toHaveBeenCalledWith(
        expect.objectContaining({
          studioId: 'studio_1',
          clipRefs: ['vid_s1'],
          aspectRatio: '16:9',
        }),
      ),
    );
  });
});

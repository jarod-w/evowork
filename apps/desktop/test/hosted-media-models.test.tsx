// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  HOSTED_IMAGE_MODELS_ENV,
  HOSTED_VIDEO_MODELS_ENV,
  TENANT_MODELS_ENV,
} from '@evowork/gateway';
import { generateEs256KeyPair, signAccessToken } from '@evowork/account';

import { createAccountSession, REFRESH_SECRET, type AccountVault } from '../src/main/account.js';
import { ImageSettings } from '../src/renderer/components/image-settings.js';
import { VideoSettings } from '../src/renderer/components/video-settings.js';
import { VideoStudioView } from '../src/renderer/views/video-studio.js';

afterEach(cleanup);

function memoryVault(initial: Record<string, string> = {}): AccountVault {
  const map = new Map(Object.entries(initial));
  return {
    get: (k) => map.get(k),
    set: (k, v) => {
      map.set(k, v);
      return true;
    },
    remove: (k) => {
      map.delete(k);
      return true;
    },
  };
}

describe('桌面端托管生图与生视频模型同步与展示', () => {
  it('account.restore 从 /v1/catalog 分别同步文本、生图、生视频托管模型且互不污染', async () => {
    const keys = generateEs256KeyPair();
    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = signAccessToken(
      keys.privatePem,
      {
        sub: 'usr_1',
        tenant: 'ten_1',
        role: 'member',
        aud: 'evowork-enterprise',
        position: 'sales',
        data_scope: 'self',
        scope: 'gateway',
        quotaClass: 'default',
        deviceId: 'dev_1',
        iat: nowSec,
        exp: nowSec + 900,
      },
      keys.kid,
    );
    const vault = memoryVault({ [REFRESH_SECRET]: 'ref_initial' });
    const flags = new Map<string, string>();
    const fetchFn: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/v1/oauth/token')) {
        return new Response(JSON.stringify({ accessToken, refreshToken: 'ref_next' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/catalog')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'deepseek-chat',
                displayName: 'DeepSeek',
                provider: 'deepseek',
                upstreamModel: 'deepseek-chat',
                adapter: 'deepseek',
                kind: 'text',
              },
              {
                id: 'hosted-seedream',
                displayName: 'Seedream 5.0',
                provider: 'ark-seedream',
                upstreamModel: 'doubao-seedream-5-0-flash-260915',
                adapter: 'ark-seedream',
                kind: 'image',
              },
              {
                id: 'hosted-seedance',
                displayName: 'Seedance 2.5',
                provider: 'ark-seedance',
                upstreamModel: 'doubao-seedance-2-5-260628',
                adapter: 'ark-seedance',
                kind: 'video',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/quota')) {
        return new Response(JSON.stringify({ used: 0, limit: 1000 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };

    const session = createAccountSession({
      identityOrigin: 'https://account.nucleant.cn',
      webOrigin: 'https://account.nucleant.cn',
      vault,
      readFlag: (k) => flags.get(k),
      writeFlag: (k, v) => flags.set(k, v),
      openExternal: async () => undefined,
      fetchFn,
    });

    await session.restore();
    expect(session.hostedImageModels()).toEqual([
      {
        id: 'hosted-seedream',
        name: 'Seedream 5.0',
        provider: 'ark-seedream',
        upstreamModel: 'doubao-seedream-5-0-flash-260915',
      },
    ]);
    expect(session.hostedVideoModels()).toEqual([
      {
        id: 'hosted-seedance',
        name: 'Seedance 2.5',
        provider: 'ark-seedance',
        upstreamModel: 'doubao-seedance-2-5-260628',
      },
    ]);

    const injected = session.gatewayInject();
    expect(JSON.parse(injected[TENANT_MODELS_ENV] ?? '[]')).toHaveLength(1);
    expect(JSON.parse(injected[HOSTED_IMAGE_MODELS_ENV] ?? '[]')).toHaveLength(1);
    expect(JSON.parse(injected[HOSTED_VIDEO_MODELS_ENV] ?? '[]')).toHaveLength(1);
    session.dispose();
  });

  it('图片与视频设置页对托管模型展示「云端托管」徽标并隐藏本地编辑与删除按钮', async () => {
    render(
      <>
        <ImageSettings
          ports={{
            getImageSettings: async () => ({
              enabled: true,
              model: 'hosted-seedream',
              baseUrl: 'hosted',
              hasKey: true,
              models: [{ id: 'hosted-seedream', name: 'Seedream 5.0' }],
              configuredModels: [
                {
                  id: 'hosted-seedream',
                  name: 'Seedream 5.0',
                  provider: 'ark-seedream',
                  upstreamModel: 'doubao-seedream-5-0-flash-260915',
                  baseUrl: 'hosted',
                  hasKey: true,
                  keySource: 'hosted',
                  credentialSource: 'hosted',
                },
              ],
              secretBackend: 'keychain',
            }),
            upsertImageModel: async () => {
              throw new Error('should not edit hosted');
            },
            deleteImageModel: async () => {
              throw new Error('should not delete hosted');
            },
          }}
        />
        <VideoSettings
          ports={{
            getVideoSettings: async () => ({
              enabled: true,
              model: 'hosted-seedance',
              baseUrl: 'hosted',
              hasKey: true,
              keySource: 'hosted',
              models: [{ id: 'hosted-seedance', name: 'Seedance 2.5' }],
              configuredModels: [
                {
                  id: 'hosted-seedance',
                  name: 'Seedance 2.5',
                  provider: 'ark-seedance',
                  upstreamModel: 'doubao-seedance-2-5-260628',
                  baseUrl: 'hosted',
                  hasKey: true,
                  keySource: 'hosted',
                  credentialSource: 'hosted',
                },
              ],
              secretBackend: 'keychain',
            }),
            upsertVideoModel: async () => {
              throw new Error('should not edit hosted');
            },
            deleteVideoModel: async () => {
              throw new Error('should not delete hosted');
            },
          }}
        />
      </>,
    );

    expect(await screen.findByText('Seedream 5.0')).toBeTruthy();
    expect(await screen.findByText('Seedance 2.5')).toBeTruthy();
    expect(screen.getAllByText('云端托管')).toHaveLength(2);
    expect(screen.getAllByText('组织云端托管（无需本地密钥）')).toHaveLength(2);
    expect(screen.queryByLabelText('编辑 Seedream 5.0')).toBeNull();
    expect(screen.queryByLabelText('删除 Seedream 5.0')).toBeNull();
    expect(screen.queryByLabelText('编辑 Seedance 2.5')).toBeNull();
    expect(screen.queryByLabelText('删除 Seedance 2.5')).toBeNull();
  });

  it('视频工作室使用云端托管视频模型时在确认弹窗显示组织云端托管网关而非原始 hosted 标识', async () => {
    const project = {
      id: 'studio_hosted_1',
      title: '托管模型测试项目',
      workspacePath: '/tmp/ws',
      aspectRatio: '16:9' as const,
      resolution: '1080p' as const,
      modelId: 'hosted-seedance',
      scriptText: '镜头一开场展示产品。',
      voiceEnabled: false,
      scriptStyle: 'hook' as const,
      targetDurationSec: 5,
      voiceoverRef: null,
      ttsVoice: '',
      ttsSpeed: 1,
      bgmPath: '',
      bgmName: '',
      bgmDucking: false,
      watermarkEnabled: false,
      subtitlesEnabled: false,
      outroEnabled: false,
      updatedAt: Date.now(),
      shots: [
        {
          id: 'S1',
          title: '镜头 1',
          narration: '镜头一开场展示产品。',
          prompt: '产品特写缓慢推进，柔和自然光。',
          modelId: 'hosted-seedance',
          resolution: '1080p' as const,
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
      subtitles: [],
    };
    render(
      <VideoStudioView
        workspacePath="/tmp/ws"
        ports={{
          getVideoSettings: async () => ({
            enabled: true,
            model: 'hosted-seedance',
            baseUrl: 'hosted',
            hasKey: true,
            keySource: 'hosted',
            models: [{ id: 'hosted-seedance', name: 'Seedance 2.5' }],
            configuredModels: [
              {
                id: 'hosted-seedance',
                name: 'Seedance 2.5',
                provider: 'ark-seedance',
                upstreamModel: 'doubao-seedance-2-5-260628',
                baseUrl: 'hosted',
                hasKey: true,
                keySource: 'hosted',
                credentialSource: 'hosted',
              },
            ],
            secretBackend: 'keychain',
          }),
          listVideoStudioProjects: async () => [project],
          getVideoOperations: async () => [],
          saveVideoStudioProject: async () => project,
        }}
      />,
    );

    fireEvent.click(await screen.findByText('托管模型测试项目'));
    fireEvent.click(await screen.findByRole('button', { name: '生成 1 个镜头' }));

    expect(await screen.findByText(/组织云端托管网关/)).toBeTruthy();
    expect(screen.getByText(/组织云端托管（无需本地密钥）/)).toBeTruthy();
  });
});

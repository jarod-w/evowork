import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStore } from '@evowork/store';
import type { Adapter } from '@evowork/kernel-adapter';
import { createImageHost, type ImageHost } from '../src/main/image-host.js';
import { createVideoHost, type VideoHost } from '../src/main/video-host.js';

function createMemoryVault(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    vault: {
      get: (name: string) => map.get(name),
      set: (name: string, value: string) => {
        map.set(name, value);
        return true;
      },
      remove: (name: string) => map.delete(name),
    },
  };
}

const fakeAdapter = {
  isDesktopInteractiveTurn: () => true,
  requestComputerUseConsent: async () => ({ decision: 'cancel' as const }),
  cancelImageApprovals: () => undefined,
  cancelVideoApprovals: () => undefined,
  resolveImageToolCall: () => undefined,
  resolveVideoToolCall: () => undefined,
} as unknown as Adapter;

const closables: Array<{ close(): void }> = [];

afterEach(() => {
  for (const h of closables.splice(0)) h.close();
});

describe('桌面图片/视频宿主多模型配置管理', () => {
  it('图片宿主自动迁移旧配置、支持多模型增删改与无重启切换默认模型，且视图不泄露明文密钥', async () => {
    const store = openStore({ path: ':memory:' });
    store.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run(
      'image.settings',
      JSON.stringify({
        enabled: true,
        model: 'doubao-seedream-5-0-flash-260915',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
      }),
    );
    const { map, vault } = createMemoryVault({ ARK_API_KEY: 'ark-secret-1111' });
    const restartGateway = vi.fn(async () => undefined);
    const host: ImageHost = createImageHost({
      store,
      adapter: () => fakeAdapter,
      vault,
      secretBackend: 'keychain',
      envValue: (name) => map.get(name),
      gateway: () => ({ baseUrl: 'http://127.0.0.1:8787/v1' }),
      denied: () => false,
      configure: () => undefined,
      restartGateway,
    });
    closables.push(host);

    // 自动迁移旧单配置为首条 profile
    const initial = host.view();
    expect(initial.configuredModels).toHaveLength(1);
    expect(initial.configuredModels![0]).toMatchObject({
      id: 'doubao-seedream-5-0-flash-260915',
      provider: 'ark-seedream',
      hasKey: true,
      keySource: 'shared-ark',
      keyLast4: '1111',
    });

    // 新增第二个 OpenAI Images 模型（独立密钥槽）
    const afterAdd = await host.upsertModel({
      name: 'OpenAI GPT Image 1',
      provider: 'openai-images',
      upstreamModel: 'gpt-image-1',
      baseUrl: 'https://api.openai.com/v1/',
      apiKey: 'sk-openai-2222',
      setAsDefault: false,
    });
    expect(afterAdd.configuredModels).toHaveLength(2);
    expect(afterAdd.model).toBe('doubao-seedream-5-0-flash-260915');
    expect(restartGateway).toHaveBeenCalledTimes(1);
    expect(map.get('EVOWORK_IMAGE_KEY_1')).toBe('sk-openai-2222');
    // 视图绝不包含明文密钥
    expect(JSON.stringify(afterAdd)).not.toContain('sk-openai-2222');
    expect(JSON.stringify(afterAdd)).not.toContain('ark-secret-1111');

    // 在已配置模型间切换默认模型：不需要重启网关
    const addedId = afterAdd.configuredModels![1]!.id;
    const afterSwitch = await host.save({
      enabled: true,
      model: addedId,
      baseUrl: 'https://api.openai.com/v1/',
    });
    expect(afterSwitch.model).toBe(addedId);
    expect(restartGateway).toHaveBeenCalledTimes(1);

    // 删除第二个模型后清理独立密钥槽，默认模型回落至第一条
    const afterDelete = await host.deleteModel(addedId);
    expect(afterDelete.configuredModels).toHaveLength(1);
    expect(afterDelete.model).toBe('doubao-seedream-5-0-flash-260915');
    expect(afterDelete.enabled).toBe(true);
    expect(map.has('EVOWORK_IMAGE_KEY_1')).toBe(false);
    expect(restartGateway).toHaveBeenCalledTimes(2);

    // 删除最后一条配置后自动停用图片工具并回到空列表
    const afterClear = await host.deleteModel('doubao-seedream-5-0-flash-260915');
    expect(afterClear.configuredModels).toHaveLength(0);
    expect(afterClear.model).toBe('');
    expect(afterClear.enabled).toBe(false);
    expect(restartGateway).toHaveBeenCalledTimes(3);
  });

  it('视频宿主默认空态不静默开启，支持多模型增删、独立密钥与复用 Ark 密钥并存，切换默认模型不重启网关', async () => {
    const store = openStore({ path: ':memory:' });
    const { map, vault } = createMemoryVault({ ARK_API_KEY: 'ark-shared-3333' });
    const restartGateway = vi.fn(async () => undefined);
    const configuredStates: boolean[] = [];
    const host: VideoHost = createVideoHost({
      store,
      adapter: () => fakeAdapter,
      vault,
      secretBackend: 'keychain',
      envValue: (name) => map.get(name),
      gateway: () => ({ baseUrl: 'http://127.0.0.1:8787/v1' }),
      denied: () => false,
      configure: (enabled) => configuredStates.push(enabled),
      restartGateway,
    });
    closables.push(host);

    // 即使已有图片 Ark 密钥，未添加视频模型时默认为空且不静默开启视频工具
    const initial = host.view();
    expect(initial.configuredModels).toHaveLength(0);
    expect(initial.enabled).toBe(false);
    expect(initial.sharedArkAvailable).toBe(true);
    expect(initial.sharedArkKeyLast4).toBe('3333');
    expect(configuredStates).toEqual([false]);

    // 添加第一个 Seedance 2.5 模型并复用 Ark 密钥：自动生效
    const afterFirst = await host.upsertModel({
      name: 'Seedance 2.5',
      provider: 'ark-seedance',
      upstreamModel: 'doubao-seedance-2-5-260628',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
      reuseSharedArkKey: true,
      setAsDefault: true,
    });
    expect(afterFirst.enabled).toBe(true);
    expect(afterFirst.configuredModels).toHaveLength(1);
    expect(afterFirst.configuredModels![0]).toMatchObject({
      hasKey: true,
      keySource: 'shared-ark',
      keyLast4: '3333',
    });
    expect(restartGateway).toHaveBeenCalledTimes(1);

    // 新增第二个 Seedance 2.6 Flash 模型并配置独立密钥
    const afterAdd = await host.upsertModel({
      name: 'Seedance 2.6 Flash（快速试跑）',
      provider: 'ark-seedance',
      upstreamModel: 'doubao-seedance-2-6-flash-261215',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
      apiKey: 'vid-dedicated-4444',
      setAsDefault: false,
    });
    expect(afterAdd.configuredModels).toHaveLength(2);
    expect(afterAdd.model).toBe(afterFirst.model);
    expect(restartGateway).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(afterAdd)).not.toContain('vid-dedicated-4444');
    expect(JSON.stringify(afterAdd)).not.toContain('ark-shared-3333');

    // 在已配置模型间切换默认视频模型：不再重启网关
    const flashId = afterAdd.configuredModels![1]!.id;
    const switched = await host.save({
      enabled: true,
      model: flashId,
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    });
    expect(switched.model).toBe(flashId);
    expect(restartGateway).toHaveBeenCalledTimes(2);

    // 删除该模型并检查剩余列表，再删除最后一个自动停用
    const afterDelete = await host.deleteModel(flashId);
    expect(afterDelete.configuredModels).toHaveLength(1);
    expect(afterDelete.model).toBe(afterFirst.model);
    expect(afterDelete.enabled).toBe(true);

    const afterClear = await host.deleteModel(afterFirst.model);
    expect(afterClear.configuredModels).toHaveLength(0);
    expect(afterClear.enabled).toBe(false);
    expect(configuredStates.at(-1)).toBe(false);
  });

  it('studioPlanScript 支持看图识人并在模型不支持图片时自动回退纯文本，且 saveStudioProject 持久化导演字段', async () => {
    const store = openStore({ path: ':memory:' });
    const { map, vault } = createMemoryVault();
    const host: VideoHost = createVideoHost({
      store,
      adapter: () => fakeAdapter,
      vault,
      secretBackend: 'keychain',
      envValue: (name) => map.get(name),
      gateway: () => ({ baseUrl: 'http://127.0.0.1:8787/v1' }),
      denied: () => false,
      configure: () => undefined,
      restartGateway: async () => undefined,
    });
    closables.push(host);

    const tmpWs = mkdtempSync(join(tmpdir(), 'evowork-director-test-'));
    try {
      const relImg = '.evowork/video-studio/ref.png';
      mkdirSync(join(tmpWs, '.evowork/video-studio'), { recursive: true });
      writeFileSync(join(tmpWs, relImg), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));

      const fetchBodies: string[] = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        fetchBodies.push(bodyStr);
        if (fetchBodies.length === 1) {
          return new Response('model does not support input_image', { status: 400 });
        }
        const planJson = JSON.stringify({
          title: '母子机场出行',
          direction: '智能匹配（剧情 · 情景短剧）',
          beauty: '真实',
          bgmMood: '轻快温暖',
          transition: '硬切',
          sceneContinuity: '候机厅落地窗自然光',
          assetBindings: [
            { tag: 'Image1', binding: '人物B', note: '按文中引用使用，不采图中文字。' },
          ],
          entities: [
            { id: 'E1', name: '人物A', appearance: '浅灰卫衣青年', voice: '轻松男声' },
            { id: 'E2', name: '人物B', appearance: '深蓝开衫母亲', voice: '温柔女声' },
          ],
          shots: [
            {
              durationSec: 2,
              shotSize: '中近景',
              camera: '正面平视',
              prompt: '母子并排坐着微笑',
              speaker: '人物B',
              narration: '我们出发啦。',
              lipSync: 'lip',
              refTag: 'Image1',
            },
            {
              durationSec: 25,
              shotSize: '特写',
              camera: '低角度缓推',
              prompt: '手提随身包准备登机',
              speaker: '人物B',
              narration: '证件都在我这儿。',
              lipSync: 'voiceover',
            },
          ],
        });
        const sse = `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: planJson })}\n\ndata: [DONE]\n\n`;
        return new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      });

      try {
        const res = await host.studioPlanScript(tmpWs, {
          brief: '帮我生成一个母子出行的视频',
          style: 'drama',
          targetDurationSec: 20,
          aspectRatio: '16:9',
          modelId: 'deepseek-chat',
          referenceImages: [{ tag: 'Image1', fileName: 'ref.png', relativePath: relImg }],
        });

        expect(fetchBodies).toHaveLength(2);
        expect(fetchBodies[0]).toContain('input_image');
        expect(fetchBodies[0]).toContain('data:image/png;base64,');
        expect(fetchBodies[1]).not.toContain('input_image');
        expect(res.visionUsed).toBe(false);
        expect(res.title).toBe('母子机场出行');
        expect(res.entities).toHaveLength(2);
        expect(res.shots[0]!.durationSec).toBe(4);
        expect(res.shots[1]!.durationSec).toBe(15);
        expect(res.modelUsed).toBe('deepseek-chat');

        const plan = () =>
          host.studioPlanScript(tmpWs, {
            brief: '车间\n演示扫码',
            style: 'drama',
            targetDurationSec: 15,
            aspectRatio: '16:9',
            referenceImages: [{ tag: 'Image1', fileName: 'ref.png', relativePath: relImg }],
            modelId: 'deepseek-chat',
          });
        // 非图片能力错误不要重发，流内失败优先于已接收的部分 JSON。
        fetchSpy
          .mockClear()
          .mockResolvedValueOnce(new Response('Insufficient balance', { status: 402 }))
          .mockResolvedValueOnce(
            new Response(
              'data: {"type":"response.output_text.delta","delta":"{"}\n\ndata: {"type":"response.failed","response":{"error":{"code":"insufficient_quota","message":"quota"}}}\n',
            ),
          )
          .mockRejectedValueOnce(new DOMException('time limit', 'TimeoutError'))
          .mockResolvedValueOnce(
            new Response('data: {"type":"response.output_text.delta","delta":"not json"}\n'),
          );
        await expect(plan()).rejects.toThrow('余额');
        await expect(plan()).rejects.toThrow('额度不足');
        await expect(plan()).rejects.toThrow('超时');
        await expect(plan()).rejects.toThrow('未返回结构化导演分镜');
        expect(fetchSpy).toHaveBeenCalledTimes(4);
      } finally {
        fetchSpy.mockRestore();
      }

      // 验证 saveStudioProject 持久化并返回导演字段
      const saved = host.saveStudioProject(
        {
          title: '母子机场出行',
          workspacePath: tmpWs,
          lastPlanModelId: 'deepseek-chat',
          aspectRatio: '16:9',
          resolution: '1080p',
          scriptText: '我们出发啦。',
          scriptStyle: 'drama',
          targetDurationSec: 20,
          brief: '帮我生成一个母子出行的视频',
          direction: '智能匹配（剧情 · 情景短剧）',
          beauty: '真实',
          bgmMood: '轻快温暖',
          transition: '硬切',
          sceneContinuity: '候机厅落地窗自然光',
          entities: [{ id: 'E1', name: '人物A', appearance: '浅灰卫衣青年', voice: '轻松男声' }],
          assetMappings: [
            { tag: 'Image1', fileName: 'ref.png', binding: '人物A', note: '补充参考图' },
          ],
          shots: [],
          subtitles: [],
          voiceoverRef: null,
          ttsVoice: 'zh_female_shuangkuaisisi_moon_bigtts',
          ttsSpeed: 1,
          bgmPath: '',
          bgmName: '',
          bgmDucking: true,
          watermarkEnabled: true,
        },
        tmpWs,
      );
      const reloaded = host.listStudioProjects().find((p) => p.id === saved.id);
      expect(reloaded?.lastPlanModelId).toBe('deepseek-chat');
      expect(reloaded?.brief).toBe('帮我生成一个母子出行的视频');
      expect(reloaded?.sceneContinuity).toBe('候机厅落地窗自然光');
      expect(reloaded?.entities).toHaveLength(1);
      expect(reloaded?.assetMappings?.[0]?.tag).toBe('Image1');
    } finally {
      rmSync(tmpWs, { recursive: true, force: true });
    }
  });
});

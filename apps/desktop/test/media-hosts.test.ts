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
    expect(map.has('EVOWORK_IMAGE_KEY_1')).toBe(false);
    expect(restartGateway).toHaveBeenCalledTimes(2);

    // 不能删除最后一条配置
    await expect(host.deleteModel('doubao-seedream-5-0-flash-260915')).rejects.toThrow(
      '至少保留一个图片模型配置。',
    );
  });

  it('视频宿主支持多模型增删、独立密钥与复用 Ark 密钥并存，切换默认模型不重启网关', async () => {
    const store = openStore({ path: ':memory:' });
    const { map, vault } = createMemoryVault({ ARK_API_KEY: 'ark-shared-3333' });
    const restartGateway = vi.fn(async () => undefined);
    const host: VideoHost = createVideoHost({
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

    const initial = host.view();
    expect(initial.configuredModels).toHaveLength(1);
    expect(initial.configuredModels![0]).toMatchObject({
      hasKey: true,
      keySource: 'shared-ark',
      keyLast4: '3333',
    });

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
    expect(afterAdd.model).toBe(initial.model);
    expect(restartGateway).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(afterAdd)).not.toContain('vid-dedicated-4444');
    expect(JSON.stringify(afterAdd)).not.toContain('ark-shared-3333');

    // 先启用 AI 视频（enabled 变化会重启一次网关）
    const flashId = afterAdd.configuredModels![1]!.id;
    await host.save({
      enabled: true,
      model: initial.model,
      baseUrl: initial.baseUrl,
    });
    expect(restartGateway).toHaveBeenCalledTimes(2);

    // 已启用状态下切换默认视频模型：不再重启网关
    const switched = await host.save({
      enabled: true,
      model: flashId,
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    });
    expect(switched.model).toBe(flashId);
    expect(restartGateway).toHaveBeenCalledTimes(2);

    // 删除该模型并检查剩余列表
    const afterDelete = await host.deleteModel(flashId);
    expect(afterDelete.configuredModels).toHaveLength(1);
    expect(afterDelete.model).toBe(initial.model);
  });
});

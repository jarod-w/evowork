/**
 * 第 ②' 层的线上形状（11 §12 第 13 条）：本机进程环境里的目录
 * **不能带 apiKey，也不能带上游 baseUrl**。
 */
import { describe, expect, it } from 'vitest';

import { encodeTenantModels, parseTenantModels } from '../src/tenant-models.js';

describe('租户目录：带密钥或上游地址的条目丢掉', () => {
  it('干净的条目能解析，类型里本来就没有 key', () => {
    const { specs, dropped } = parseTenantModels(
      JSON.stringify([
        {
          id: 'evowork/hosted-flash',
          displayName: '托管',
          provider: 'deepseek',
          upstreamModel: 'deepseek-v4-flash',
        },
      ]),
    );
    expect(dropped).toBe(0);
    expect(specs).toHaveLength(1);
    expect(specs[0]).not.toHaveProperty('apiKey');
    expect(specs[0]).not.toHaveProperty('baseUrl');
  });

  it('出现 apiKey 或 baseUrl 就丢那一条 —— 那是服务端内部形状漏到了本机', () => {
    const leaked = parseTenantModels(
      JSON.stringify([
        {
          id: 'evowork/leak-key',
          displayName: '漏',
          provider: 'deepseek',
          upstreamModel: 'x',
          apiKey: 'sk-should-never-land',
        },
        {
          id: 'evowork/leak-url',
          displayName: '漏',
          provider: 'deepseek',
          upstreamModel: 'x',
          baseUrl: 'https://api.deepseek.com',
        },
      ]),
    );
    expect(leaked.specs).toEqual([]);
    expect(leaked.dropped).toBe(2);
  });

  it('编码结果里同样没有那两项', () => {
    const encoded = encodeTenantModels([
      {
        id: 'evowork/hosted-flash',
        provider: 'deepseek',
        upstreamModel: 'deepseek-v4-flash',
        displayName: '托管',
        tier: 'standard',
        verified: false,
        unverified: [],
        notes: '',
        capabilities: {
          streaming: true,
          toolCalls: true,
          parallelToolCalls: false,
          reasoning: false,
          promptCache: false,
          imageInput: false,
          maxContextTokens: 8_000,
        },
      },
    ]);
    expect(encoded).not.toContain('apiKey');
    expect(encoded).not.toContain('baseUrl');
    expect(encoded).not.toContain('sk-');
  });
});

describe('租户默认模型的能力位也走能力表', () => {
  it("租户配的 kimi-k3 能读图 —— ②' 层不该是 ③ 层那个缺陷的第二份拷贝", () => {
    const raw = JSON.stringify([
      { id: 'evowork/kimi-k3', provider: 'moonshot', upstreamModel: 'kimi-k3' },
    ]);
    expect(parseTenantModels(raw).specs[0]?.capabilities.imageInput).toBe(true);
  });

  it('认不出来的型号仍然什么都不承诺', () => {
    const raw = JSON.stringify([{ id: 't/x', provider: 'private', upstreamModel: 'x' }]);
    const spec = parseTenantModels(raw).specs[0];
    expect(spec?.capabilities.imageInput).toBe(false);
    expect(spec?.unverified.length).toBeGreaterThanOrEqual(7);
  });

  it('账号目录的 private/厂商/型号 按写明的文档补能力位，下拉不再整行划掉', () => {
    const ids = [
      'deepseek/deepseek-v4.1-flash-1017',
      'minimax/minimax-m3.1-flash',
      'minimax/MiniMax-M4',
      'moonshotai/kimi-k3',
      'moonshotai/kimi-k3.1-pro',
      'qwen/qwen3.8-max',
      'qwen/qwen4-max',
    ];
    for (const upstreamModel of ids) {
      const spec = parseTenantModels(
        JSON.stringify([{ id: `hosted/${upstreamModel}`, provider: 'private', upstreamModel }]),
      ).specs[0];
      expect(spec?.capabilities.reasoning, upstreamModel).toBe(true);
      expect(spec?.capabilities.imageInput, upstreamModel).toBe(true);
      expect(spec?.capabilities.parallelToolCalls, upstreamModel).toBe(true);
      expect(spec?.provider, upstreamModel).toBe('private');
    }
  });
});

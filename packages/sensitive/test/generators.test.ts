import { describe, expect, it } from 'vitest';

import {
  computeCnIdCheckChar,
  computeLuhnCheckDigit,
  computeUsccCheckChar,
  createDefaultSensitivePolicy,
  createMasterKeyProvider,
  generateReplacement,
  hexToBytes,
  isValidCnIdCard,
  isValidCnUscc,
  isValidLuhn,
  partialMask,
} from '../src/index.js';

describe('同格式、过校验的确定性仿真生成器（26 §6）', () => {
  const keyProvider = createMasterKeyProvider(
    hexToBytes('11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff'),
  );
  const policy = { ...createDefaultSensitivePolicy(), enabled: true };

  function makeCtx(session = 'thread-1', overridePolicy = policy) {
    return {
      sessionKey: keyProvider.deriveSessionKey({
        tenant: 't1',
        subject: 'u1',
        sessionKey: session,
      }),
      policy: overridePolicy,
      existingValues: new Set<string>(),
      placeholderCounters: new Map<string, number>(),
      assignedByNormKey: new Map<string, string>(),
    };
  }

  it('身份证仿真重算 GB 11643 校验位；默认保留性别、不保留省份和出生年（SD-Q4）', () => {
    const id = '11010119900307123' + computeCnIdCheckChar('11010119900307123'); // 17位=3 奇数（男）
    const sur = generateReplacement(
      { type: 'cn_id_card', label: '居民身份证', original: id, action: 'surrogate' },
      makeCtx('thread-id-1'),
    );

    expect(sur).not.toBe(id);
    expect(sur).toHaveLength(18);
    expect(isValidCnIdCard(sur)).toBe(true);
    // 性别奇偶保留
    expect((sur.charCodeAt(16) - 48) % 2).toBe(1);

    // 显式开启省份与出生年保留时，两者都被保留
    const keepPolicy = {
      ...policy,
      types: {
        ...policy.types,
        cn_id_card: {
          action: 'surrogate' as const,
          keep: ['gender' as const, 'province' as const, 'birthYear' as const],
        },
      },
    };
    const surKeep = generateReplacement(
      { type: 'cn_id_card', label: '居民身份证', original: id, action: 'surrogate' },
      makeCtx('thread-id-1', keepPolicy),
    );
    expect(isValidCnIdCard(surKeep)).toBe(true);
    expect(surKeep.slice(0, 2)).toBe('11');
    expect(surKeep.slice(6, 10)).toBe('1990');
    expect((surKeep.charCodeAt(16) - 48) % 2).toBe(1);
  });

  it('银行卡仿真通过 Luhn 校验、保留 BIN 与分隔符风格', () => {
    const cardRaw = '622202123456789' + computeLuhnCheckDigit('622202123456789');
    const cardSpaced = `${cardRaw.slice(0, 4)} ${cardRaw.slice(4, 8)} ${cardRaw.slice(8, 12)} ${cardRaw.slice(12)}`;
    const sur = generateReplacement(
      { type: 'bank_card', label: '银行卡号', original: cardSpaced, action: 'surrogate' },
      makeCtx(),
    );

    expect(sur).not.toBe(cardSpaced);
    expect(sur.split(' ').map((g) => g.length)).toEqual([4, 4, 4, 4]);
    const digits = sur.replace(/ /g, '');
    expect(digits.slice(0, 6)).toBe('622202');
    expect(isValidLuhn(digits)).toBe(true);
  });

  it('统一社会信用代码仿真通过 GB 32100 校验', () => {
    const uscc = '91110108MA01C2345' + computeUsccCheckChar('91110108MA01C2345')!;
    const sur = generateReplacement(
      { type: 'cn_uscc', label: '统一社会信用代码', original: uscc, action: 'surrogate' },
      makeCtx(),
    );
    expect(sur).not.toBe(uscc);
    expect(sur.slice(0, 2)).toBe('91');
    expect(isValidCnUscc(sur)).toBe(true);
  });

  it('手机号保留运营商号段与分隔符，公共邮箱保留域名、企业邮箱替换域名', () => {
    const surMob = generateReplacement(
      { type: 'cn_mobile', label: '手机号', original: '138-1234-5678', action: 'surrogate' },
      makeCtx(),
    );
    expect(surMob).toMatch(/^138-\d{4}-\d{4}$/);
    expect(surMob).not.toBe('138-1234-5678');

    const surPubEmail = generateReplacement(
      { type: 'email', label: '电子邮箱', original: 'alice@qq.com', action: 'surrogate' },
      makeCtx(),
    );
    expect(surPubEmail.endsWith('@qq.com')).toBe(true);
    expect(surPubEmail).not.toBe('alice@qq.com');

    const surCorpEmail = generateReplacement(
      { type: 'email', label: '电子邮箱', original: 'alice@secret-corp.cn', action: 'surrogate' },
      makeCtx(),
    );
    expect(surCorpEmail).not.toContain('secret-corp.cn');
    expect(surCorpEmail.endsWith('.example.com')).toBe(true);
  });

  it('同任务不同轮次确定性一致，不同任务互不相同', () => {
    const a1 = generateReplacement(
      { type: 'cn_mobile', label: '手机号', original: '13812345678', action: 'surrogate' },
      makeCtx('thread-A'),
    );
    const a2 = generateReplacement(
      { type: 'cn_mobile', label: '手机号', original: '13812345678', action: 'surrogate' },
      makeCtx('thread-A'),
    );
    const b1 = generateReplacement(
      { type: 'cn_mobile', label: '手机号', original: '13812345678', action: 'surrogate' },
      makeCtx('thread-B'),
    );
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
  });

  it('不可逆部分打码隐藏中间敏感位且保留凭据前缀与后四位', () => {
    expect(partialMask('cn_mobile', '13812345678')).toBe('138****5678');
    expect(partialMask('secret', 'sk-proj-abcdef1234567890wxyz')).toBe('sk-proj-****wxyz');
  });
});

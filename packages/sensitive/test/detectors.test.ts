import { describe, expect, it } from 'vitest';

import {
  compileRules,
  computeCnIdCheckChar,
  computeLuhnCheckDigit,
  computeUsccCheckChar,
  createDefaultSensitivePolicy,
  detectSensitive,
  isValidCnIdCard,
  isValidCnUscc,
  isValidLuhn,
  parseSensitivePolicyConfig,
  validateSafeRegexPattern,
} from '../src/index.js';

function makeValidId(first17: string): string {
  return first17 + computeCnIdCheckChar(first17);
}

function makeValidCard(prefix15: string): string {
  return prefix15 + computeLuhnCheckDigit(prefix15);
}

function makeValidUscc(first17: string): string {
  return first17 + computeUsccCheckChar(first17)!;
}

describe('内置检测器、校验位与降误报规则', () => {
  const enabledPolicy = {
    ...createDefaultSensitivePolicy(),
    enabled: true,
  };
  const compiled = compileRules(enabledPolicy);

  it('准确识别全部 10 类中国大陆/通用内置敏感信息，拒绝假校验位', () => {
    const validId = makeValidId('11010119900307123');
    const invalidId = '110101199003071230'; // 校验位错
    const validCard = makeValidCard('622202123456789');
    const invalidCard = '622202123456789' + ((Number(validCard.slice(-1)) + 1) % 10);
    const validUscc = makeValidUscc('91110108MA01C2345');

    expect(isValidCnIdCard(validId)).toBe(true);
    expect(isValidCnIdCard(invalidId)).toBe(false);
    expect(isValidLuhn(validCard)).toBe(true);
    expect(isValidLuhn(invalidCard)).toBe(false);
    expect(isValidCnUscc(validUscc)).toBe(true);

    const text = [
      `手机 13812345678 和 139-1234-5678`,
      `固话 010-82345678`,
      `身份证 ${validId}（无效 ${invalidId}）`,
      `银行卡 ${validCard}（无效 ${invalidCard}）`,
      `邮箱 zhangsan@corp.cn`,
      `信用代码 ${validUscc}`,
      `护照号 E12345678`,
      `车牌 京A88888`,
      `服务器 192.168.10.24 版本 v1.2.3.4`,
      `密钥 sk-proj-abcdef1234567890ABCDEF1234`,
    ].join('\n');

    const hits = detectSensitive(text, compiled);
    const byType = (t: string) => hits.filter((h) => h.type === t).map((h) => h.original);

    expect(byType('cn_mobile')).toEqual(['13812345678', '139-1234-5678']);
    expect(byType('cn_landline')).toEqual(['010-82345678']);
    expect(byType('cn_id_card')).toEqual([validId]);
    expect(byType('bank_card')).toEqual([validCard]);
    expect(byType('email')).toEqual(['zhangsan@corp.cn']);
    expect(byType('cn_uscc')).toEqual([validUscc]);
    expect(byType('passport')).toEqual(['E12345678']);
    expect(byType('cn_plate')).toEqual(['京A88888']);
    expect(byType('ip_address')).toEqual(['192.168.10.24']);
    expect(byType('secret')).toEqual(['sk-proj-abcdef1234567890ABCDEF1234']);
  });

  it('无上下文词的护照号不会误报，金额与日期不在检测范围内（SD-Q5）', () => {
    const hits = detectSensitive('订单号 E12345678，金额 ￥128,500.00，日期 2026-12-05', compiled);
    expect(hits).toEqual([]);
  });

  it('例外名单（含格式化变体）不会触发命中', () => {
    const policy = {
      ...enabledPolicy,
      allow: ['13812345678', 'support@company.cn'],
    };
    const hits = detectSensitive(
      '联系 138-1234-5678 或 support@company.cn，另有 13911112222',
      compileRules(policy),
    );
    expect(hits.map((h) => h.original)).toEqual(['13911112222']);
  });

  it('自定义词典优先级高于内置规则，且支持大小写不敏感', () => {
    const policy = {
      ...enabledPolicy,
      custom: [
        {
          id: 'vip',
          label: '重点客户',
          kind: 'dictionary' as const,
          action: 'placeholder' as const,
          terms: ['星辰科技', 'ProjectX'],
          aliases: { 星辰科技: '远航科技' },
          caseInsensitive: true,
        },
        {
          id: 'contract',
          label: '合同编号',
          kind: 'regex' as const,
          action: 'surrogate' as const,
          pattern: 'HT-\\d{4}-\\d{6}',
        },
      ],
    };
    const hits = detectSensitive('星辰科技与 projectx 签署 HT-2026-001234', compileRules(policy));
    expect(hits.map((h) => ({ type: h.type, orig: h.original, cat: h.category }))).toEqual([
      { type: 'custom:vip', orig: '星辰科技', cat: 'custom_dict' },
      { type: 'custom:vip', orig: 'projectx', cat: 'custom_dict' },
      { type: 'custom:contract', orig: 'HT-2026-001234', cat: 'custom_regex' },
    ]);
  });

  it('安全正则白名单拒绝灾难性回溯、反向引用与环视（26 §9.3）', () => {
    expect(validateSafeRegexPattern('HT-\\d{4}-\\d{6}').ok).toBe(true);
    expect(validateSafeRegexPattern('(a+)+$').ok).toBe(false);
    expect(validateSafeRegexPattern('([a-z]+)*').ok).toBe(false);
    expect(validateSafeRegexPattern('(a|aa)+').ok).toBe(false);
    expect(validateSafeRegexPattern('(\\d+)\\1').ok).toBe(false);
    expect(validateSafeRegexPattern('(?=abc)\\d+').ok).toBe(false);
    expect(validateSafeRegexPattern('a{100}').ok).toBe(false);
    expect(validateSafeRegexPattern('a'.repeat(257)).ok).toBe(false);

    expect(() =>
      parseSensitivePolicyConfig({
        enabled: true,
        custom: [
          {
            id: 'bad',
            label: '恶意正则',
            kind: 'regex',
            action: 'surrogate',
            pattern: '(a+)+',
          },
        ],
      }),
    ).toThrow();
  });
});

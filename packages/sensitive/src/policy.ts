/**
 * 策略默认模板、严格解析、自定义正则安全白名单与非内容汇总头编解码（26 §9）。
 */

import {
  BUILTIN_TYPE_IDS,
  SensitivePolicyValidationError,
  type BuiltinRuleConfig,
  type BuiltinTypeId,
  type CustomRule,
  type KeepAttribute,
  type SensitiveAction,
  type SensitiveExecutionMode,
  type SensitiveFailMode,
  type SensitiveHitSummary,
  type SensitivePolicyConfig,
} from './types.js';

export const MAX_CUSTOM_REGEX_RULES = 50;
export const MAX_CUSTOM_REGEX_LENGTH = 256;
export const MAX_CUSTOM_DICT_TERMS = 5_000;
export const MAX_ALLOWLIST_ITEMS = 500;
export const SENSITIVE_SUMMARY_HEADER = 'x-evowork-sensitive-summary';

const VALID_ACTIONS = new Set<SensitiveAction>([
  'surrogate',
  'placeholder',
  'mask',
  'block',
  'log',
]);

const VALID_KEEP_ATTRS: Readonly<Record<BuiltinTypeId, readonly KeepAttribute[]>> = {
  cn_mobile: ['carrier'],
  cn_landline: ['areaCode'],
  cn_id_card: ['province', 'birthYear', 'gender'],
  bank_card: ['bin'],
  email: ['publicDomain'],
  cn_uscc: ['authority'],
  passport: [],
  cn_plate: ['province'],
  ip_address: [],
  secret: [],
};

export interface BuiltinTypeMeta {
  readonly id: BuiltinTypeId;
  readonly label: string;
  readonly example: string;
  readonly defaultAction: SensitiveAction;
  readonly defaultKeep: readonly KeepAttribute[];
  readonly availableKeep: readonly { readonly id: KeepAttribute; readonly label: string }[];
}

export const BUILTIN_TYPE_META: readonly BuiltinTypeMeta[] = [
  {
    id: 'cn_mobile',
    label: '手机号（中国大陆）',
    example: '13812345678',
    defaultAction: 'surrogate',
    defaultKeep: ['carrier'],
    availableKeep: [{ id: 'carrier', label: '号段（运营商）' }],
  },
  {
    id: 'cn_landline',
    label: '固定电话',
    example: '010-82345678',
    defaultAction: 'surrogate',
    defaultKeep: ['areaCode'],
    availableKeep: [{ id: 'areaCode', label: '区号' }],
  },
  {
    id: 'cn_id_card',
    label: '居民身份证',
    example: '11010119900307123X',
    defaultAction: 'surrogate',
    defaultKeep: ['gender'],
    availableKeep: [
      { id: 'gender', label: '性别' },
      { id: 'province', label: '省份' },
      { id: 'birthYear', label: '出生年' },
    ],
  },
  {
    id: 'bank_card',
    label: '银行卡号',
    example: '6222021234567890123',
    defaultAction: 'surrogate',
    defaultKeep: ['bin'],
    availableKeep: [{ id: 'bin', label: '发卡行（BIN）' }],
  },
  {
    id: 'email',
    label: '电子邮箱',
    example: 'zhangsan@corp.cn',
    defaultAction: 'surrogate',
    defaultKeep: ['publicDomain'],
    availableKeep: [{ id: 'publicDomain', label: '公共邮箱域名' }],
  },
  {
    id: 'cn_uscc',
    label: '统一社会信用代码',
    example: '91110108MA01C2345X',
    defaultAction: 'surrogate',
    defaultKeep: ['authority'],
    availableKeep: [{ id: 'authority', label: '登记管理部门' }],
  },
  {
    id: 'passport',
    label: '护照 / 港澳台通行证',
    example: '护照 E12345678',
    defaultAction: 'surrogate',
    defaultKeep: [],
    availableKeep: [],
  },
  {
    id: 'cn_plate',
    label: '车牌号',
    example: '京A12345',
    defaultAction: 'surrogate',
    defaultKeep: ['province'],
    availableKeep: [{ id: 'province', label: '省份简称' }],
  },
  {
    id: 'ip_address',
    label: 'IP 地址',
    example: '192.168.10.24',
    defaultAction: 'log',
    defaultKeep: [],
    availableKeep: [],
  },
  {
    id: 'secret',
    label: '凭据 / 密钥',
    example: 'sk-proj-xxxxxxxx...',
    defaultAction: 'block',
    defaultKeep: [],
    availableKeep: [],
  },
];

export const BUILTIN_LABEL_MAP: Readonly<Record<BuiltinTypeId, string>> = Object.fromEntries(
  BUILTIN_TYPE_META.map((m) => [m.id, m.label]),
) as Readonly<Record<BuiltinTypeId, string>>;

/** 默认策略（SD-Q3/Q4/Q5/Q7/Q12 已确认的出厂默认值，默认关闭）。 */
export function createDefaultSensitivePolicy(): SensitivePolicyConfig {
  const types: Partial<Record<BuiltinTypeId, BuiltinRuleConfig>> = {};
  for (const meta of BUILTIN_TYPE_META) {
    types[meta.id] = {
      action: meta.defaultAction,
      keep: [...meta.defaultKeep],
    };
  }
  return {
    version: 0,
    enabled: false,
    executionMode: 'cloud',
    failMode: 'closed',
    blockImages: false,
    types,
    custom: [],
    allow: [],
  };
}

/**
 * 自定义正则安全白名单校验（26 §9.3）：
 *   - 长度 ≤ 256
 *   - 禁止反向引用（`\1`..`\9`、`\k<...>`）
 *   - 禁止环视（`(?=`, `(?!`, `(?<=`, `(?<!`）
 *   - 禁止嵌套量词（`(a+)+`、`(\d*){2,}`、`([a-z]+)*`、含重复分支的重复组 `(a|aa)+` 等灾难性回溯）
 *   - 禁止过大显式重复次数（> 64）
 */
export function validateSafeRegexPattern(
  pattern: string,
): { ok: true } | { ok: false; reason: string } {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    return { ok: false, reason: '正则表达式不能为空' };
  }
  if (pattern.length > MAX_CUSTOM_REGEX_LENGTH) {
    return { ok: false, reason: `正则表达式长度不能超过 ${MAX_CUSTOM_REGEX_LENGTH} 字符` };
  }

  // 1. 语法编译检查
  try {
    new RegExp(pattern, 'g');
  } catch {
    return { ok: false, reason: '正则表达式语法不合法' };
  }

  // 2. 结构扫描：字符类外检查环视、反向引用、量词嵌套与过大重复
  let inCharClass = false;
  let escaped = false;
  interface GroupFrame {
    hasQuantifier: boolean;
    hasAlternation: boolean;
    startIdx: number;
  }
  const stack: GroupFrame[] = [];

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (escaped) {
      if (!inCharClass) {
        if (ch >= '1' && ch <= '9') {
          return { ok: false, reason: '不允许使用反向引用（\\1–\\9）' };
        }
        if (ch === 'k' && pattern[i + 1] === '<') {
          return { ok: false, reason: '不允许使用命名反向引用（\\k<...>）' };
        }
      }
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '(') {
      if (pattern[i + 1] === '?') {
        const next2 = pattern[i + 2];
        const next3 = pattern[i + 3];
        if (next2 === '=' || next2 === '!' || (next2 === '<' && (next3 === '=' || next3 === '!'))) {
          return { ok: false, reason: '不允许使用环视断言（(?= / (?! / (?<= / (?<!）' };
        }
      }
      stack.push({ hasQuantifier: false, hasAlternation: false, startIdx: i });
      continue;
    }
    if (ch === '|') {
      const top = stack[stack.length - 1];
      if (top) top.hasAlternation = true;
      continue;
    }
    if (ch === ')') {
      const frame = stack.pop();
      if (!frame) continue;
      const quant = readQuantifier(pattern, i + 1);
      if (quant) {
        if (quant.max > 64) {
          return { ok: false, reason: '量词重复次数上限不能超过 64' };
        }
        if (frame.hasQuantifier) {
          return { ok: false, reason: '不允许嵌套量词（如 (a+)+），存在回溯卡死风险' };
        }
        if (frame.hasAlternation && quant.unboundedOrMulti) {
          return {
            ok: false,
            reason: '不允许对含分支的分组施加重复量词（如 (a|b)+），存在回溯风险',
          };
        }
        // 外层组也标记为包含量词
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
        i = quant.endIdx;
      } else if (frame.hasQuantifier) {
        const parent = stack[stack.length - 1];
        if (parent) parent.hasQuantifier = true;
      }
      continue;
    }

    // 普通原子后的量词
    if (ch === '*' || ch === '+' || ch === '?' || ch === '{') {
      const quant = readQuantifier(pattern, i);
      if (quant) {
        if (quant.max > 64) {
          return { ok: false, reason: '量词重复次数上限不能超过 64' };
        }
        if (quant.unboundedOrMulti) {
          const top = stack[stack.length - 1];
          if (top) top.hasQuantifier = true;
        }
        // 检查紧邻的连续量词（排除惰性 `?`）
        const after = pattern[quant.endIdx + 1];
        if (after === '*' || after === '+' || after === '{') {
          return { ok: false, reason: '不允许连续叠加量词' };
        }
        i = quant.endIdx;
      }
    }
  }

  return { ok: true };
}

function readQuantifier(
  pattern: string,
  idx: number,
): { endIdx: number; max: number; unboundedOrMulti: boolean } | undefined {
  const ch = pattern[idx];
  if (ch === '*' || ch === '+') {
    const lazy = pattern[idx + 1] === '?' ? 1 : 0;
    return { endIdx: idx + lazy, max: 64, unboundedOrMulti: true };
  }
  if (ch === '?') {
    const lazy = pattern[idx + 1] === '?' ? 1 : 0;
    return { endIdx: idx + lazy, max: 1, unboundedOrMulti: false };
  }
  if (ch === '{') {
    const match = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(idx));
    if (!match) return undefined;
    const min = Number(match[1]);
    const hasComma = match[0].includes(',');
    const maxStr = match[2];
    const max = !hasComma ? min : maxStr === '' ? 64 : Number(maxStr);
    const endRaw = idx + match[0].length - 1;
    const lazy = pattern[endRaw + 1] === '?' ? 1 : 0;
    return {
      endIdx: endRaw + lazy,
      max: Math.max(min, max),
      unboundedOrMulti: hasComma ? maxStr === '' || max > 1 : min > 1,
    };
  }
  return undefined;
}

/** 严格解析并校验策略配置；形状错误时抛 `SensitivePolicyValidationError`。 */
export function parseSensitivePolicyConfig(input: unknown): SensitivePolicyConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new SensitivePolicyValidationError('policy', '策略配置必须是对象');
  }
  const rec = input as Record<string, unknown>;
  const version =
    typeof rec.version === 'number' && Number.isInteger(rec.version) && rec.version >= 0
      ? rec.version
      : 0;
  if (typeof rec.enabled !== 'boolean') {
    throw new SensitivePolicyValidationError('enabled', 'enabled 必须是布尔值');
  }
  const executionMode: SensitiveExecutionMode =
    rec.executionMode === undefined
      ? 'cloud'
      : rec.executionMode === 'cloud' || rec.executionMode === 'local'
        ? rec.executionMode
        : (() => {
            throw new SensitivePolicyValidationError('executionMode', 'executionMode 非法');
          })();
  const failMode: SensitiveFailMode =
    rec.failMode === undefined
      ? 'closed'
      : rec.failMode === 'closed' || rec.failMode === 'open'
        ? rec.failMode
        : (() => {
            throw new SensitivePolicyValidationError('failMode', 'failMode 必须是 closed 或 open');
          })();
  const blockImages = rec.blockImages === undefined ? false : rec.blockImages;
  if (typeof blockImages !== 'boolean') {
    throw new SensitivePolicyValidationError('blockImages', 'blockImages 必须是布尔值');
  }

  // 解析内置类型配置
  const defaults = createDefaultSensitivePolicy();
  const types: Partial<Record<BuiltinTypeId, BuiltinRuleConfig>> = { ...defaults.types };
  if (rec.types !== undefined) {
    if (!rec.types || typeof rec.types !== 'object' || Array.isArray(rec.types)) {
      throw new SensitivePolicyValidationError('types', 'types 必须是对象');
    }
    for (const [key, val] of Object.entries(rec.types as Record<string, unknown>)) {
      if (!(BUILTIN_TYPE_IDS as readonly string[]).includes(key)) {
        throw new SensitivePolicyValidationError(`types.${key}`, `未知内置类型：${key}`);
      }
      const typeId = key as BuiltinTypeId;
      if (!val || typeof val !== 'object' || Array.isArray(val)) {
        throw new SensitivePolicyValidationError(`types.${key}`, '规则配置必须是对象');
      }
      const ruleRec = val as Record<string, unknown>;
      if (
        typeof ruleRec.action !== 'string' ||
        !VALID_ACTIONS.has(ruleRec.action as SensitiveAction)
      ) {
        throw new SensitivePolicyValidationError(`types.${key}.action`, '不支持的处理动作');
      }
      let keep: KeepAttribute[] | undefined;
      if (ruleRec.keep !== undefined) {
        if (!Array.isArray(ruleRec.keep)) {
          throw new SensitivePolicyValidationError(`types.${key}.keep`, 'keep 必须是数组');
        }
        const allowedKeep = VALID_KEEP_ATTRS[typeId];
        keep = [];
        for (const attr of ruleRec.keep) {
          if (typeof attr !== 'string' || !(allowedKeep as readonly string[]).includes(attr)) {
            throw new SensitivePolicyValidationError(
              `types.${key}.keep`,
              `类型 ${typeId} 不支持保留属性：${String(attr)}`,
            );
          }
          keep.push(attr as KeepAttribute);
        }
      }
      types[typeId] = {
        action: ruleRec.action as SensitiveAction,
        ...(keep !== undefined ? { keep } : {}),
      };
    }
  }

  // 解析自定义规则
  const custom: CustomRule[] = [];
  if (rec.custom !== undefined) {
    if (!Array.isArray(rec.custom)) {
      throw new SensitivePolicyValidationError('custom', 'custom 必须是数组');
    }
    const seenIds = new Set<string>();
    let totalRegex = 0;
    let totalTerms = 0;

    for (let idx = 0; idx < rec.custom.length; idx += 1) {
      const rawRule = rec.custom[idx];
      if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) {
        throw new SensitivePolicyValidationError(`custom[${idx}]`, '自定义规则必须是对象');
      }
      const r = rawRule as Record<string, unknown>;
      const id = typeof r.id === 'string' ? r.id.trim() : '';
      if (!id || !/^[A-Za-z0-9_.-]{1,64}$/.test(id)) {
        throw new SensitivePolicyValidationError(`custom[${idx}].id`, '规则 id 格式不合法');
      }
      if (seenIds.has(id)) {
        throw new SensitivePolicyValidationError(`custom[${idx}].id`, `重复的规则 id：${id}`);
      }
      seenIds.add(id);

      const label = typeof r.label === 'string' ? r.label.trim() : '';
      if (!label || label.length > 64) {
        throw new SensitivePolicyValidationError(
          `custom[${idx}].label`,
          '规则名称长度需为 1–64 字符',
        );
      }
      if (typeof r.action !== 'string' || !VALID_ACTIONS.has(r.action as SensitiveAction)) {
        throw new SensitivePolicyValidationError(`custom[${idx}].action`, '不支持的处理动作');
      }
      const action = r.action as SensitiveAction;

      if (r.kind === 'dictionary') {
        if (!Array.isArray(r.terms)) {
          throw new SensitivePolicyValidationError(`custom[${idx}].terms`, '词条列表必须是数组');
        }
        const terms: string[] = [];
        for (const t of r.terms) {
          if (typeof t !== 'string') {
            throw new SensitivePolicyValidationError(`custom[${idx}].terms`, '词条必须是字符串');
          }
          const trimmed = t.trim();
          if (trimmed.length === 0) continue;
          if (trimmed.length > 128) {
            throw new SensitivePolicyValidationError(
              `custom[${idx}].terms`,
              '单个词条长度不能超过 128 字符',
            );
          }
          terms.push(trimmed);
        }
        totalTerms += terms.length;
        if (totalTerms > MAX_CUSTOM_DICT_TERMS) {
          throw new SensitivePolicyValidationError(
            `custom[${idx}].terms`,
            `词典总词条数不能超过 ${MAX_CUSTOM_DICT_TERMS}`,
          );
        }

        let aliases: Record<string, string> | undefined;
        if (r.aliases !== undefined) {
          if (!r.aliases || typeof r.aliases !== 'object' || Array.isArray(r.aliases)) {
            throw new SensitivePolicyValidationError(
              `custom[${idx}].aliases`,
              'aliases 必须是对象',
            );
          }
          aliases = {};
          for (const [k, v] of Object.entries(r.aliases as Record<string, unknown>)) {
            if (typeof v !== 'string' || v.trim().length === 0 || v.length > 128) {
              throw new SensitivePolicyValidationError(
                `custom[${idx}].aliases`,
                '别名需为 1–128 字符',
              );
            }
            aliases[k.trim()] = v.trim();
          }
        }
        const caseInsensitive =
          r.caseInsensitive === undefined
            ? false
            : typeof r.caseInsensitive === 'boolean'
              ? r.caseInsensitive
              : (() => {
                  throw new SensitivePolicyValidationError(
                    `custom[${idx}].caseInsensitive`,
                    'caseInsensitive 必须是布尔值',
                  );
                })();
        custom.push({
          id,
          label,
          kind: 'dictionary',
          action,
          terms,
          ...(aliases !== undefined ? { aliases } : {}),
          caseInsensitive,
        });
      } else if (r.kind === 'regex') {
        totalRegex += 1;
        if (totalRegex > MAX_CUSTOM_REGEX_RULES) {
          throw new SensitivePolicyValidationError(
            `custom[${idx}]`,
            `自定义正则不能超过 ${MAX_CUSTOM_REGEX_RULES} 条`,
          );
        }
        const pattern = typeof r.pattern === 'string' ? r.pattern : '';
        const checked = validateSafeRegexPattern(pattern);
        if (!checked.ok) {
          throw new SensitivePolicyValidationError(`custom[${idx}].pattern`, checked.reason);
        }
        custom.push({ id, label, kind: 'regex', action, pattern });
      } else {
        throw new SensitivePolicyValidationError(
          `custom[${idx}].kind`,
          'kind 必须是 dictionary 或 regex',
        );
      }
    }
  }

  // 解析例外名单
  const allow: string[] = [];
  if (rec.allow !== undefined) {
    if (!Array.isArray(rec.allow)) {
      throw new SensitivePolicyValidationError('allow', 'allow 必须是数组');
    }
    for (const item of rec.allow) {
      if (typeof item !== 'string') {
        throw new SensitivePolicyValidationError('allow', '例外项必须是字符串');
      }
      const trimmed = item.trim();
      if (trimmed.length === 0) continue;
      if (trimmed.length > 128) {
        throw new SensitivePolicyValidationError('allow', '单条例外项长度不能超过 128 字符');
      }
      allow.push(trimmed);
    }
    if (allow.length > MAX_ALLOWLIST_ITEMS) {
      throw new SensitivePolicyValidationError(
        'allow',
        `例外名单不能超过 ${MAX_ALLOWLIST_ITEMS} 条`,
      );
    }
  }

  return {
    version,
    enabled: rec.enabled,
    executionMode,
    failMode,
    blockImages,
    types,
    custom,
    allow,
  };
}

const SAFE_TOKEN_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * 编码非内容响应头 `x-evowork-sensitive-summary`（SD-Q11=A）。
 * 严禁包含任何原值或仿真值，只包含类型 token 和整数计数。
 * 示例：`v1;surrogate=cn_mobile:2,cn_id_card:1;downgraded=secret:1`
 */
export function encodeSensitiveSummaryHeader(summary: SensitiveHitSummary): string | undefined {
  const parts: string[] = ['v1'];
  const appendSection = (name: string, counts: Readonly<Record<string, number>> | undefined) => {
    if (!counts) return;
    const entries = Object.entries(counts)
      .filter(([k, v]) => SAFE_TOKEN_RE.test(k) && Number.isInteger(v) && v > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    if (entries.length === 0) return;
    parts.push(`${name}=${entries.map(([k, v]) => `${k}:${v}`).join(',')}`);
  };
  appendSection('surrogate', summary.surrogate);
  appendSection('downgraded', summary.downgraded);
  appendSection('masked', summary.masked);
  appendSection('logged', summary.logged);
  return parts.length > 1 ? parts.join(';') : undefined;
}

export function parseSensitiveSummaryHeader(
  header: string | undefined,
): SensitiveHitSummary | undefined {
  if (!header || typeof header !== 'string') return undefined;
  const trimmed = header.trim();
  if (!trimmed.startsWith('v1;')) return undefined;
  const surrogate: Record<string, number> = {};
  const downgraded: Record<string, number> = {};
  const masked: Record<string, number> = {};
  const logged: Record<string, number> = {};
  const buckets: Record<string, Record<string, number>> = {
    surrogate,
    downgraded,
    masked,
    logged,
  };
  let totalProtected = 0;

  for (const part of trimmed.split(';').slice(1)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const section = part.slice(0, eq);
    const target = buckets[section];
    if (!target) continue;
    for (const pair of part.slice(eq + 1).split(',')) {
      const colon = pair.lastIndexOf(':');
      if (colon <= 0) continue;
      const key = pair.slice(0, colon);
      const val = Number(pair.slice(colon + 1));
      if (!SAFE_TOKEN_RE.test(key) || !Number.isInteger(val) || val <= 0) continue;
      target[key] = val;
      if (section !== 'logged') totalProtected += val;
    }
  }

  const anyCount = totalProtected > 0 || Object.keys(logged).length > 0;
  if (!anyCount) return undefined;
  return { surrogate, downgraded, masked, logged, totalProtected };
}

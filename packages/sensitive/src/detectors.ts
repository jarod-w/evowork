/**
 * 敏感信息检测器（26 §5）：
 *   - 10 类中国大陆/通用内置检测器（校验位优先 + 上下文词降误报）
 *   - 自定义词典（Aho-Corasick）
 *   - 自定义正则（带安全超时预算）
 *   - 例外名单与重叠裁决（自定义词典 > 有校验位内置 > 上下文/正则内置 > 自定义正则；同级取更长者）
 */

import { AhoCorasick } from './aho-corasick.js';
import { BUILTIN_LABEL_MAP } from './policy.js';
import {
  SensitiveRegexTimeoutError,
  type BuiltinTypeId,
  type CustomDictRule,
  type CustomRegexRule,
  type Detection,
  type SensitivePolicyConfig,
} from './types.js';

// 中国大陆主流手机号前 3 位号段
export const VALID_CN_MOBILE_PREFIXES = new Set<string>([
  '130',
  '131',
  '132',
  '133',
  '134',
  '135',
  '136',
  '137',
  '138',
  '139',
  '145',
  '146',
  '147',
  '148',
  '149',
  '150',
  '151',
  '152',
  '153',
  '155',
  '156',
  '157',
  '158',
  '159',
  '162',
  '165',
  '166',
  '167',
  '170',
  '171',
  '172',
  '173',
  '174',
  '175',
  '176',
  '177',
  '178',
  '180',
  '181',
  '182',
  '183',
  '184',
  '185',
  '186',
  '187',
  '188',
  '189',
  '190',
  '191',
  '192',
  '193',
  '195',
  '196',
  '197',
  '198',
  '199',
]);

// GB/T 2260 合法省级前 2 位行政区划码
export const VALID_CN_PROVINCE_CODES = new Set<string>([
  '11',
  '12',
  '13',
  '14',
  '15',
  '21',
  '22',
  '23',
  '31',
  '32',
  '33',
  '34',
  '35',
  '36',
  '37',
  '41',
  '42',
  '43',
  '44',
  '45',
  '46',
  '50',
  '51',
  '52',
  '53',
  '54',
  '61',
  '62',
  '63',
  '64',
  '65',
  '71',
  '81',
  '82',
]);

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2] as const;
const ID_CHECK_CHARS = '10X98765432';

export function computeCnIdCheckChar(first17: string): string {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    sum += (first17.charCodeAt(i) - 48) * ID_WEIGHTS[i]!;
  }
  return ID_CHECK_CHARS[sum % 11]!;
}

export function isValidDateYmd(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2099 || month < 1 || month > 12 || day < 1) return false;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const maxDays = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day <= maxDays;
}

export function isValidCnIdCard(raw: string): boolean {
  const clean = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!/^\d{17}[\dX]$/.test(clean)) return false;
  if (!VALID_CN_PROVINCE_CODES.has(clean.slice(0, 2))) return false;
  const year = Number(clean.slice(6, 10));
  const month = Number(clean.slice(10, 12));
  const day = Number(clean.slice(12, 14));
  if (!isValidDateYmd(year, month, day)) return false;
  return computeCnIdCheckChar(clean.slice(0, 17)) === clean[17];
}

export function computeLuhnCheckDigit(prefixDigits: string): string {
  let sum = 0;
  let shouldDouble = true;
  for (let i = prefixDigits.length - 1; i >= 0; i -= 1) {
    let d = prefixDigits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return String((10 - (sum % 10)) % 10);
}

export function isValidLuhn(digits: string): boolean {
  if (digits.length < 13 || !/^\d+$/.test(digits)) return false;
  return computeLuhnCheckDigit(digits.slice(0, -1)) === digits[digits.length - 1];
}

export function isKnownBankBin(digits: string): boolean {
  if (digits.startsWith('62')) return true; // 银联
  if (digits.startsWith('4')) return true; // Visa
  const p2 = Number(digits.slice(0, 2));
  if (p2 >= 51 && p2 <= 55) return true; // Mastercard
  const p4 = Number(digits.slice(0, 4));
  if (p4 >= 2221 && p4 <= 2720) return true; // Mastercard 2-series
  if (p2 === 34 || p2 === 37) return true; // Amex
  if (p2 === 35) return true; // JCB
  if (digits.startsWith('6011') || digits.startsWith('65')) return true; // Discover
  return false;
}

const USCC_ALPHABET = '0123456789ABCDEFGHJKLMNPQRTUWXY';
const USCC_WEIGHTS = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28] as const;

export function computeUsccCheckChar(first17: string): string | undefined {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) {
    const idx = USCC_ALPHABET.indexOf(first17[i]!);
    if (idx < 0) return undefined;
    sum += idx * USCC_WEIGHTS[i]!;
  }
  const mod = 31 - (sum % 31);
  return USCC_ALPHABET[mod === 31 ? 0 : mod];
}

export function isValidCnUscc(raw: string): boolean {
  const clean = raw.toUpperCase();
  if (!/^[159Y][1239][0-9]{6}[0-9A-HJ-NPQRTUWXY]{10}$/.test(clean)) return false;
  if (!VALID_CN_PROVINCE_CODES.has(clean.slice(2, 4))) return false;
  return computeUsccCheckChar(clean.slice(0, 17)) === clean[17];
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= '0' && ch <= '9';
}

function isWordAscii(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

const PASSPORT_CONTEXT_RE = /护照|passport|通行证|回乡证|台胞证|证件号|出入境|travel\s*doc/i;

export interface CompiledRules {
  readonly policy: SensitivePolicyConfig;
  readonly allowSet: ReadonlySet<string>;
  readonly allowNormalizedSet: ReadonlySet<string>;
  readonly dictSensitiveAc: AhoCorasick<CustomDictRule> | undefined;
  readonly dictInsensitiveAc: AhoCorasick<CustomDictRule> | undefined;
  readonly customRegexes: readonly { readonly rule: CustomRegexRule; readonly regex: RegExp }[];
}

export function compileRules(policy: SensitivePolicyConfig): CompiledRules {
  const allowSet = new Set<string>();
  const allowNormalizedSet = new Set<string>();
  for (const item of policy.allow) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    allowSet.add(trimmed);
    allowNormalizedSet.add(trimmed.replace(/[\s.-]/g, '').toLowerCase());
  }

  const sensitivePatterns: { pattern: string; value: CustomDictRule }[] = [];
  const insensitivePatterns: { pattern: string; value: CustomDictRule }[] = [];
  const customRegexes: { rule: CustomRegexRule; regex: RegExp }[] = [];

  for (const rule of policy.custom) {
    if (rule.kind === 'dictionary') {
      for (const term of rule.terms) {
        if (!term) continue;
        if (rule.caseInsensitive) {
          insensitivePatterns.push({ pattern: term, value: rule });
        } else {
          sensitivePatterns.push({ pattern: term, value: rule });
        }
      }
    } else {
      customRegexes.push({ rule, regex: new RegExp(rule.pattern, 'g') });
    }
  }

  return {
    policy,
    allowSet,
    allowNormalizedSet,
    dictSensitiveAc: sensitivePatterns.length > 0 ? new AhoCorasick(sensitivePatterns) : undefined,
    dictInsensitiveAc:
      insensitivePatterns.length > 0
        ? new AhoCorasick(insensitivePatterns, { caseInsensitive: true })
        : undefined,
    customRegexes,
  };
}

function isAllowed(text: string, compiled: CompiledRules): boolean {
  if (compiled.allowSet.size === 0) return false;
  if (compiled.allowSet.has(text)) return true;
  return compiled.allowNormalizedSet.has(text.replace(/[\s.-]/g, '').toLowerCase());
}

/**
 * 扫描一段文本，返回无重叠、按起始位置升序的命中列表。
 */
export function detectSensitive(
  text: string,
  compiled: CompiledRules,
  options?: { readonly regexBudgetMs?: number | undefined },
): Detection[] {
  if (!text || !compiled.policy.enabled) return [];
  const candidates: Detection[] = [];
  const types = compiled.policy.types;

  const pushBuiltin = (
    typeId: BuiltinTypeId,
    start: number,
    end: number,
    priority: number,
  ): void => {
    const cfg = types[typeId];
    if (!cfg) return;
    const original = text.slice(start, end);
    if (isAllowed(original, compiled)) return;
    candidates.push({
      type: typeId,
      category: typeId,
      label: BUILTIN_LABEL_MAP[typeId],
      start,
      end,
      original,
      action: cfg.action,
      priority,
    });
  };

  // 1. 凭据 / 密钥（优先级 2，放在最前便于覆盖误匹配的内部数字）
  if (types.secret) {
    const secretPatterns = [
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{16,4096}?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,})\b/g,
      /\bAKIA[0-9A-Z]{16}\b/g,
      /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
      /\bLTAI[A-Za-z0-9]{16,}\b/g,
      /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    ];
    for (const re of secretPatterns) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        pushBuiltin('secret', m.index, m.index + m[0].length, 2);
      }
    }
  }

  // 2. 居民身份证（GB 11643 校验位 + 合法日期 + 省级码）
  if (types.cn_id_card) {
    const re = /\d{6}(?:[- ]?\d{8}[- ]?\d{3}[\dXx]|\d{11}[\dXx])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isDigit(text[start - 1]) || isWordAscii(text[end])) continue;
      if (isValidCnIdCard(m[0])) {
        pushBuiltin('cn_id_card', start, end, 2);
      }
    }
  }

  // 3. 统一社会信用代码（GB 32100 校验位）
  if (types.cn_uscc) {
    const re = /[159Y][1239][0-9]{6}[0-9A-HJ-NPQRTUWXY]{10}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isWordAscii(text[start - 1]) || isWordAscii(text[end])) continue;
      if (isValidCnUscc(m[0])) {
        pushBuiltin('cn_uscc', start, end, 2);
      }
    }
  }

  // 4. 银行卡号（16–19 位，Luhn + BIN）
  if (types.bank_card) {
    const re = /\d{4}(?:[ -]?\d{4}){3}(?:[ -]?\d{1,3})?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isDigit(text[start - 1]) || isDigit(text[end])) continue;
      const digits = m[0].replace(/[ -]/g, '');
      if (digits.length < 16 || digits.length > 19) continue;
      if (isKnownBankBin(digits) && isValidLuhn(digits)) {
        pushBuiltin('bank_card', start, end, 2);
      }
    }
  }

  // 5. 中国大陆手机号（号段校验）
  if (types.cn_mobile) {
    const re = /1[3-9]\d(?:[- .]?\d{4}[- .]?\d{4})/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isDigit(text[start - 1]) || isDigit(text[end])) continue;
      // 避免拆出 11 位中的混合分隔符（如 `138-1234 5678`）
      const raw = m[0];
      const digits = raw.replace(/[- .]/g, '');
      if (digits.length !== 11) continue;
      if (raw.length > 11) {
        const sep1 = raw[3];
        const sep2 = raw[8];
        if (sep1 !== sep2) continue;
      }
      if (VALID_CN_MOBILE_PREFIXES.has(digits.slice(0, 3))) {
        pushBuiltin('cn_mobile', start, end, 2);
      }
    }
  }

  // 6. 中国大陆固定电话
  if (types.cn_landline) {
    const re = /(?:010|02\d|0[3-9]\d{2})[- ]\d{7,8}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isDigit(text[start - 1]) || isDigit(text[end])) continue;
      pushBuiltin('cn_landline', start, end, 1);
    }
  }

  // 7. 电子邮箱
  if (types.email) {
    const re = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,16}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isWordAscii(text[start - 1]) || isWordAscii(text[end])) continue;
      pushBuiltin('email', start, end, 1);
    }
  }

  // 8. 护照 / 港澳台通行证（必须有上下文词）
  if (types.passport) {
    const re = /(?:E[A-Z]\d{7}|[EG]\d{8}|[HM]\d{8,10}|C\d{8})/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isWordAscii(text[start - 1]) || isWordAscii(text[end])) continue;
      const windowStart = Math.max(0, start - 32);
      const windowEnd = Math.min(text.length, end + 32);
      const context = text.slice(windowStart, windowEnd);
      if (PASSPORT_CONTEXT_RE.test(context)) {
        pushBuiltin('passport', start, end, 1);
      }
    }
  }

  // 9. 中国车牌号
  if (types.cn_plate) {
    const re =
      /[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼使领][A-Z][· ]?[A-HJ-NP-Z0-9]{5,6}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isWordAscii(text[end])) continue;
      const tail = m[0].slice(2).replace(/[· ]/g, '');
      const digitCount = (tail.match(/\d/g) ?? []).length;
      if (digitCount < 2) continue;
      pushBuiltin('cn_plate', start, end, 1);
    }
  }

  // 10. IP 地址（IPv4 与常见 IPv6）
  if (types.ip_address) {
    const ipv4Re =
      /(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}/g;
    let m: RegExpExecArray | null;
    while ((m = ipv4Re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const prev = text[start - 1];
      const next = text[end];
      if (isDigit(prev) || prev === '.' || prev === 'v' || prev === 'V') continue;
      if (isDigit(next) || next === '.') continue;
      pushBuiltin('ip_address', start, end, 1);
    }

    const ipv6Re = /(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}/g;
    while ((m = ipv6Re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isWordAscii(text[start - 1]) || isWordAscii(text[end])) continue;
      // 排除 HH:MM:SS 时间戳（仅 2 个冒号且全为 2 位数字）
      if (/^\d{1,2}:\d{2}:\d{2}$/.test(m[0])) continue;
      pushBuiltin('ip_address', start, end, 1);
    }
  }

  // 11. 自定义词典（优先级 3，最高）
  const pushDictMatches = (ac: AhoCorasick<CustomDictRule> | undefined): void => {
    if (!ac) return;
    for (const m of ac.search(text)) {
      const original = text.slice(m.start, m.end);
      if (isAllowed(original, compiled)) continue;
      candidates.push({
        type: `custom:${m.value.id}`,
        category: 'custom_dict',
        label: m.value.label,
        start: m.start,
        end: m.end,
        original,
        action: m.value.action,
        priority: 3,
        customRuleId: m.value.id,
      });
    }
  };
  pushDictMatches(compiled.dictSensitiveAc);
  pushDictMatches(compiled.dictInsensitiveAc);

  // 12. 自定义正则（优先级 0，带单条超时预算）
  const budgetMs = options?.regexBudgetMs ?? 25;
  for (const { rule, regex } of compiled.customRegexes) {
    regex.lastIndex = 0;
    const started = Date.now();
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const elapsed = Date.now() - started;
      if (budgetMs > 0 && elapsed > budgetMs) {
        throw new SensitiveRegexTimeoutError(rule.id, elapsed);
      }
      if (m[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      const original = m[0];
      if (!isAllowed(original, compiled)) {
        candidates.push({
          type: `custom:${rule.id}`,
          category: 'custom_regex',
          label: rule.label,
          start: m.index,
          end: m.index + original.length,
          original,
          action: rule.action,
          priority: 0,
          customRuleId: rule.id,
        });
      }
    }
    const totalElapsed = Date.now() - started;
    if (budgetMs > 0 && totalElapsed > budgetMs) {
      throw new SensitiveRegexTimeoutError(rule.id, totalElapsed);
    }
  }

  return resolveOverlaps(candidates);
}

/**
 * 重叠裁决（26 §5.2）：
 * 自定义词典 (3) > 有校验位内置 (2) > 上下文/正则内置 (1) > 自定义正则 (0)；
 * 同级取更长者，再同级取更早出现者。
 */
export function resolveOverlaps(candidates: readonly Detection[]): Detection[] {
  if (candidates.length <= 1) return [...candidates];

  const ranked = [...candidates].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const accepted: Detection[] = [];
  for (const cand of ranked) {
    const overlaps = accepted.some((acc) => cand.start < acc.end && acc.start < cand.end);
    if (!overlaps) accepted.push(cand);
  }
  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

/**
 * 确定性同格式仿真生成器、占位符与不可逆部分打码（26 §6）。
 *
 * 铁律：
 *   1. 同型、同形（保留长度与分隔符风格）、能通过同样的校验算法（GB 11643 / Luhn / GB 32100）；
 *   2. 同一会话内确定性派生（HMAC-SHA256(K_session, type || normalize(原值))），不落盘映射表；
 *   3. 不与本请求内任何原值或已分配仿真值撞车（撞车时 attempt + 1 重试）。
 */

import { hmacSha256, utf8Encode } from './crypto.js';
import {
  computeCnIdCheckChar,
  computeLuhnCheckDigit,
  computeUsccCheckChar,
  VALID_CN_MOBILE_PREFIXES,
} from './detectors.js';
import type {
  BuiltinTypeId,
  CustomDictRule,
  KeepAttribute,
  SensitivePolicyConfig,
} from './types.js';

const MOBILE_PREFIX_LIST = Array.from(VALID_CN_MOBILE_PREFIXES);

// 真实 6 位区划样本（每省一个代表代码，用于身份证仿真）
const PROVINCE_SAMPLE_REGIONS: Readonly<Record<string, readonly string[]>> = {
  '11': ['110101', '110105', '110108'],
  '12': ['120101', '120104'],
  '13': ['130102', '130202'],
  '14': ['140105', '140213'],
  '15': ['150102', '150203'],
  '21': ['210102', '210202'],
  '22': ['220102', '220202'],
  '23': ['230102', '230103'],
  '31': ['310101', '310104', '310115'],
  '32': ['320102', '320505'],
  '33': ['330102', '330106', '330203'],
  '34': ['340102', '340202'],
  '35': ['350102', '350203'],
  '36': ['360102', '360403'],
  '37': ['370102', '370202'],
  '41': ['410102', '410303'],
  '42': ['420102', '420111'],
  '43': ['430102', '430104'],
  '44': ['440103', '440106', '440304', '440305'],
  '45': ['450102', '450302'],
  '46': ['460105', '460202'],
  '50': ['500103', '500105'],
  '51': ['510104', '510107'],
  '52': ['520102', '520302'],
  '53': ['530102', '530103'],
  '54': ['540102'],
  '61': ['610102', '610113'],
  '62': ['620102'],
  '63': ['630102'],
  '64': ['640104'],
  '65': ['650102'],
};

const ALL_PROVINCE_KEYS = Object.keys(PROVINCE_SAMPLE_REGIONS);

const LANDLINE_AREA_CODES = ['010', '021', '020', '0755', '0571', '028', '025', '027', '029'];

const PUBLIC_EMAIL_DOMAINS = new Set<string>([
  'qq.com',
  '163.com',
  '126.com',
  'gmail.com',
  'outlook.com',
  'hotmail.com',
  'foxmail.com',
  'sina.com',
  'icloud.com',
  'aliyun.com',
  'yeah.net',
  '139.com',
]);

const SAMPLE_BANK_BINS = ['622202', '622848', '621700', '622588', '621483', '622609'];

const PLATE_PROVINCES = [
  '京',
  '津',
  '沪',
  '渝',
  '冀',
  '豫',
  '云',
  '辽',
  '黑',
  '湘',
  '皖',
  '鲁',
  '苏',
  '浙',
  '赣',
  '鄂',
  '桂',
  '甘',
  '晋',
  '蒙',
  '陕',
  '吉',
  '闽',
  '贵',
  '粤',
  '川',
  '青',
  '琼',
];

const PLATE_CHARS = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const USCC_ALPHABET = '0123456789ABCDEFGHJKLMNPQRTUWXY';
const LOWER_ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
const UPPER_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER_ALPHA = 'abcdefghijklmnopqrstuvwxyz';
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

class SeedStream {
  private counter = 0;
  private buf: Uint8Array = new Uint8Array(0);
  private offset = 0;

  constructor(
    private readonly baseKey: Uint8Array,
    private readonly label: Uint8Array,
  ) {}

  nextByte(): number {
    if (this.offset >= this.buf.length) {
      const msg = new Uint8Array(this.label.length + 4);
      msg.set(this.label, 0);
      const view = new DataView(msg.buffer);
      view.setUint32(this.label.length, this.counter, false);
      this.counter += 1;
      this.buf = hmacSha256(this.baseKey, msg);
      this.offset = 0;
    }
    const b = this.buf[this.offset]!;
    this.offset += 1;
    return b;
  }

  nextUint32(): number {
    return (
      ((this.nextByte() << 24) |
        (this.nextByte() << 16) |
        (this.nextByte() << 8) |
        this.nextByte()) >>>
      0
    );
  }

  pickInt(maxExclusive: number): number {
    return this.nextUint32() % maxExclusive;
  }

  pickChar(alphabet: string): string {
    return alphabet[this.pickInt(alphabet.length)]!;
  }

  digits(count: number): string {
    let out = '';
    for (let i = 0; i < count; i += 1) {
      out += String(this.pickInt(10));
    }
    return out;
  }
}

export function normalizeValue(type: string, original: string): string {
  switch (type) {
    case 'cn_mobile':
    case 'cn_landline':
    case 'bank_card':
      return original.replace(/[\s.-]/g, '');
    case 'cn_id_card':
    case 'cn_uscc':
    case 'passport':
      return original.replace(/[\s-]/g, '').toUpperCase();
    case 'email':
      return original.trim().toLowerCase();
    default:
      return original;
  }
}

function reapplySeparatorFormat(original: string, cleanReplacement: string): string {
  let idx = 0;
  let out = '';
  for (let i = 0; i < original.length; i += 1) {
    const ch = original[i]!;
    if (ch === '-' || ch === ' ' || ch === '.' || ch === '·') {
      out += ch;
    } else if (idx < cleanReplacement.length) {
      out += cleanReplacement[idx]!;
      idx += 1;
    }
  }
  if (idx < cleanReplacement.length) {
    out += cleanReplacement.slice(idx);
  }
  return out;
}

function generateMobile(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const digits = original.replace(/[- .]/g, '');
  const prefix = keep.has('carrier')
    ? digits.slice(0, 3)
    : MOBILE_PREFIX_LIST[rng.pickInt(MOBILE_PREFIX_LIST.length)]!;
  const clean = prefix + rng.digits(8);
  return reapplySeparatorFormat(original, clean);
}

function generateLandline(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const sepIdx = original.search(/[- ]/);
  const sep = sepIdx >= 0 ? original[sepIdx]! : '-';
  const origArea = sepIdx >= 0 ? original.slice(0, sepIdx) : '010';
  const origLocal = sepIdx >= 0 ? original.slice(sepIdx + 1) : original;
  const area = keep.has('areaCode')
    ? origArea
    : LANDLINE_AREA_CODES[rng.pickInt(LANDLINE_AREA_CODES.length)]!;
  const firstDigit = String(2 + rng.pickInt(8));
  const local = firstDigit + rng.digits(Math.max(1, origLocal.length - 1));
  return `${area}${sep}${local}`;
}

function generateCnIdCard(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const clean = original.replace(/[\s-]/g, '');
  const origProv = clean.slice(0, 2);
  const origYear = Number(clean.slice(6, 10));
  const origGenderParity = (clean.charCodeAt(16) - 48) % 2;
  const isLowerX = clean[17] === 'x';

  const prov =
    keep.has('province') && PROVINCE_SAMPLE_REGIONS[origProv]
      ? origProv
      : ALL_PROVINCE_KEYS[rng.pickInt(ALL_PROVINCE_KEYS.length)]!;
  const regions = PROVINCE_SAMPLE_REGIONS[prov] ?? ['110101'];
  const region = regions[rng.pickInt(regions.length)]!;

  const year = keep.has('birthYear') ? origYear : 1970 + rng.pickInt(33);
  const month = 1 + rng.pickInt(12);
  const maxDay = month === 2 ? 28 : [4, 6, 9, 11].includes(month) ? 30 : 31;
  const day = 1 + rng.pickInt(maxDay);
  const birth = `${String(year).padStart(4, '0')}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;

  const seq2 = rng.digits(2);
  let genderDigit = rng.pickInt(10);
  if (keep.has('gender') && genderDigit % 2 !== origGenderParity) {
    genderDigit = (genderDigit + 1) % 10;
  }
  const first17 = `${region}${birth}${seq2}${genderDigit}`;
  const check = computeCnIdCheckChar(first17);
  const finalCheck = check === 'X' && isLowerX ? 'x' : check;
  return reapplySeparatorFormat(original, first17 + finalCheck);
}

function generateBankCard(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const digits = original.replace(/[ -]/g, '');
  const bin = keep.has('bin')
    ? digits.slice(0, 6)
    : SAMPLE_BANK_BINS[rng.pickInt(SAMPLE_BANK_BINS.length)]!;
  const bodyLen = Math.max(1, digits.length - bin.length - 1);
  const prefix = bin + rng.digits(bodyLen);
  const check = computeLuhnCheckDigit(prefix);
  return reapplySeparatorFormat(original, prefix + check);
}

function generateEmail(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const at = original.indexOf('@');
  const local = at > 0 ? original.slice(0, at) : 'user';
  const domain = at > 0 ? original.slice(at + 1).toLowerCase() : 'example.com';
  const targetLen = Math.max(5, Math.min(12, local.length));
  let newLocal = rng.pickChar(LOWER_ALPHA);
  for (let i = 1; i < targetLen; i += 1) {
    newLocal += rng.pickChar(LOWER_ALNUM);
  }
  const newDomain =
    keep.has('publicDomain') && PUBLIC_EMAIL_DOMAINS.has(domain)
      ? domain
      : `corp-${rng.pickChar(LOWER_ALPHA)}${rng.pickChar(LOWER_ALNUM)}${rng.pickChar(LOWER_ALNUM)}${rng.pickChar(LOWER_ALNUM)}.example.com`;
  return `${newLocal}@${newDomain}`;
}

function generateCnUscc(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const upper = original.toUpperCase();
  const authority = keep.has('authority') ? upper.slice(0, 2) : '91';
  const prov = ALL_PROVINCE_KEYS[rng.pickInt(ALL_PROVINCE_KEYS.length)]!;
  const region = (PROVINCE_SAMPLE_REGIONS[prov] ?? ['110101'])[0]!;
  let orgCode = '';
  for (let i = 0; i < 9; i += 1) {
    orgCode += rng.pickChar(USCC_ALPHABET);
  }
  const first17 = `${authority}${region}${orgCode}`;
  const check = computeUsccCheckChar(first17) ?? '0';
  return first17 + check;
}

function generatePassport(rng: SeedStream, original: string): string {
  let out = '';
  for (let i = 0; i < original.length; i += 1) {
    const ch = original[i]!;
    if (i < 2 && /[A-Za-z]/.test(ch)) {
      out += ch;
    } else if (ch >= '0' && ch <= '9') {
      out += String(rng.pickInt(10));
    } else if (ch >= 'A' && ch <= 'Z') {
      out += rng.pickChar(UPPER_ALPHA);
    } else {
      out += ch;
    }
  }
  return out;
}

function generateCnPlate(
  rng: SeedStream,
  original: string,
  keep: ReadonlySet<KeepAttribute>,
): string {
  const prov = keep.has('province')
    ? original[0]!
    : PLATE_PROVINCES[rng.pickInt(PLATE_PROVINCES.length)]!;
  const cityLetter = rng.pickChar('ABCDEFGHJKLMNPQRSTUVWXYZ');
  const sep = original[2] === '·' || original[2] === ' ' ? original[2]! : '';
  const tailLen = original.length - 2 - sep.length;
  // 保证至少 2 位数字以通过车牌检测格式
  let tail = rng.digits(2);
  for (let i = 2; i < tailLen; i += 1) {
    tail += rng.pickChar(PLATE_CHARS);
  }
  return `${prov}${cityLetter}${sep}${tail}`;
}

function generateIpAddress(rng: SeedStream, original: string): string {
  if (original.includes(':')) {
    const groups = original.split(':');
    return groups
      .map((g) => {
        if (g === '') return '';
        let out = '';
        for (let i = 0; i < g.length; i += 1) {
          out += rng.pickChar('0123456789abcdef');
        }
        return out;
      })
      .join(':');
  }
  // 保留私网 / 公网类别（RFC1918 vs RFC5737 仿真段）
  const isPrivate =
    original.startsWith('10.') ||
    original.startsWith('192.168.') ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(original);
  if (isPrivate) {
    return `10.${1 + rng.pickInt(250)}.${1 + rng.pickInt(250)}.${1 + rng.pickInt(250)}`;
  }
  return `198.51.100.${1 + rng.pickInt(253)}`;
}

function generateSecretSurrogate(rng: SeedStream, original: string): string {
  const knownPrefix = /^(sk-proj-|sk-ant-|sk-|AKIA|github_pat_|gh[pousr]_|LTAI)/.exec(original);
  if (knownPrefix) {
    const prefix = knownPrefix[0];
    let rest = '';
    for (let i = prefix.length; i < original.length; i += 1) {
      rest += rng.pickChar(BASE62);
    }
    return prefix + rest;
  }
  return generateFormatPreserving(rng, original);
}

/** 通用保形字符类替换（用于自定义正则仿真）。 */
function generateFormatPreserving(rng: SeedStream, original: string): string {
  let out = '';
  for (let i = 0; i < original.length; i += 1) {
    const ch = original[i]!;
    if (ch >= '0' && ch <= '9') {
      out += String(rng.pickInt(10));
    } else if (ch >= 'A' && ch <= 'Z') {
      out += rng.pickChar(UPPER_ALPHA);
    } else if (ch >= 'a' && ch <= 'z') {
      out += rng.pickChar(LOWER_ALPHA);
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * 不可逆部分打码（26 §6.4 / §8 历史拦截降级）。
 */
export function partialMask(type: string, original: string): string {
  if (type === 'cn_mobile') {
    const digits = original.replace(/[- .]/g, '');
    return reapplySeparatorFormat(original, `${digits.slice(0, 3)}****${digits.slice(-4)}`);
  }
  if (type === 'cn_id_card') {
    const clean = original.replace(/[\s-]/g, '');
    return reapplySeparatorFormat(original, `${clean.slice(0, 4)}**********${clean.slice(-4)}`);
  }
  if (type === 'bank_card') {
    const digits = original.replace(/[ -]/g, '');
    return reapplySeparatorFormat(
      original,
      `${digits.slice(0, 4)}${'*'.repeat(Math.max(4, digits.length - 8))}${digits.slice(-4)}`,
    );
  }
  if (type === 'email') {
    const at = original.indexOf('@');
    if (at > 1) {
      return `${original[0]}***${original.slice(at)}`;
    }
  }
  if (type === 'secret') {
    if (original.startsWith('-----BEGIN')) {
      return '[已打码私钥]';
    }
    const prefix = /^(sk-proj-|sk-ant-|sk-|AKIA|github_pat_|gh[pousr]_|LTAI)/.exec(original)?.[0];
    if (prefix && original.length > prefix.length + 4) {
      return `${prefix}****${original.slice(-4)}`;
    }
    if (original.length > 8) {
      return `${original.slice(0, 4)}****${original.slice(-4)}`;
    }
  }
  if (original.length <= 2) return '*'.repeat(original.length);
  if (original.length <= 6)
    return `${original[0]}${'*'.repeat(original.length - 2)}${original.slice(-1)}`;
  return `${original.slice(0, 2)}${'*'.repeat(Math.min(8, original.length - 4))}${original.slice(-2)}`;
}

export interface GeneratorContext {
  readonly sessionKey: Uint8Array;
  readonly policy: SensitivePolicyConfig;
  readonly existingValues: ReadonlySet<string>;
  readonly placeholderCounters: Map<string, number>;
  readonly assignedByNormKey: Map<string, string>;
}

/**
 * 为一次命中生成确定性仿真值或占位符（保证不与已有原值或仿真值撞车）。
 */
export function generateReplacement(
  params: {
    readonly type: string;
    readonly label: string;
    readonly original: string;
    readonly action: 'surrogate' | 'placeholder';
    readonly customRule?: CustomDictRule | undefined;
  },
  ctx: GeneratorContext,
): string {
  const norm = normalizeValue(params.type, params.original);
  const normKey = `${params.type}\u0000${norm}`;
  const cached = ctx.assignedByNormKey.get(normKey);
  if (cached !== undefined) {
    // 若格式风格不同（如模型/文本用了带 `-` 的写法），对号码类同步套用当前分隔符格式
    if (
      params.action === 'surrogate' &&
      (params.type === 'cn_mobile' || params.type === 'bank_card' || params.type === 'cn_id_card')
    ) {
      const cleanCached = cached.replace(/[\s.-]/g, '');
      return reapplySeparatorFormat(params.original, cleanCached);
    }
    return cached;
  }

  // 自定义词典优先使用管理员指定的别名
  if (params.customRule?.aliases) {
    const directAlias = params.customRule.aliases[params.original];
    if (directAlias) {
      ctx.assignedByNormKey.set(normKey, directAlias);
      return directAlias;
    }
    if (params.customRule.caseInsensitive) {
      const lower = params.original.toLowerCase();
      for (const [term, alias] of Object.entries(params.customRule.aliases)) {
        if (term.toLowerCase() === lower) {
          ctx.assignedByNormKey.set(normKey, alias);
          return alias;
        }
      }
    }
  }

  if (params.action === 'placeholder' || params.customRule) {
    const nextIdx = (ctx.placeholderCounters.get(params.type) ?? 0) + 1;
    ctx.placeholderCounters.set(params.type, nextIdx);
    const placeholder = `〔${params.label}${nextIdx}〕`;
    ctx.assignedByNormKey.set(normKey, placeholder);
    return placeholder;
  }

  const builtinCfg = ctx.policy.types[params.type as BuiltinTypeId];
  const keepSet = new Set<KeepAttribute>(builtinCfg?.keep ?? []);

  for (let attempt = 0; attempt < 32; attempt += 1) {
    const labelBytes = utf8Encode(`${params.type}\u0000${norm}\u0000${attempt}`);
    const rng = new SeedStream(ctx.sessionKey, labelBytes);
    let candidate: string;
    switch (params.type) {
      case 'cn_mobile':
        candidate = generateMobile(rng, params.original, keepSet);
        break;
      case 'cn_landline':
        candidate = generateLandline(rng, params.original, keepSet);
        break;
      case 'cn_id_card':
        candidate = generateCnIdCard(rng, params.original, keepSet);
        break;
      case 'bank_card':
        candidate = generateBankCard(rng, params.original, keepSet);
        break;
      case 'email':
        candidate = generateEmail(rng, params.original, keepSet);
        break;
      case 'cn_uscc':
        candidate = generateCnUscc(rng, params.original, keepSet);
        break;
      case 'passport':
        candidate = generatePassport(rng, params.original);
        break;
      case 'cn_plate':
        candidate = generateCnPlate(rng, params.original, keepSet);
        break;
      case 'ip_address':
        candidate = generateIpAddress(rng, params.original);
        break;
      case 'secret':
        candidate = generateSecretSurrogate(rng, params.original);
        break;
      default:
        candidate = generateFormatPreserving(rng, params.original);
        break;
    }

    const cleanCandidate = normalizeValue(params.type, candidate);
    if (
      cleanCandidate !== norm &&
      !ctx.existingValues.has(candidate) &&
      !ctx.existingValues.has(cleanCandidate)
    ) {
      ctx.assignedByNormKey.set(normKey, candidate);
      return candidate;
    }
  }

  // 极端撞车兜底：退回确定性占位符，确保绝不泄露原值
  const fallback = `〔${params.label}${ctx.assignedByNormKey.size + 1}〕`;
  ctx.assignedByNormKey.set(normKey, fallback);
  return fallback;
}

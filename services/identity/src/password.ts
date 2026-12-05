/**
 * argon2id（11 §13.8）。参数可注入，测试用更小的内存以免整仓变慢。
 *
 * 编码是 PHC 字符串。写进库的永远是哈希，引导配置里的明文密码只在「0 个 admin」
 * 那一次被读，立刻变成这一串。
 *
 * HTTP 路径走 `hashPasswordAsync` / `verifyPasswordAsync`：使用 `argon2idAsync`
 * 按时间片让出事件循环，并用有界并发队列限制内存占用，避免并发登录打满 CPU/内存。
 */
import { argon2id, argon2idAsync } from '@noble/hashes/argon2.js';
import { randomBytes } from '@noble/hashes/utils.js';

export interface ArgonParams {
  readonly t: number;
  readonly m: number;
  readonly p: number;
  readonly dkLen: number;
}

/** 测试默认。生产在 `main.ts` 换成 OWASP 的 19MiB。 */
export const TEST_ARGON: ArgonParams = { t: 1, m: 4096, p: 1, dkLen: 32 };
export const PROD_ARGON: ArgonParams = { t: 2, m: 19456, p: 1, dkLen: 32 };

const ASYNC_TICK_MS = 10;
const MAX_CONCURRENT_ARGON = 2;
const MAX_QUEUED_ARGON = 16;
const MAX_VERIFY_MEMORY_KIB = 65_536;
const MAX_VERIFY_TIME = 10;
const MAX_VERIFY_PARALLELISM = 4;

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

export function validatePasswordStrength(
  password: string,
): { ok: true } | { ok: false; message: string } {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, message: `密码长度至少 ${MIN_PASSWORD_LENGTH} 位，且需包含字母与数字。` };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, message: `密码长度不能超过 ${MAX_PASSWORD_LENGTH} 位。` };
  }
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, message: '密码必须同时包含字母与数字。' };
  }
  return { ok: true };
}

export class PasswordBusyError extends Error {
  override readonly name = 'PasswordBusyError';
  constructor() {
    super('登录服务繁忙，请稍后重试。');
  }
}

let activeArgon = 0;
const argonQueue: (() => void)[] = [];

async function withArgonSlot<T>(work: () => Promise<T>): Promise<T> {
  if (activeArgon >= MAX_CONCURRENT_ARGON) {
    if (argonQueue.length >= MAX_QUEUED_ARGON) {
      throw new PasswordBusyError();
    }
    await new Promise<void>((resolve) => {
      argonQueue.push(resolve);
    });
  }
  activeArgon += 1;
  try {
    return await work();
  } finally {
    activeArgon -= 1;
    const next = argonQueue.shift();
    if (next) next();
  }
}

function encodePhc(params: ArgonParams, salt: Uint8Array, hash: Uint8Array): string {
  return [
    '$argon2id$v=19',
    `m=${params.m},t=${params.t},p=${params.p}`,
    Buffer.from(salt).toString('base64url'),
    Buffer.from(hash).toString('base64url'),
  ].join('$');
}

interface ParsedPhc {
  readonly m: number;
  readonly t: number;
  readonly p: number;
  readonly salt: Buffer;
  readonly expected: Buffer;
}

function parsePhc(encoded: string): ParsedPhc | undefined {
  const parts = encoded.split('$');
  // ['', 'argon2id', 'v=19', 'm=..', salt, hash]
  if (parts.length !== 6 || parts[1] !== 'argon2id') return undefined;
  const paramPart = parts[3] ?? '';
  const m = Number(/m=(\d+)/.exec(paramPart)?.[1]);
  const t = Number(/t=(\d+)/.exec(paramPart)?.[1]);
  const p = Number(/p=(\d+)/.exec(paramPart)?.[1]);
  const saltB64 = parts[4];
  const hashB64 = parts[5];
  if (
    !Number.isInteger(m) ||
    !Number.isInteger(t) ||
    !Number.isInteger(p) ||
    m < 8 ||
    m > MAX_VERIFY_MEMORY_KIB ||
    t < 1 ||
    t > MAX_VERIFY_TIME ||
    p < 1 ||
    p > MAX_VERIFY_PARALLELISM ||
    !saltB64 ||
    !hashB64
  ) {
    return undefined;
  }
  const salt = Buffer.from(saltB64, 'base64url');
  const expected = Buffer.from(hashB64, 'base64url');
  if (salt.length < 8 || expected.length < 16 || expected.length > 64) return undefined;
  return { m, t, p, salt, expected };
}

function constantTimeEqual(actual: Uint8Array, expected: Uint8Array): boolean {
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual[i]! ^ expected[i]!;
  return diff === 0;
}

export function hashPassword(password: string, params: ArgonParams = TEST_ARGON): string {
  const salt = randomBytes(16);
  const hash = argon2id(password, salt, params);
  return encodePhc(params, salt, hash);
}

export async function hashPasswordAsync(
  password: string,
  params: ArgonParams = TEST_ARGON,
): Promise<string> {
  return withArgonSlot(async () => {
    const salt = randomBytes(16);
    const hash = await argon2idAsync(password, salt, { ...params, asyncTick: ASYNC_TICK_MS });
    return encodePhc(params, salt, hash);
  });
}

export function verifyPassword(password: string, encoded: string): boolean {
  const parsed = parsePhc(encoded);
  if (!parsed) return false;
  const actual = argon2id(password, parsed.salt, {
    t: parsed.t,
    m: parsed.m,
    p: parsed.p,
    dkLen: parsed.expected.length,
  });
  return constantTimeEqual(actual, parsed.expected);
}

export async function verifyPasswordAsync(password: string, encoded: string): Promise<boolean> {
  const parsed = parsePhc(encoded);
  if (!parsed) return false;
  return withArgonSlot(async () => {
    const actual = await argon2idAsync(password, parsed.salt, {
      t: parsed.t,
      m: parsed.m,
      p: parsed.p,
      dkLen: parsed.expected.length,
      asyncTick: ASYNC_TICK_MS,
    });
    return constantTimeEqual(actual, parsed.expected);
  });
}

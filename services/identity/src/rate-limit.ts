/**
 * 有界内存滑动窗口限流器（零第三方依赖）。
 *
 * 用于保护公开认证端点不被暴力破解、邮件轰炸或 Argon2id CPU 洪泛打垮。
 * 键表有硬上限 `maxKeys`，避免伪造大量来源 IP 反过来撑爆内存。
 */
import type { IncomingMessage } from 'node:http';

export interface RateLimitRule {
  readonly limit: number;
  readonly windowMs: number;
}

export interface RateLimitResult {
  readonly ok: boolean;
  readonly retryAfterSec: number;
}

export interface RateLimiter {
  hit(bucket: string, key: string, rule: RateLimitRule): RateLimitResult;
}

export function createRateLimiter(options?: {
  readonly now?: () => number;
  readonly maxKeys?: number;
}): RateLimiter {
  const now = options?.now ?? Date.now;
  const maxKeys = options?.maxKeys ?? 10_000;
  const buckets = new Map<string, number[]>();

  return {
    hit(bucket, key, rule) {
      if (rule.limit <= 0) return { ok: true, retryAfterSec: 0 };
      const ts = now();
      const since = ts - rule.windowMs;
      const fullKey = `${bucket}:${key}`;
      const existing = buckets.get(fullKey);
      const kept = existing ? existing.filter((t) => t > since) : [];
      if (kept.length >= rule.limit) {
        buckets.delete(fullKey);
        buckets.set(fullKey, kept);
        const oldest = kept[0] ?? ts;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + rule.windowMs - ts) / 1000));
        return { ok: false, retryAfterSec };
      }
      kept.push(ts);
      // LRU 刷新：先删后插
      buckets.delete(fullKey);
      buckets.set(fullKey, kept);
      while (buckets.size > maxKeys) {
        const firstKey = buckets.keys().next().value;
        if (firstKey === undefined) break;
        buckets.delete(firstKey);
      }
      return { ok: true, retryAfterSec: 0 };
    },
  };
}

function isLoopback(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

/**
 * 提取请求来源 IP。
 *
 * 仅当直连来源为本机反代（Apache loopback）时信任 `X-Forwarded-For`，
 * 且取**最后一段**（Apache 追加的真实客户端地址），防止客户端伪造头部前缀绕过限流。
 */
export function clientIp(req: IncomingMessage): string {
  const remote = req.socket.remoteAddress ?? 'unknown';
  if (isLoopback(remote)) {
    const raw = req.headers['x-forwarded-for'];
    const header = Array.isArray(raw) ? raw[raw.length - 1] : raw;
    if (header) {
      const parts = header
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      const last = parts[parts.length - 1];
      if (last) return last;
    }
  }
  return remote;
}

/**
 * 上游模型地址 SSRF 防护（用于 `POST /v1/admin/models`、`models/probe` 与 `/v1/responses`）。
 *
 * 阻止管理员配置或探测指向本机环回（MinIO / identity / share）、内网私网段与云元数据（169.254.169.254）的地址，
 * 并在发包前结合 DNS 解析校验解析结果，同时配合调用侧 `redirect: 'error'` 阻止 3xx 跳转绕过。
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type DnsResolver = (hostname: string) => Promise<readonly { address: string }[]>;

const defaultResolver: DnsResolver = (hostname) => lookup(hostname, { all: true, verbatim: true });

function parseIpv4(ip: string): readonly [number, number, number, number] | undefined {
  const parts = ip.split('.');
  if (parts.length !== 4) return undefined;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return undefined;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isPrivateIpv4(a: number, b: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / 云内网)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / 云元数据)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

export function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  const v4 = parseIpv4(ip);
  if (v4) return isPrivateIpv4(v4[0], v4[1]);

  if (isIP(ip) !== 6) return true;

  // 处理 IPv4-mapped IPv6（如 ::ffff:127.0.0.1 或 ::ffff:7f00:1）
  const mappedDotted = /^(?:0*:){0,5}ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mappedDotted?.[1]) {
    const mapped = parseIpv4(mappedDotted[1]);
    return mapped ? isPrivateIpv4(mapped[0], mapped[1]) : true;
  }
  const mappedHex = /^(?:0*:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (mappedHex?.[1] && mappedHex[2]) {
    const hi = parseInt(mappedHex[1], 16);
    const a = (hi >> 8) & 0xff;
    const b = hi & 0xff;
    return isPrivateIpv4(a, b);
  }

  // 去掉 zone index（如 fe80::1%en0）
  const clean = ip.split('%')[0] ?? ip;
  if (clean === '::' || clean === '::1') return true;
  if (/^0+(?::0+)*$/.test(clean) || /^0+(?::0+)*:0*1$/.test(clean)) return true;
  if (/^f[cd][0-9a-f]{2}:/.test(clean) || /^f[cd][0-9a-f]{2}$/.test(clean)) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(clean)) return true; // fe80::/10
  if (/^ff[0-9a-f]{2}:/.test(clean)) return true; // ff00::/8 multicast
  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  return false;
}

export function validateUpstreamUrlStatic(
  rawUrl: string,
  allowPrivate: boolean,
): { ok: true; url: URL } | { ok: false; message: string } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, message: 'base_url 不是一个合法地址' };
  }
  if (url.username || url.password) {
    return { ok: false, message: 'base_url 不允许内嵌用户名或密码' };
  }
  if (allowPrivate) {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { ok: false, message: '上游必须是 http 或 https' };
    }
    return { ok: true, url };
  }
  if (url.protocol !== 'https:') {
    return { ok: false, message: '上游必须是 https 地址' };
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    return { ok: false, message: '上游地址不能指向本机或内网域名' };
  }
  if (isIP(host) !== 0 && isPrivateIp(host)) {
    return { ok: false, message: '上游地址不能指向内网、环回或元数据 IP' };
  }
  return { ok: true, url };
}

export async function assertUpstreamSafe(
  rawUrl: string,
  options: { readonly allowPrivate: boolean; readonly resolve?: DnsResolver | undefined },
): Promise<{ ok: true; url: URL } | { ok: false; message: string }> {
  const checked = validateUpstreamUrlStatic(rawUrl, options.allowPrivate);
  if (!checked.ok || options.allowPrivate) return checked;

  const host = checked.url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) return checked;

  const resolver = options.resolve ?? defaultResolver;
  let records: readonly { address: string }[];
  try {
    records = await resolver(host);
  } catch {
    return { ok: false, message: '无法解析上游地址。' };
  }
  if (records.length === 0) {
    return { ok: false, message: '无法解析上游地址。' };
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      return { ok: false, message: '上游地址解析到了内网或环回 IP，已拒绝访问。' };
    }
  }
  return checked;
}

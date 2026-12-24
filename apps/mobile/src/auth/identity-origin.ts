/**
 * 手机端身份服务地址解析与企业私有化自定义域名校验（28 篇 §3 / Phase 1.5）。
 *
 * 优先级：
 *   1. 用户在登录页持久化保存的企业自定义域名（`SecureVaultAdapter`）；
 *   2. 构建环境变量 `EXPO_PUBLIC_IDENTITY_ORIGIN`；
 *   3. `app.json` 中 `expo.extra.evowork.defaultIdentityOrigin`；
 *   4. 公有云默认地址 `https://id.evowork.cn`。
 *
 * 硬约束：零 `node:*`、零 Node `Buffer`（Hermes 安全）。
 */

export const DEFAULT_CLOUD_IDENTITY_ORIGIN = 'https://id.evowork.cn';
export const IDENTITY_ORIGIN_STORAGE_KEY = 'evowork.mobile.identity_origin.v1';

export type NormalizeOriginResult =
  { readonly ok: true; readonly origin: string } | { readonly ok: false; readonly message: string };

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '::1') return true;
  if (lower.startsWith('10.') || lower.startsWith('192.168.')) return true;
  const m = /^172\.(\d+)\.\d+\.\d+$/.exec(lower);
  if (m) {
    const second = Number(m[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

/**
 * 校验并规范化身份服务基址：
 *   - 省略协议头时默认补全 `https://`；
 *   - 公网域名强制 `https://`；仅允许本机或内网私有地址使用 `http://`；
 *   - 拒绝携带内嵌凭据或非法主机名的地址，统一剥离路径/查询串仅保留 `origin`。
 */
export function normalizeIdentityOrigin(raw: string): NormalizeOriginResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, message: '请输入有效的服务地址（例如 https://id.company.com）。' };
  }
  const candidate = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, message: '服务地址格式不正确，请检查域名与端口。' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, message: '服务地址不允许包含内嵌用户名或凭据。' };
  }

  if (parsed.protocol === 'https:') {
    if (!parsed.hostname) return { ok: false, message: '缺少有效域名。' };
    return { ok: true, origin: parsed.origin };
  }

  if (parsed.protocol === 'http:') {
    if (!isPrivateOrLoopbackHost(parsed.hostname)) {
      return { ok: false, message: '公网服务地址必须使用 HTTPS。' };
    }
    return { ok: true, origin: parsed.origin };
  }

  return { ok: false, message: '仅支持 HTTPS（或企业内网 HTTP）协议。' };
}

export function resolveInitialIdentityOrigin(input?: {
  readonly persisted?: string | undefined;
  readonly envOrigin?: string | undefined;
  readonly configOrigin?: string | undefined;
}): string {
  const candidates = [input?.persisted, input?.envOrigin, input?.configOrigin];
  for (const raw of candidates) {
    if (!raw) continue;
    const check = normalizeIdentityOrigin(raw);
    if (check.ok) return check.origin;
  }
  return DEFAULT_CLOUD_IDENTITY_ORIGIN;
}

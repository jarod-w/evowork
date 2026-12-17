/**
 * 本机环回 HTTP Range 媒体服务（桌面端本地视频流式预览）。
 *
 * 仅绑定 `127.0.0.1` 随机端口，URL 只含主进程签发的不透明随机 token，
 * 不向渲染进程暴露真实磁盘路径；支持 HTTP 206 Range 分段传输与进度拖拽。
 */
import { randomBytes } from 'node:crypto';
import { closeSync, constants, createReadStream, fstatSync, lstatSync, openSync } from 'node:fs';
import { createServer } from 'node:http';

interface MediaEntry {
  readonly path: string;
  readonly mimeType: string;
}

export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

const DEFAULT_MAX_ENTRIES = 256;
const TOKEN_ROUTE = /^\/media\/([A-Za-z0-9_-]{16,64})$/;

/** 解析单段 HTTP `Range: bytes=start-end`；越界或非法返回 undefined。 */
export function parseByteRange(header: string, size: number): ByteRange | undefined {
  if (!Number.isSafeInteger(size) || size <= 0) return undefined;
  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return undefined;
  const spec = trimmed.slice(6).trim();
  // 媒体播放器拖拽只使用单段 range；多段直接拒绝，避免 multipart 复杂度
  if (!spec || spec.includes(',')) return undefined;
  const dash = spec.indexOf('-');
  if (dash === -1) return undefined;
  const rawStart = spec.slice(0, dash).trim();
  const rawEnd = spec.slice(dash + 1).trim();
  if (!rawStart && !rawEnd) return undefined;

  if (!rawStart) {
    if (!/^\d+$/.test(rawEnd)) return undefined;
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return undefined;
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }

  if (!/^\d+$/.test(rawStart)) return undefined;
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= size) return undefined;

  if (!rawEnd) return { start, end: size - 1 };
  if (!/^\d+$/.test(rawEnd)) return undefined;
  const parsedEnd = Number(rawEnd);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) return undefined;
  return { start, end: Math.min(parsedEnd, size - 1) };
}

export function createMediaHost(options: { readonly maxEntries?: number | undefined } = {}) {
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
  const entriesByToken = new Map<string, MediaEntry>();
  const tokenByKey = new Map<string, string>();

  const server = createServer((request, response) => {
    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const pathname = (request.url ?? '').split('?', 1)[0] ?? '';
    const match = TOKEN_ROUTE.exec(pathname);
    const token = match?.[1];
    const entry = token ? entriesByToken.get(token) : undefined;
    if (!entry) {
      response.writeHead(404).end();
      return;
    }

    let fd: number | undefined;
    try {
      fd = openSync(entry.path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = fstatSync(fd);
      if (!stat.isFile()) {
        closeSync(fd);
        fd = undefined;
        response.writeHead(404).end();
        return;
      }
      const size = stat.size;
      const baseHeaders: Record<string, string | number> = {
        'Content-Type': entry.mimeType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      };

      const rangeHeader =
        typeof request.headers.range === 'string' ? request.headers.range : undefined;

      if (rangeHeader !== undefined) {
        const range = parseByteRange(rangeHeader, size);
        if (!range) {
          closeSync(fd);
          fd = undefined;
          response
            .writeHead(416, {
              ...baseHeaders,
              'Content-Range': `bytes */${size}`,
            })
            .end();
          return;
        }
        const length = range.end - range.start + 1;
        response.writeHead(206, {
          ...baseHeaders,
          'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
          'Content-Length': length,
        });
        if (method === 'HEAD') {
          closeSync(fd);
          fd = undefined;
          response.end();
          return;
        }
        const stream = createReadStream(entry.path, {
          fd,
          start: range.start,
          end: range.end,
          autoClose: true,
        });
        fd = undefined;
        response.on('close', () => stream.destroy());
        stream.on('error', () => {
          if (!response.headersSent) response.writeHead(500);
          response.end();
        });
        stream.pipe(response);
        return;
      }

      response.writeHead(200, {
        ...baseHeaders,
        'Content-Length': size,
      });
      if (method === 'HEAD' || size === 0) {
        closeSync(fd);
        fd = undefined;
        response.end();
        return;
      }
      const stream = createReadStream(entry.path, { fd, start: 0, autoClose: true });
      fd = undefined;
      response.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!response.headersSent) response.writeHead(500);
        response.end();
      });
      stream.pipe(response);
    } catch {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          /* ignore */
        }
      }
      if (!response.headersSent) response.writeHead(404);
      response.end();
    }
  });

  const ready = new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  ready.catch(() => undefined);

  function getPort(): number | undefined {
    const address = server.address();
    return address && typeof address !== 'string' ? address.port : undefined;
  }

  function register(path: string, mimeType: string): string | undefined {
    const port = getPort();
    if (port === undefined) return undefined;
    try {
      if (!lstatSync(path).isFile()) return undefined;
    } catch {
      return undefined;
    }
    const key = `${path}\0${mimeType}`;
    const existing = tokenByKey.get(key);
    if (existing && entriesByToken.has(existing)) {
      const entry = entriesByToken.get(existing)!;
      entriesByToken.delete(existing);
      entriesByToken.set(existing, entry);
      return `http://127.0.0.1:${port}/media/${existing}`;
    }
    if (entriesByToken.size >= maxEntries) {
      const oldest = entriesByToken.keys().next().value;
      if (oldest !== undefined) {
        const evicted = entriesByToken.get(oldest);
        entriesByToken.delete(oldest);
        if (evicted) tokenByKey.delete(`${evicted.path}\0${evicted.mimeType}`);
      }
    }
    const token = randomBytes(24).toString('base64url');
    entriesByToken.set(token, { path, mimeType });
    tokenByKey.set(key, token);
    return `http://127.0.0.1:${port}/media/${token}`;
  }

  return {
    ready,
    get port() {
      return getPort();
    },
    register,
    close() {
      entriesByToken.clear();
      tokenByKey.clear();
      server.closeAllConnections();
      server.close();
    },
  };
}

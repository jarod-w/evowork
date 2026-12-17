import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createMediaHost, parseByteRange } from '../src/main/media-host.js';

const cleanups: (() => void)[] = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'evowork-media-host-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('parseByteRange', () => {
  it('解析常规区间、开放结尾与后缀字节区间', () => {
    expect(parseByteRange('bytes=0-3', 16)).toEqual({ start: 0, end: 3 });
    expect(parseByteRange('bytes=4-', 16)).toEqual({ start: 4, end: 15 });
    expect(parseByteRange('bytes=-5', 16)).toEqual({ start: 11, end: 15 });
    expect(parseByteRange('bytes=10-999', 16)).toEqual({ start: 10, end: 15 });
    expect(parseByteRange('bytes=-999', 16)).toEqual({ start: 0, end: 15 });
  });

  it('拒绝越界、倒置、多段与非法语法', () => {
    expect(parseByteRange('bytes=16-20', 16)).toBeUndefined();
    expect(parseByteRange('bytes=8-4', 16)).toBeUndefined();
    expect(parseByteRange('bytes=0-3, 4-7', 16)).toBeUndefined();
    expect(parseByteRange('items=0-3', 16)).toBeUndefined();
    expect(parseByteRange('bytes=-', 16)).toBeUndefined();
    expect(parseByteRange('bytes=0-0', 0)).toBeUndefined();
  });
});

describe('createMediaHost', () => {
  it('通过 127.0.0.1 环回提供完整文件与 206 Range 流式读取', async () => {
    const dir = makeTempDir();
    const file = join(dir, 'demo.mp4');
    const payload = Buffer.from('0123456789abcdef', 'utf8');
    writeFileSync(file, payload);

    const host = createMediaHost();
    cleanups.push(() => host.close());
    await host.ready;

    const url = host.register(file, 'video/mp4');
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/media\/[A-Za-z0-9_-]+$/);
    // 同一路径重复签发复用 token，避免切换/重渲染导致视频重新加载
    expect(host.register(file, 'video/mp4')).toBe(url);

    const full = await fetch(url!);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('video/mp4');
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(full.headers.get('content-length')).toBe(String(payload.byteLength));
    expect(full.headers.get('cache-control')).toBe('private, no-store');
    expect(full.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await full.arrayBuffer()).toString('utf8')).toBe('0123456789abcdef');

    const partial = await fetch(url!, { headers: { Range: 'bytes=4-9' } });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe('bytes 4-9/16');
    expect(partial.headers.get('content-length')).toBe('6');
    expect(Buffer.from(await partial.arrayBuffer()).toString('utf8')).toBe('456789');

    const suffix = await fetch(url!, { headers: { Range: 'bytes=-4' } });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get('content-range')).toBe('bytes 12-15/16');
    expect(Buffer.from(await suffix.arrayBuffer()).toString('utf8')).toBe('cdef');

    const outOfRange = await fetch(url!, { headers: { Range: 'bytes=100-200' } });
    expect(outOfRange.status).toBe(416);
    expect(outOfRange.headers.get('content-range')).toBe('bytes */16');

    const head = await fetch(url!, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('16');
    expect((await head.arrayBuffer()).byteLength).toBe(0);
  });

  it('拒绝未知 token、非 GET/HEAD 方法与软链，并按上限淘汰最旧条目', async () => {
    const dir = makeTempDir();
    const first = join(dir, 'first.mp4');
    const second = join(dir, 'second.mp4');
    const link = join(dir, 'link.mp4');
    writeFileSync(first, 'aaaa');
    writeFileSync(second, 'bbbb');
    symlinkSync(first, link);

    const host = createMediaHost({ maxEntries: 1 });
    cleanups.push(() => host.close());
    await host.ready;

    expect(host.register(link, 'video/mp4')).toBeUndefined();

    const firstUrl = host.register(first, 'video/mp4')!;
    const secondUrl = host.register(second, 'video/mp4')!;
    expect(firstUrl).not.toBe(secondUrl);

    expect((await fetch(firstUrl)).status).toBe(404);
    expect((await fetch(secondUrl)).status).toBe(200);
    expect((await fetch(secondUrl, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`http://127.0.0.1:${host.port}/media/unknown_token_123456`)).status).toBe(
      404,
    );
  });
});

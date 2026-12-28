// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStore } from '@evowork/store';
import type { Adapter } from '@evowork/kernel-adapter';
import { createImageHost, type ImageHost } from '../src/main/image-host.js';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);

const fakeAdapter = {
  isDesktopInteractiveTurn: () => true,
  requestComputerUseConsent: async () => ({ decision: 'cancel' as const }),
  cancelImageApprovals: () => undefined,
  cancelVideoApprovals: () => undefined,
  resolveImageToolCall: () => undefined,
  resolveVideoToolCall: () => undefined,
} as unknown as Adapter;

const closables: Array<{ close(): void }> = [];
const dirs: string[] = [];

afterEach(() => {
  for (const host of closables.splice(0)) host.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function hostWithKey(): ImageHost {
  const store = openStore({ path: ':memory:' });
  store.db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run(
    'image.settings',
    JSON.stringify({
      enabled: true,
      model: 'doubao-seedream-5-0-flash-260915',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
    }),
  );
  const host = createImageHost({
    store,
    adapter: () => fakeAdapter,
    vault: {
      get: (name: string) => (name === 'ARK_API_KEY' ? 'ark-secret-1111' : undefined),
      set: () => true,
      remove: () => true,
    },
    secretBackend: 'keychain',
    envValue: (name) => (name === 'ARK_API_KEY' ? 'ark-secret-1111' : undefined),
    gateway: () => ({ baseUrl: 'http://127.0.0.1:8787/v1' }),
    denied: () => false,
    configure: () => undefined,
    restartGateway: vi.fn(async () => undefined),
  });
  closables.push(host);
  return host;
}

function workspaceWithUpload(mixedSlash: boolean): { root: string; path: string } {
  const root = mkdtempSync(join(tmpdir(), 'ew-image-edit-'));
  dirs.push(root);
  const dir = join(root, 'uploads', 'stamp');
  mkdirSync(dir, { recursive: true });
  const canonical = join(dir, 'original.png');
  writeFileSync(canonical, PNG_1X1);
  return {
    root,
    path: mixedSlash ? `${dir.replaceAll('\\', '/')}/original.png` : canonical,
  };
}

describe('图片编辑附件路径', () => {
  it('接受 uploads 里带正斜杠的原图路径', () => {
    const host = hostWithKey();
    const { root, path } = workspaceWithUpload(true);
    expect(() =>
      host.prepareAttachments(root, [
        {
          id: 'a1',
          name: 'original.png',
          kind: 'image',
          state: 'ready',
          sizeLabel: '1 KB',
          references: [{ type: 'localImage', path, name: 'original.png' }],
        },
      ]),
    ).not.toThrow();
  });

  it('拒绝 uploads 之外的图片', () => {
    const host = hostWithKey();
    const { root } = workspaceWithUpload(false);
    const outside = join(root, 'outside.png');
    writeFileSync(outside, PNG_1X1);
    expect(() =>
      host.prepareAttachments(root, [
        {
          id: 'a2',
          name: 'outside.png',
          kind: 'image',
          state: 'ready',
          sizeLabel: '1 KB',
          references: [{ type: 'localImage', path: outside, name: 'outside.png' }],
        },
      ]),
    ).toThrow('图片不在已选附件目录中。');
  });
});

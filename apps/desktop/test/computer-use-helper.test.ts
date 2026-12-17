import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  readComputerUseRelease,
  validateWindowsHelper,
  sameWindowsSigner,
} from '../src/main/computer-use-helper.js';

describe('Windows Helper 的启动条件', () => {
  it('两份签名必须同时提供相同的完整 SHA-256 叶证书指纹', () => {
    const host = 'A'.repeat(64),
      other = 'B'.repeat(64);
    expect(sameWindowsSigner(host + ':' + host)).toBe(true);
    for (const frame of [
      '',
      host + ':',
      ':' + host,
      host + ':' + other,
      'verified',
      'Z'.repeat(64) + ':' + 'Z'.repeat(64),
      host + ':' + host + '0',
    ]) {
      expect(sameWindowsSigner(frame)).toBe(false);
    }
  });
  const health = {
    protocolVersion: 1,
    platform: 'windows',
    buildVersion: '1.2.3',
    integrity: 'medium',
    accessibility: true,
    screenRecording: true,
    sameSigner: true,
    trustedHost: true,
  };
  it('发布标记必须来自同目录且同版本的清单', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-manifest-'));
    try {
      expect(readComputerUseRelease(dir, '1.2.3', 'win32')).toBe(false);
      for (const verified of [false, true]) {
        writeFileSync(
          join(dir, 'release.json'),
          JSON.stringify({ protocolVersion: 1, buildVersion: '1.2.3', releaseVerified: verified }),
        );
        expect(readComputerUseRelease(dir, '1.2.3', 'win32')).toBe(verified);
        expect(readComputerUseRelease(dir, '1.2.4', 'win32')).toBe(false);
        expect(readComputerUseRelease(dir, '1.2.3', 'darwin')).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it.each([
    { sameSigner: false },
    { trustedHost: false },
    { trustedHost: undefined },
    { protocolVersion: 2 },
    { buildVersion: 'dev' },
    { platform: 'macos' },
    { integrity: 'unknown' },
  ])('无效握手字段 %o 不能启动', (patch) => {
    expect(() => validateWindowsHelper({ ...health, ...patch }, '1.2.3')).toThrow('POLICY_DENIED');
  });
  it('可信高完整性进程允许报告自身状态，由设置页拒绝启用', () => {
    expect(() =>
      validateWindowsHelper({ ...health, integrity: 'high', accessibility: false }, '1.2.3'),
    ).not.toThrow();
  });
});

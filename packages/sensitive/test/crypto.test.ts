import { createHash, createHmac, hkdfSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  bytesToHex,
  createMasterKeyProvider,
  deriveSensitiveMasterKey,
  hexToBytes,
  hkdfSha256,
  hmacSha256,
  sha256,
  sha256Hex,
  utf8Encode,
} from '../src/crypto.js';

describe('纯 TS 密码学原语与 node:crypto 逐字节一致', () => {
  it('SHA-256 对空串、ASCII、中文和长文本与 node:crypto 完全一致', () => {
    const cases = ['', 'abc', 'evowork-sensitive-v1', '中文手机号13812345678', 'a'.repeat(1000)];
    for (const input of cases) {
      const expected = createHash('sha256').update(input, 'utf8').digest('hex');
      expect(sha256Hex(input)).toBe(expected);
      expect(bytesToHex(sha256(utf8Encode(input)))).toBe(expected);
    }
  });

  it('HMAC-SHA256 对短密钥与超长密钥与 node:crypto 完全一致', () => {
    for (const key of ['short-key', 'k'.repeat(100)]) {
      const msg = 'cn_mobile\u000013812345678';
      const expected = createHmac('sha256', key).update(msg, 'utf8').digest('hex');
      const actual = bytesToHex(hmacSha256(utf8Encode(key), utf8Encode(msg)));
      expect(actual).toBe(expected);
    }
  });

  it('HKDF-SHA256 与 node:crypto hkdfSync 完全一致', () => {
    const ikm = hexToBytes('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
    const salt = utf8Encode('evowork-sensitive-v1');
    const info = utf8Encode('tenant-a|user-1|thread-42');
    const expected = Buffer.from(hkdfSync('sha256', ikm, salt, info, 32)).toString('hex');
    const actual = bytesToHex(hkdfSha256(ikm, salt, info, 32));
    expect(actual).toBe(expected);
  });

  it('不同租户、不同用户、不同任务派生的会话密钥互不相同，重启后相同输入派生一致', () => {
    const master = deriveSensitiveMasterKey(
      hexToBytes('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
    );
    const p1 = createMasterKeyProvider(master);
    const p2 = createMasterKeyProvider(master);

    const k1 = bytesToHex(p1.deriveSessionKey({ tenant: 't1', subject: 'u1', sessionKey: 'th1' }));
    const k1Again = bytesToHex(
      p2.deriveSessionKey({ tenant: 't1', subject: 'u1', sessionKey: 'th1' }),
    );
    const kOtherThread = bytesToHex(
      p1.deriveSessionKey({ tenant: 't1', subject: 'u1', sessionKey: 'th2' }),
    );
    const kOtherUser = bytesToHex(
      p1.deriveSessionKey({ tenant: 't1', subject: 'u2', sessionKey: 'th1' }),
    );
    const kOtherTenant = bytesToHex(
      p1.deriveSessionKey({ tenant: 't2', subject: 'u1', sessionKey: 'th1' }),
    );

    expect(k1).toBe(k1Again);
    expect(new Set([k1, kOtherThread, kOtherUser, kOtherTenant]).size).toBe(4);
  });
});

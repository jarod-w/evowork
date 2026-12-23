import { describe, expect, it } from 'vitest';

import {
  computePublicKeyFingerprint,
  createPairingPayload,
  E2EEError,
  E2EESession,
  encodePairingUri,
  MOBILE_PROTOCOL_VERSION,
  nodeCryptoProvider,
  parsePairingUri,
  parseRelayWireFrame,
  type ApprovalDecidePayload,
  type MobileRpcRequest,
  type TaskStartPayload,
} from '../src/index.js';

describe('pairing QR URI', () => {
  it('round-trips a valid pairing QR payload and verifies fingerprint', () => {
    const desktopKeys = nodeCryptoProvider.generateX25519KeyPair();
    const now = 1_766_400_000_000;
    const payload = createPairingPayload({
      relayUrl: 'wss://relay.evowork.example/v1/relay',
      desktopDeviceId: 'dev_macbook_1',
      desktopName: 'MacBook-Pro-J',
      desktopPublicKey: desktopKeys.publicKey,
      nowMs: now,
      ttlMs: 120_000,
    });

    const uri = encodePairingUri(payload);
    const parsed = parsePairingUri(uri, { nowMs: now + 30_000 });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload.desktopDeviceId).toBe('dev_macbook_1');
    expect(parsed.payload.desktopName).toBe('MacBook-Pro-J');
    expect(parsed.payload.desktopFingerprint).toBe(
      computePublicKeyFingerprint(desktopKeys.publicKey),
    );
    expect(parsed.payload.pairingNonce).toBe(payload.pairingNonce);
  });

  it('rejects expired and tampered pairing QR URIs', () => {
    const desktopKeys = nodeCryptoProvider.generateX25519KeyPair();
    const now = 1_766_400_000_000;
    const payload = createPairingPayload({
      relayUrl: 'wss://relay.evowork.example/v1/relay',
      desktopDeviceId: 'dev_macbook_1',
      desktopName: 'MacBook-Pro-J',
      desktopPublicKey: desktopKeys.publicKey,
      nowMs: now,
      ttlMs: 120_000,
    });

    const uri = encodePairingUri(payload);
    expect(parsePairingUri(uri, { nowMs: now + 120_001 })).toEqual({
      ok: false,
      reason: 'EXPIRED',
    });

    const tampered = uri.replace(payload.desktopFingerprint, '00000000-00000000-00000000-00000000');
    expect(parsePairingUri(tampered, { nowMs: now + 1_000 })).toEqual({
      ok: false,
      reason: 'FINGERPRINT_MISMATCH',
    });

    expect(parsePairingUri('https://example.com/?a=1')).toEqual({
      ok: false,
      reason: 'INVALID_SCHEME',
    });
  });
});

describe('E2EESession', () => {
  function makePair() {
    const desktopKeys = nodeCryptoProvider.generateX25519KeyPair();
    const mobileKeys = nodeCryptoProvider.generateX25519KeyPair();
    const sessionId = 'sess_01';

    const mobile = new E2EESession({
      sessionId,
      localRole: 'mobile',
      localDeviceId: 'dev_iphone_1',
      peerDeviceId: 'dev_macbook_1',
      localPrivateKey: mobileKeys.privateKey,
      peerPublicKey: desktopKeys.publicKey,
    });

    const desktop = new E2EESession({
      sessionId,
      localRole: 'desktop',
      localDeviceId: 'dev_macbook_1',
      peerDeviceId: 'dev_iphone_1',
      localPrivateKey: desktopKeys.privateKey,
      peerPublicKey: mobileKeys.publicKey,
    });

    return { mobile, desktop, desktopKeys, mobileKeys };
  }

  it('encrypts and decrypts bidirectional RPC messages without leaking plaintext into envelope', () => {
    const { mobile, desktop } = makePair();
    const secretPrompt = '整理 Q4 供应商报价对比表 —— 机密单价 11.85 元';
    const startReq: MobileRpcRequest<'task.start', TaskStartPayload> = {
      kind: 'request',
      id: 'req_1',
      method: 'task.start',
      params: {
        prompt: secretPrompt,
        approvalPolicy: 'ask',
      },
    };

    const envelope = mobile.sealMessage(startReq);
    expect(JSON.stringify(envelope)).not.toContain(secretPrompt);
    expect(JSON.stringify(envelope)).not.toContain('供应商');

    const opened = desktop.openMessage(envelope);
    expect(opened).toEqual(startReq);

    const desktopReply = desktop.sealMessage({
      kind: 'response',
      id: 'req_1',
      ok: true,
      result: { taskId: 'task_42' },
    });
    expect(mobile.openMessage(desktopReply)).toEqual({
      kind: 'response',
      id: 'req_1',
      ok: true,
      result: { taskId: 'task_42' },
    });
  });

  it('rejects replayed approval decisions and tampered envelopes', () => {
    const { mobile, desktop } = makePair();
    const decideReq: MobileRpcRequest<'approval.decide', ApprovalDecidePayload> = {
      kind: 'request',
      id: 'req_approve',
      method: 'approval.decide',
      params: {
        approvalRequestId: 'apr_99',
        taskId: 'task_42',
        decision: 'allow_once',
        idempotencyKey: 'idem_99',
      },
    };

    const env = mobile.sealMessage(decideReq);
    expect(desktop.openMessage(env)).toEqual(decideReq);

    // 重放同一条批准帧必须被拒绝
    expect(() => desktop.openMessage(env)).toThrowError(E2EEError);
    try {
      desktop.openMessage(env);
    } catch (err) {
      expect((err as E2EEError).code).toBe('REPLAY_DETECTED');
    }

    // 篡改密文或 AAD 字段（seq）必须认证失败
    const env2 = mobile.sealMessage(decideReq);
    const tamperedSeq = { ...env2, seq: env2.seq + 1 };
    expect(() => desktop.openMessage(tamperedSeq)).toThrowError(E2EEError);

    const bytes = Buffer.from(env2.ciphertextB64, 'base64');
    bytes[0] = (bytes[0]! ^ 0xff) & 0xff;
    const tamperedCipher = { ...env2, ciphertextB64: bytes.toString('base64') };
    expect(() => desktop.openMessage(tamperedCipher)).toThrowError(E2EEError);
  });

  it('allows minor out-of-order delivery inside replay window while blocking duplicates', () => {
    const { mobile, desktop } = makePair();
    const f1 = mobile.sealMessage({ kind: 'event', method: 'tasks.events', params: { n: 1 } });
    const f2 = mobile.sealMessage({ kind: 'event', method: 'tasks.events', params: { n: 2 } });

    expect(desktop.openMessage(f2)).toEqual({
      kind: 'event',
      method: 'tasks.events',
      params: { n: 2 },
    });
    expect(desktop.openMessage(f1)).toEqual({
      kind: 'event',
      method: 'tasks.events',
      params: { n: 1 },
    });
    expect(() => desktop.openMessage(f1)).toThrowError(E2EEError);
  });

  it('strips unexpected fields from relay wire frames', () => {
    const parsed = parseRelayWireFrame({
      type: 'relay.envelope',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'f_1',
      fromDeviceId: 'dev_a',
      toDeviceId: 'dev_b',
      sessionId: 'sess_1',
      seq: 1,
      nonceB64: 'AAAAAAAAAAAAAAAA',
      ciphertextB64: 'BBBBBBBBBBBBBBBBBBBBBB==',
      injectedPrompt: '不应进入路由帧的自由文本',
    });
    expect(parsed).toBeDefined();
    expect('injectedPrompt' in (parsed as unknown as Record<string, unknown>)).toBe(false);
  });
});

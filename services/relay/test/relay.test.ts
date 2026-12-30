import { afterEach, describe, expect, it } from 'vitest';

import { generateEs256KeyPair, signAccessToken, type AccessClaims } from '@evowork/account';
import { assertNoLeak, createLogger, formatJsonLine, memorySink } from '@evowork/logging';
import {
  computePublicKeyFingerprint,
  createPairingPayload,
  E2EESession,
  encodePairingUri,
  MOBILE_PROTOCOL_VERSION,
  nodeCryptoProvider,
  parsePairingUri,
  RelayWebSocketTransport,
  toBase64,
  type ApprovalDecidePayload,
  type ApprovalRequestedPayload,
  type DeviceKind,
  type RelayWireFrame,
  type UploadChunkPayload,
} from '@evowork/mobile-protocol';

import {
  listenRelayServer,
  RELAY_CLOSE_REVOKED,
  RELAY_EXTRA_FIELDS,
  RELAY_SUBPROTOCOL,
  sanitizePushTitle,
  type RelayServerHandle,
  type SanitizedPushPayload,
} from '../src/index.js';

interface TestClient {
  readonly ws: WebSocket;
  readonly received: RelayWireFrame[];
  waitFor(
    predicate: (frame: RelayWireFrame) => boolean,
    timeoutMs?: number,
  ): Promise<RelayWireFrame>;
  waitForClose(timeoutMs?: number): Promise<number>;
  send(frame: RelayWireFrame): void;
  close(): void;
}

async function connectClient(wsUrl: string, token: string, kind: DeviceKind): Promise<TestClient> {
  const url = `${wsUrl}?kind=${kind}`;
  const ws = new WebSocket(url, [RELAY_SUBPROTOCOL, `bearer.${token}`]);
  const received: RelayWireFrame[] = [];
  const waiters: {
    predicate: (frame: RelayWireFrame) => boolean;
    resolve: (frame: RelayWireFrame) => void;
  }[] = [];
  let closedCode: number | null = null;
  const closeWaiters: ((code: number) => void)[] = [];

  ws.addEventListener('message', (ev) => {
    const frame = JSON.parse(String(ev.data)) as RelayWireFrame;
    for (let i = 0; i < waiters.length; i += 1) {
      if (waiters[i]!.predicate(frame)) {
        const w = waiters.splice(i, 1)[0]!;
        w.resolve(frame);
        return;
      }
    }
    received.push(frame);
  });

  ws.addEventListener('close', (ev) => {
    closedCode = ev.code;
    for (const resolve of closeWaiters.splice(0)) resolve(ev.code);
  });

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket connection failed')), {
      once: true,
    });
  });

  return {
    ws,
    received,
    waitFor(predicate, timeoutMs = 3000) {
      const idx = received.findIndex(predicate);
      if (idx >= 0) {
        return Promise.resolve(received.splice(idx, 1)[0]!);
      }
      return new Promise<RelayWireFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
          const pos = waiters.findIndex((w) => w.resolve === wrappedResolve);
          if (pos >= 0) waiters.splice(pos, 1);
          reject(new Error('Timed out waiting for relay frame'));
        }, timeoutMs);
        const wrappedResolve = (frame: RelayWireFrame): void => {
          clearTimeout(timer);
          resolve(frame);
        };
        waiters.push({ predicate, resolve: wrappedResolve });
      });
    },
    waitForClose(timeoutMs = 3000) {
      if (closedCode !== null) return Promise.resolve(closedCode);
      return new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for close')), timeoutMs);
        closeWaiters.push((code) => {
          clearTimeout(timer);
          resolve(code);
        });
      });
    },
    send(frame) {
      ws.send(JSON.stringify(frame));
    },
    close() {
      ws.close();
    },
  };
}

function makeToken(
  privatePem: string,
  overrides: Partial<AccessClaims> & { readonly deviceId: string; readonly sub: string },
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: AccessClaims = {
    sub: overrides.sub,
    tenant: overrides.tenant ?? 'tenant_acme',
    deviceId: overrides.deviceId,
    aud: 'evowork-enterprise',
    position: 'general',
    data_scope: 'self',
    scope: overrides.scope ?? 'gateway',
    quotaClass: overrides.quotaClass ?? 'default',
    role: overrides.role ?? 'member',
    iat: nowSec - 5,
    exp: nowSec + 900,
  };
  return signAccessToken(privatePem, claims);
}

describe('services/relay end-to-end', () => {
  const handles: RelayServerHandle[] = [];
  const clients: TestClient[] = [];

  afterEach(async () => {
    for (const c of clients.splice(0)) {
      try {
        c.close();
      } catch {
        // ignore
      }
    }
    for (const h of handles.splice(0)) {
      await h.close();
    }
  });

  it('relays pairing, E2EE RPC, approval, and >64KB photo chunks with zero plaintext leaks in logs', async () => {
    const jwtKeys = generateEs256KeyPair();
    const mem = memorySink();
    const logger = createLogger({
      service: 'relay',
      level: 'debug',
      extraFields: RELAY_EXTRA_FIELDS,
      onViolation: 'throw',
      sink: mem,
    });

    const handle = await listenRelayServer({
      jwtVerify: { publicPem: jwtKeys.publicPem },
      internalRevokeSecret: 'sec_internal_revoke_test',
      logger,
    });
    handles.push(handle);

    const desktopToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_jarod',
      deviceId: 'dev_macbook_j',
    });
    const mobileToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_jarod',
      deviceId: 'dev_iphone_j',
    });

    const desktopClient = await connectClient(handle.wsUrl, desktopToken, 'desktop');
    clients.push(desktopClient);
    const mobileClient = await connectClient(handle.wsUrl, mobileToken, 'mobile');
    clients.push(mobileClient);

    // 双方收到彼此在线态
    const mobileSawDesktop = await mobileClient.waitFor(
      (f) => f.type === 'relay.presence' && f.deviceId === 'dev_macbook_j' && f.status === 'online',
    );
    expect(mobileSawDesktop.type).toBe('relay.presence');

    const desktopSawMobile = await desktopClient.waitFor(
      (f) => f.type === 'relay.presence' && f.deviceId === 'dev_iphone_j' && f.status === 'online',
    );
    expect(desktopSawMobile.type).toBe('relay.presence');

    // 1. 二维码配对握手
    const desktopE2eeKeys = nodeCryptoProvider.generateX25519KeyPair();
    const mobileE2eeKeys = nodeCryptoProvider.generateX25519KeyPair();

    const qrUri = encodePairingUri(
      createPairingPayload({
        relayUrl: handle.wsUrl,
        desktopDeviceId: 'dev_macbook_j',
        desktopName: 'MacBook-Pro-J',
        desktopPublicKey: desktopE2eeKeys.publicKey,
      }),
    );
    const parsedQr = parsePairingUri(qrUri);
    expect(parsedQr.ok).toBe(true);
    if (!parsedQr.ok) return;

    mobileClient.send({
      type: 'relay.pair',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'pair_1',
      fromDeviceId: 'dev_iphone_j',
      toDeviceId: parsedQr.payload.desktopDeviceId,
      pairingNonce: parsedQr.payload.pairingNonce,
      mobilePubKeyB64: toBase64(mobileE2eeKeys.publicKey),
      mobileFingerprint: computePublicKeyFingerprint(mobileE2eeKeys.publicKey),
      mobilePlatform: 'ios',
    });

    const pairFrame = await desktopClient.waitFor((f) => f.type === 'relay.pair');
    expect(pairFrame.type === 'relay.pair' && pairFrame.pairingNonce).toBe(
      parsedQr.payload.pairingNonce,
    );

    desktopClient.send({
      type: 'relay.pair.ack',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'pair_ack_1',
      fromDeviceId: 'dev_macbook_j',
      toDeviceId: 'dev_iphone_j',
      pairingNonce: parsedQr.payload.pairingNonce,
      accepted: true,
      desktopPubKeyB64: parsedQr.payload.desktopPubKeyB64,
      desktopFingerprint: parsedQr.payload.desktopFingerprint,
    });
    const pairAck = await mobileClient.waitFor((f) => f.type === 'relay.pair.ack');
    expect(pairAck.type === 'relay.pair.ack' && pairAck.accepted).toBe(true);

    // 2. 建立 E2EE 会话并跑审批闭环 + 大分片照片上传（> 64KB 测试 16-bit WS 长度编码）
    const mobileSession = new E2EESession({
      sessionId: 'sess_e2e_1',
      localRole: 'mobile',
      localDeviceId: 'dev_iphone_j',
      peerDeviceId: 'dev_macbook_j',
      localPrivateKey: mobileE2eeKeys.privateKey,
      peerPublicKey: desktopE2eeKeys.publicKey,
    });
    const desktopSession = new E2EESession({
      sessionId: 'sess_e2e_1',
      localRole: 'desktop',
      localDeviceId: 'dev_macbook_j',
      peerDeviceId: 'dev_iphone_j',
      localPrivateKey: desktopE2eeKeys.privateKey,
      peerPublicKey: mobileE2eeKeys.publicKey,
    });

    const secretCommand = 'python merge_quotes.py --secret-client=星辰精密制造有限公司';
    const approvalReq: ApprovalRequestedPayload = {
      approvalRequestId: 'apr_101',
      taskId: 'task_quotes',
      kind: 'command',
      summary: '运行合并报价脚本',
      detail: secretCommand,
      cwdDisplay: '~/采购分析',
    };
    desktopClient.send(
      desktopSession.sealMessage({
        kind: 'event',
        method: 'approval.requested',
        params: approvalReq,
      }),
    );

    const encApproval = await mobileClient.waitFor((f) => f.type === 'relay.envelope');
    if (encApproval.type !== 'relay.envelope') throw new Error('expected envelope');
    expect(mobileSession.openMessage(encApproval)).toEqual({
      kind: 'event',
      method: 'approval.requested',
      params: approvalReq,
    });

    const approvalDecision: ApprovalDecidePayload = {
      approvalRequestId: 'apr_101',
      taskId: 'task_quotes',
      decision: 'allow_once',
      idempotencyKey: 'idem_apr_101',
    };
    mobileClient.send(
      mobileSession.sealMessage({
        kind: 'request',
        id: 'req_apr_101',
        method: 'approval.decide',
        params: approvalDecision,
      }),
    );

    const encDecision = await desktopClient.waitFor((f) => f.type === 'relay.envelope');
    if (encDecision.type !== 'relay.envelope') throw new Error('expected envelope');
    expect(desktopSession.openMessage(encDecision)).toEqual({
      kind: 'request',
      id: 'req_apr_101',
      method: 'approval.decide',
      params: approvalDecision,
    });

    // 模拟 72KB 单据照片分片加密透传
    const fakePhotoMarker = 'SECRET_INVOICE_NUMBER_24312000000012345678_SHANGHAI_HOTEL';
    const largeChunk = fakePhotoMarker.repeat(1300); // > 70KB
    const chunkPayload: UploadChunkPayload = {
      uploadId: 'up_1',
      chunkIndex: 0,
      dataB64: Buffer.from(largeChunk, 'utf8').toString('base64'),
    };
    mobileClient.send(
      mobileSession.sealMessage({
        kind: 'request',
        id: 'req_chunk_0',
        method: 'upload.chunk',
        params: chunkPayload,
      }),
    );

    const encChunk = await desktopClient.waitFor((f) => f.type === 'relay.envelope');
    if (encChunk.type !== 'relay.envelope') throw new Error('expected envelope');
    const openedChunk = desktopSession.openMessage(encChunk);
    expect(openedChunk).toEqual({
      kind: 'request',
      id: 'req_chunk_0',
      method: 'upload.chunk',
      params: chunkPayload,
    });

    // 3. Q14 / K6 硬守卫：中继全量日志里绝对不能出现任何业务正文或密文原文
    const serializedLogs = mem.records.map((r) => formatJsonLine(r)).join('\n');
    expect(() =>
      assertNoLeak(serializedLogs, [
        secretCommand,
        '星辰精密制造有限公司',
        fakePhotoMarker,
        '运行合并报价脚本',
      ]),
    ).not.toThrow();

    // 健康检查只返回连接数
    const healthRes = await fetch(`${handle.url}/healthz`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true, connectedDevices: 2 });
  });

  it('enforces no offline queueing, cross-user isolation, anti-spoofing, and Q40 revocation', async () => {
    const jwtKeys = generateEs256KeyPair();
    const handle = await listenRelayServer({
      jwtVerify: { publicPem: jwtKeys.publicPem },
      internalRevokeSecret: 'sec_revoke_only',
    });
    handles.push(handle);

    const desktopToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_alice',
      deviceId: 'dev_alice_mac',
    });
    const mobileToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_alice',
      deviceId: 'dev_alice_ios',
    });
    const bobToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_bob',
      deviceId: 'dev_bob_android',
    });

    const aliceMobile = await connectClient(handle.wsUrl, mobileToken, 'mobile');
    clients.push(aliceMobile);

    // 1. 电脑离线时不排队，立刻回复 TARGET_OFFLINE
    aliceMobile.send({
      type: 'relay.envelope',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'f_offline',
      fromDeviceId: 'dev_alice_ios',
      toDeviceId: 'dev_alice_mac',
      sessionId: 'sess_x',
      seq: 1,
      nonceB64: 'AAAAAAAAAAAAAAAA',
      ciphertextB64: 'BBBBBBBBBBBBBBBBBBBBBB==',
    });
    const offlineErr = await aliceMobile.waitFor((f) => f.type === 'relay.error');
    expect(offlineErr).toEqual({
      type: 'relay.error',
      v: MOBILE_PROTOCOL_VERSION,
      code: 'TARGET_OFFLINE',
      frameId: 'f_offline',
      toDeviceId: 'dev_alice_mac',
    });

    // 桌面随后上线，确认离线帧没有被排队补发
    const aliceDesktop = await connectClient(handle.wsUrl, desktopToken, 'desktop');
    clients.push(aliceDesktop);
    await aliceDesktop.waitFor(
      (f) => f.type === 'relay.presence' && f.deviceId === 'dev_alice_ios',
    );
    expect(aliceDesktop.received.some((f) => f.type === 'relay.envelope')).toBe(false);

    // 2. 跨账号隔离：Bob 无法向 Alice 的在线电脑投递（返回 TARGET_OFFLINE 防枚举）
    const bobMobile = await connectClient(handle.wsUrl, bobToken, 'mobile');
    clients.push(bobMobile);
    bobMobile.send({
      type: 'relay.envelope',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'f_cross_user',
      fromDeviceId: 'dev_bob_android',
      toDeviceId: 'dev_alice_mac',
      sessionId: 'sess_evil',
      seq: 1,
      nonceB64: 'AAAAAAAAAAAAAAAA',
      ciphertextB64: 'BBBBBBBBBBBBBBBBBBBBBB==',
    });
    const crossErr = await bobMobile.waitFor((f) => f.type === 'relay.error');
    expect(crossErr).toEqual({
      type: 'relay.error',
      v: MOBILE_PROTOCOL_VERSION,
      code: 'TARGET_OFFLINE',
      frameId: 'f_cross_user',
      toDeviceId: 'dev_alice_mac',
    });

    // 3. 防冒充：伪造 fromDeviceId 直接返回 UNAUTHORIZED
    bobMobile.send({
      type: 'relay.envelope',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'f_spoof',
      fromDeviceId: 'dev_alice_ios',
      toDeviceId: 'dev_alice_mac',
      sessionId: 'sess_evil',
      seq: 2,
      nonceB64: 'AAAAAAAAAAAAAAAA',
      ciphertextB64: 'BBBBBBBBBBBBBBBBBBBBBB==',
    });
    const spoofErr = await bobMobile.waitFor((f) => f.type === 'relay.error');
    expect(spoofErr).toEqual({
      type: 'relay.error',
      v: MOBILE_PROTOCOL_VERSION,
      code: 'UNAUTHORIZED',
      frameId: 'f_spoof',
      toDeviceId: 'dev_alice_mac',
    });

    // 4. Q40 立即吊销：调用 /internal/revoke 立刻踢下线（4001）并阻止用旧 JWT 重连
    const closePromise = aliceMobile.waitForClose();
    const revokeRes = await fetch(`${handle.url}/internal/revoke`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer sec_revoke_only',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deviceId: 'dev_alice_ios' }),
    });
    expect(revokeRes.status).toBe(200);
    expect(await revokeRes.json()).toEqual({ ok: true, kicked: true });
    expect(await closePromise).toBe(RELAY_CLOSE_REVOKED);

    // 桌面收到下线广播
    const offlinePresence = await aliceDesktop.waitFor(
      (f) =>
        f.type === 'relay.presence' && f.deviceId === 'dev_alice_ios' && f.status === 'offline',
    );
    expect(offlinePresence.type).toBe('relay.presence');

    // 用未过期的旧 JWT 重连被拒绝
    await expect(connectClient(handle.wsUrl, mobileToken, 'mobile')).rejects.toThrow();
  });

  it('supports heartbeat, exponential auto-reconnect (stopping on 4001 revoke), and sanitized push notifications', async () => {
    const jwtKeys = generateEs256KeyPair();
    const dispatched: SanitizedPushPayload[] = [];

    const handle = await listenRelayServer({
      jwtVerify: { publicPem: jwtKeys.publicPem },
      internalRevokeSecret: 'sec_push_test',
      pushEnabled: true,
      pushDispatcher: async (_target, payload) => {
        dispatched.push(payload);
        return { delivered: true };
      },
    });
    handles.push(handle);

    const desktopToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_p15',
      deviceId: 'dev_mac_p15',
    });
    const mobileToken = makeToken(jwtKeys.privatePem, {
      sub: 'user_p15',
      deviceId: 'dev_ios_p15',
    });

    // 1. 手机注册 APNs 推送令牌，桌面触发带路径的提醒 -> 推送网关强力净化路径
    const regRes = await fetch(`${handle.url}/v1/push/register`, {
      method: 'POST',
      headers: { authorization: `Bearer ${mobileToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        platform: 'ios',
        provider: 'apns',
        pushToken: 'apns_token_1234567890',
      }),
    });
    expect(regRes.status).toBe(200);

    const notifyRes = await fetch(`${handle.url}/v1/push/notify`, {
      method: 'POST',
      headers: { authorization: `Bearer ${desktopToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        targetMobileDeviceId: 'dev_ios_p15',
        eventType: 'approval',
        displayTitle: '待确认 ~/财务/机密报价.xlsx\n下一行正文',
        taskId: 'task_p15',
      }),
    });
    expect(notifyRes.status).toBe(200);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.displayTitle).not.toContain('机密报价.xlsx');
    expect(dispatched[0]?.displayTitle).not.toContain('\n');
    expect(sanitizePushTitle('  ')).toBe('EvoWork 有一条新提醒');

    // 2. RelayWebSocketTransport 心跳与异常断线自动重连；收到 4001 吊销则停止重连
    let pongSeen = false;
    const states: string[] = [];
    const transport = new RelayWebSocketTransport({
      relayUrl: handle.wsUrl,
      deviceKind: 'mobile',
      getAccessToken: async () => mobileToken,
      autoReconnect: true,
      reconnectBaseMs: 30,
      reconnectMaxMs: 60,
      heartbeatIntervalMs: 40,
      heartbeatTimeoutMs: 500,
    });
    transport.onStateChange((s) => states.push(s));
    transport.onFrame((f) => {
      if (f.type === 'relay.pong') pongSeen = true;
    });

    await transport.connect();
    await new Promise((r) => setTimeout(r, 90));
    expect(pongSeen).toBe(true);

    // 吊销设备 -> 收到 4001 后停止重连，保持 disconnected 且注销 push 目标
    await fetch(`${handle.url}/internal/revoke`, {
      method: 'POST',
      headers: { authorization: 'Bearer sec_push_test', 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: 'dev_ios_p15' }),
    });
    await new Promise((r) => setTimeout(r, 120));
    expect(transport.state).toBe('disconnected');
    expect(handle.pushGateway.getTarget('dev_ios_p15')).toBeUndefined();
    await transport.disconnect();
  });
});

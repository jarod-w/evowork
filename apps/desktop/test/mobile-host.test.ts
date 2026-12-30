// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import { generateEs256KeyPair, signAccessToken, type AccessClaims } from '@evowork/account';
import {
  computePublicKeyFingerprint,
  E2EESession,
  fromBase64,
  MOBILE_PROTOCOL_VERSION,
  nodeCryptoProvider,
  parsePairingUri,
  RelayWebSocketTransport,
  toBase64,
  type ApprovalDecidePayload,
  type ApprovalRequestedPayload,
  type DesktopCapabilitiesPayload,
  type MobileRpcEvent,
  type MobileRpcMessage,
  type MobileRpcRequest,
  type MobileRpcResponse,
  type RelayWireFrame,
} from '@evowork/mobile-protocol';
import { listenRelayServer, type RelayServerHandle } from '@evowork/relay';

import type { AccountVault } from '../src/main/account.js';
import {
  createDesktopMobileHost,
  type DesktopMobileBridge,
  type DesktopMobileHost,
  type PendingPairingRequest,
} from '../src/main/mobile-host.js';

function createMemoryVault(writable = true): AccountVault {
  const map = new Map<string, string>();
  return {
    get: (name) => map.get(name),
    set: (name, value) => {
      if (!writable) return false;
      map.set(name, value);
      return true;
    },
    remove: (name) => map.delete(name),
  };
}

function makeJwt(privatePem: string, sub: string, deviceId: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const claims: AccessClaims = {
    sub,
    tenant: 'tenant_acme',
    deviceId,
    aud: 'evowork-enterprise',
    position: 'general',
    data_scope: 'self',
    scope: 'gateway',
    quotaClass: 'default',
    role: 'member',
    iat: nowSec - 5,
    exp: nowSec + 900,
  };
  return signAccessToken(privatePem, claims);
}

function createFrameQueue(transport: RelayWebSocketTransport) {
  const queue: RelayWireFrame[] = [];
  const waiters: {
    predicate: (f: RelayWireFrame) => boolean;
    resolve: (f: RelayWireFrame) => void;
  }[] = [];

  transport.onFrame((frame) => {
    for (let i = 0; i < waiters.length; i += 1) {
      if (waiters[i]!.predicate(frame)) {
        const w = waiters.splice(i, 1)[0]!;
        w.resolve(frame);
        return;
      }
    }
    queue.push(frame);
  });

  return {
    waitFor(predicate: (f: RelayWireFrame) => boolean, timeoutMs = 3000): Promise<RelayWireFrame> {
      const idx = queue.findIndex(predicate);
      if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]!);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for frame')), timeoutMs);
        waiters.push({
          predicate,
          resolve: (f) => {
            clearTimeout(timer);
            resolve(f);
          },
        });
      });
    },
  };
}

describe('DesktopMobileHost', () => {
  const relays: RelayServerHandle[] = [];
  const hosts: DesktopMobileHost[] = [];
  const transports: RelayWebSocketTransport[] = [];

  afterEach(async () => {
    for (const t of transports.splice(0)) await t.disconnect();
    for (const h of hosts.splice(0)) await h.dispose();
    for (const r of relays.splice(0)) await r.close();
  });

  function makeBridge(): DesktopMobileBridge & {
    startTaskSpy: ReturnType<typeof vi.fn>;
    decideApprovalSpy: ReturnType<typeof vi.fn>;
  } {
    const startTaskSpy = vi.fn(async () => ({ taskId: 'task_new_1' }));
    const decideApprovalSpy = vi.fn(async () => ({ outcome: 'allow_once' as const }));
    return {
      startTaskSpy,
      decideApprovalSpy,
      getCapabilities: async () => ({
        visionSupported: true,
        blockImages: false,
        recognitionRoute: 'vision',
        availableForms: [],
        projects: [{ id: 'proj_1', name: '采购分析' }],
      }),
      listTasks: async () => [
        {
          id: 'task_quotes',
          title: '整理 Q4 供应商报价对比表',
          status: 'waiting_approval',
          projectName: '采购分析',
          updatedAt: 1_766_400_000_000,
        },
      ],
      startTask: startTaskSpy,
      followupTask: async () => undefined,
      interruptTask: async () => undefined,
      decideApproval: decideApprovalSpy,
    };
  }

  it('enforces K6 zero-outbound when no mobile is paired and rejects pairing without keyring', async () => {
    const jwtKeys = generateEs256KeyPair();
    const relay = await listenRelayServer({ jwtVerify: { publicPem: jwtKeys.publicPem } });
    relays.push(relay);

    const host = createDesktopMobileHost({
      desktopDeviceId: 'dev_mac_1',
      desktopName: 'MacBook-Pro-J',
      relayUrl: relay.wsUrl,
      vault: createMemoryVault(false),
      getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_mac_1'),
      bridge: makeBridge(),
    });
    hosts.push(host);

    // 未绑定任何手机：connectIfPaired 零出网
    expect(await host.connectIfPaired()).toBe(false);
    expect(host.transportState).toBe('disconnected');
    expect(relay.hub.connectedCount).toBe(0);

    // 密钥库不可用：拒绝生成配对二维码
    expect(await host.startPairing()).toEqual({ ok: false, reason: 'KEYRING_UNAVAILABLE' });
    expect(relay.hub.connectedCount).toBe(0);
  });

  it('completes QR pairing, E2EE RPC, M-Q7 approval guard, idempotency, and disconnects on revoke', async () => {
    const jwtKeys = generateEs256KeyPair();
    const relay = await listenRelayServer({ jwtVerify: { publicPem: jwtKeys.publicPem } });
    relays.push(relay);

    const bridge = makeBridge();
    const pairingRequests: PendingPairingRequest[] = [];
    let resolvePairingArrival: ((req: PendingPairingRequest) => void) | undefined;
    const pairingArrival = new Promise<PendingPairingRequest>((resolve) => {
      resolvePairingArrival = resolve;
    });

    const host = createDesktopMobileHost({
      desktopDeviceId: 'dev_mac_1',
      desktopName: 'MacBook-Pro-J',
      relayUrl: relay.wsUrl,
      vault: createMemoryVault(true),
      getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_mac_1'),
      bridge,
      onPairingRequest: (req) => {
        pairingRequests.push(req);
        resolvePairingArrival?.(req);
      },
    });
    hosts.push(host);

    // 1. 桌面生成一次性配对二维码并连上中继
    const started = await host.startPairing();
    expect(started.ok).toBe(true);
    if (!started.ok) return;

    // 2. 手机扫码并发送 relay.pair
    const parsedQr = parsePairingUri(started.qrUri);
    expect(parsedQr.ok).toBe(true);
    if (!parsedQr.ok) return;

    const mobileTransport = new RelayWebSocketTransport({
      relayUrl: parsedQr.payload.relayUrl,
      deviceKind: 'mobile',
      getAccessToken: () => makeJwt(jwtKeys.privatePem, 'user_jarod', 'dev_iphone_1'),
    });
    transports.push(mobileTransport);
    const mobileFrames = createFrameQueue(mobileTransport);
    await mobileTransport.connect();

    const mobileKeys = nodeCryptoProvider.generateX25519KeyPair();
    mobileTransport.send({
      type: 'relay.pair',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: 'pair_req_1',
      fromDeviceId: 'dev_iphone_1',
      toDeviceId: parsedQr.payload.desktopDeviceId,
      pairingNonce: parsedQr.payload.pairingNonce,
      mobilePubKeyB64: toBase64(mobileKeys.publicKey),
      mobileFingerprint: computePublicKeyFingerprint(mobileKeys.publicKey),
      mobilePlatform: 'ios',
    });

    const arrived = await pairingArrival;
    expect(arrived.mobileDeviceId).toBe('dev_iphone_1');
    expect(pairingRequests).toHaveLength(1);

    // 桌面确认配对
    expect(await host.confirmPairing(arrived.pairingNonce, true)).toBe(true);
    expect(host.listPairedDevices()).toHaveLength(1);

    const ack = await mobileFrames.waitFor((f) => f.type === 'relay.pair.ack');
    expect(ack.type === 'relay.pair.ack' && ack.accepted).toBe(true);

    // 3. 建立 E2EE 会话并调用 mobile.hello / tasks.list / task.start / approval.decide
    const mobileSession = new E2EESession({
      sessionId: 'sess_desktop_host_1',
      localRole: 'mobile',
      localDeviceId: 'dev_iphone_1',
      peerDeviceId: 'dev_mac_1',
      localPrivateKey: mobileKeys.privateKey,
      peerPublicKey: fromBase64(parsedQr.payload.desktopPubKeyB64),
    });

    async function callRpc<T>(req: MobileRpcRequest): Promise<MobileRpcResponse<T>> {
      mobileTransport.send(mobileSession.sealMessage(req));
      const env = await mobileFrames.waitFor((f) => f.type === 'relay.envelope');
      if (env.type !== 'relay.envelope') throw new Error('expected envelope');
      return mobileSession.openMessage(env) as MobileRpcResponse<T>;
    }

    const helloRes = await callRpc<DesktopCapabilitiesPayload>({
      kind: 'request',
      id: 'r_hello',
      method: 'mobile.hello',
      params: { protocolVersion: MOBILE_PROTOCOL_VERSION, appVersion: '0.1.0', platform: 'ios' },
    });
    expect(helloRes.ok).toBe(true);
    expect(helloRes.result?.desktopName).toBe('MacBook-Pro-J');
    expect(helloRes.result?.recognitionRoute).toBe('vision');

    // M-Q7 守卫：手机试图传非法权限档（full-access）被拒绝
    const forbiddenStart = await callRpc({
      kind: 'request',
      id: 'r_bad_policy',
      method: 'task.start',
      params: {
        prompt: '删除旧文件',
        approvalPolicy: 'full-access',
      },
    });
    expect(forbiddenStart.ok).toBe(false);
    expect(forbiddenStart.errorCode).toBe('APPROVAL_POLICY_FORBIDDEN');
    expect(bridge.startTaskSpy).not.toHaveBeenCalled();

    // 合法的 ask 档位放行
    const okStart = await callRpc<{ taskId: string }>({
      kind: 'request',
      id: 'r_ok_start',
      method: 'task.start',
      params: { prompt: '整理采购报价', approvalPolicy: 'ask' },
    });
    expect(okStart.ok).toBe(true);
    expect(okStart.result?.taskId).toBe('task_new_1');

    // 4. 桌面下发审批卡 → 手机批准（带幂等键去重）→ 桌面同步终态
    const approvalCard: ApprovalRequestedPayload = {
      approvalRequestId: 'apr_55',
      taskId: 'task_new_1',
      kind: 'command',
      summary: '运行报价合并脚本',
      detail: 'python merge_quotes.py --out 报价对比.xlsx',
      cwdDisplay: '~/采购分析',
    };
    host.notifyApprovalRequested(approvalCard);

    const encEvent = await mobileFrames.waitFor((f) => f.type === 'relay.envelope');
    if (encEvent.type !== 'relay.envelope') throw new Error('expected envelope');
    const openedEvent = mobileSession.openMessage(encEvent) as MobileRpcEvent;
    expect(openedEvent.method).toBe('approval.requested');
    expect(openedEvent.params).toEqual(approvalCard);

    const decision: ApprovalDecidePayload = {
      approvalRequestId: 'apr_55',
      taskId: 'task_new_1',
      decision: 'allow_once',
      idempotencyKey: 'idem_55',
    };
    const dec1 = await callRpc<{ outcome: string; deduplicated: boolean }>({
      kind: 'request',
      id: 'r_apr_1',
      method: 'approval.decide',
      params: decision,
    });
    const dec2 = await callRpc<{ outcome: string; deduplicated: boolean }>({
      kind: 'request',
      id: 'r_apr_2',
      method: 'approval.decide',
      params: decision,
    });
    expect(dec1.result).toEqual({ outcome: 'allow_once', deduplicated: false });
    expect(dec2.result).toEqual({ outcome: 'allow_once', deduplicated: true });
    expect(bridge.decideApprovalSpy).toHaveBeenCalledTimes(1);

    // 桌面处理后向手机广播终态
    host.notifyApprovalResolved({
      approvalRequestId: 'apr_55',
      taskId: 'task_new_1',
      outcome: 'resolved_on_desktop',
    });
    const encResolved = await mobileFrames.waitFor((f) => f.type === 'relay.envelope');
    if (encResolved.type !== 'relay.envelope') throw new Error('expected envelope');
    const openedResolved: MobileRpcMessage = mobileSession.openMessage(encResolved);
    expect(openedResolved).toEqual({
      kind: 'event',
      method: 'approval.resolved',
      params: {
        approvalRequestId: 'apr_55',
        taskId: 'task_new_1',
        outcome: 'resolved_on_desktop',
      },
    });

    // 5. 吊销最后一台绑定手机：桌面自动断开中继（恢复 K6 零出网）
    expect(await host.revokePairedMobile('dev_iphone_1')).toBe(true);
    expect(host.listPairedDevices()).toHaveLength(0);
    expect(host.transportState).toBe('disconnected');
  });
});

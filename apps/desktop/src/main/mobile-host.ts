/**
 * 桌面端手机伴侣宿主（28 篇 §2–§7 / D13 / M-Q1–M-Q7）。
 *
 * 三条硬约束：
 *   1. **K6 默认零出网**：未绑定任何手机且未处于「生成配对二维码」期间时，绝不向中继发起连接。
 *   2. **密钥不出主进程**：桌面 X25519 长期私钥与受信任手机公钥列表存在 `AccountVault`（Electron `safeStorage`），
 *      绝不暴露给渲染进程或上传云端；钥匙串不可用时拒绝开启配对。
 *   3. **手机端审批硬边界（M-Q7）**：只接受 `approvalPolicy = 'ask'` 的任务发起与 `allow_once | deny` 的审批决定，
 *      带幂等键去重，桌面端已处理或任务中断时主动向手机下发 `approval.resolved`。
 */
import type { Logger } from '@evowork/logging';
import {
  computePublicKeyFingerprint,
  createPairingPayload,
  DEFAULT_PAIRING_TTL_MS,
  E2EESession,
  encodePairingUri,
  fromBase64,
  MOBILE_PROTOCOL_VERSION,
  nodeCryptoProvider,
  RelayWebSocketTransport,
  toBase64,
  type ApprovalDecidePayload,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type ArtifactPreviewPayload,
  type ArtifactPreviewResult,
  type ArtifactShareResult,
  type AutomationSummaryView,
  type CryptoProvider,
  type DesktopCapabilitiesPayload,
  type FormCropPayload,
  type FormCropResult,
  type FormExtractPayload,
  type FormExtractResult,
  type FormSubmitPayload,
  type FormSubmitResult,
  type InboxActPayload,
  type InboxItemView,
  type MobileHelloPayload,
  type MobileRpcEvent,
  type MobileRpcMessage,
  type MobileRpcRequest,
  type MobileRpcResponse,
  type MobileTaskSummaryView,
  type MobileTransport,
  type PairingQrPayload,
  type RelayEnvelopeFrame,
  type RelayPairFrame,
  type RelayWireFrame,
  type TaskDetailView,
  type TaskStartPayload,
  type TransportState,
  type UploadChunkPayload,
  type UploadChunkResult,
  type UploadInitPayload,
  type UploadInitResult,
  type UsageSummaryView,
  type WebSocketFactory,
} from '@evowork/mobile-protocol';

import type { AccountVault } from './account.js';

export const MOBILE_E2EE_PRIV_SECRET = 'EVOWORK_MOBILE_E2EE_PRIVATE_KEY';
export const MOBILE_E2EE_PUB_SECRET = 'EVOWORK_MOBILE_E2EE_PUBLIC_KEY';
export const MOBILE_TRUSTED_DEVICES_SECRET = 'EVOWORK_MOBILE_TRUSTED_DEVICES';

export interface TrustedMobileDevice {
  readonly deviceId: string;
  readonly publicKeyB64: string;
  readonly fingerprint: string;
  readonly platform: 'ios' | 'android';
  readonly pairedAt: number;
}

export interface PendingPairingRequest {
  readonly pairingNonce: string;
  readonly mobileDeviceId: string;
  readonly mobilePubKeyB64: string;
  readonly mobileFingerprint: string;
  readonly mobilePlatform: 'ios' | 'android';
  readonly receivedAt: number;
}

export type MobileTaskSummary = MobileTaskSummaryView;

export interface DesktopMobileBridge {
  getCapabilities(): Promise<Omit<DesktopCapabilitiesPayload, 'protocolVersion' | 'desktopName'>>;
  listTasks(): Promise<readonly MobileTaskSummary[]>;
  getTaskDetail?(taskId: string): Promise<Omit<TaskDetailView, 'desktopName'> | undefined>;
  startTask(payload: TaskStartPayload): Promise<{ readonly taskId: string }>;
  followupTask(payload: { readonly taskId: string; readonly prompt: string }): Promise<void>;
  interruptTask(payload: { readonly taskId: string }): Promise<void>;
  decideApproval(
    payload: ApprovalDecidePayload,
  ): Promise<{ readonly outcome: ApprovalResolvedPayload['outcome'] }>;
  listInbox?(): Promise<readonly InboxItemView[]>;
  actInbox?(payload: InboxActPayload): Promise<{ readonly ok: boolean }>;
  listAutomations?(): Promise<readonly AutomationSummaryView[]>;
  toggleAutomation?(payload: {
    readonly automationId: string;
    readonly enabled: boolean;
  }): Promise<{ readonly enabled: boolean }>;
  readUsage?(): Promise<UsageSummaryView>;
  // Phase 2: 拍照填表与产物只读预览
  initUpload?(payload: UploadInitPayload): Promise<UploadInitResult> | UploadInitResult;
  appendUploadChunk?(payload: UploadChunkPayload): Promise<UploadChunkResult> | UploadChunkResult;
  extractForm?(payload: FormExtractPayload): Promise<FormExtractResult>;
  getFieldCrop?(payload: FormCropPayload): Promise<FormCropResult>;
  submitForm?(payload: FormSubmitPayload): Promise<FormSubmitResult>;
  previewArtifact?(payload: ArtifactPreviewPayload): Promise<ArtifactPreviewResult>;
  shareArtifact?(artifactId: string): Promise<ArtifactShareResult>;
  openArtifactOnDesktop?(artifactId: string): Promise<{ readonly ok: boolean }>;
}

export interface DesktopMobileHostOptions {
  readonly desktopDeviceId: string;
  readonly desktopName: string;
  readonly relayUrl: string;
  readonly vault: AccountVault;
  readonly getAccessToken: () => string | undefined;
  readonly bridge: DesktopMobileBridge;
  readonly onPairingRequest?: ((req: PendingPairingRequest) => void) | undefined;
  readonly onStateChange?: ((state: TransportState) => void) | undefined;
  readonly createWebSocket?: WebSocketFactory | undefined;
  readonly transport?: MobileTransport | undefined;
  readonly autoReconnect?: boolean | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly crypto?: CryptoProvider | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly logger?: Logger | undefined;
}

export interface StartPairingResult {
  readonly ok: true;
  readonly qrUri: string;
  readonly payload: PairingQrPayload;
}

export interface StartPairingFailure {
  readonly ok: false;
  readonly reason: 'KEYRING_UNAVAILABLE' | 'NOT_SIGNED_IN' | 'CONNECT_FAILED';
}

export interface DesktopMobileStatusSnapshot {
  readonly transportState: TransportState;
  readonly pairedDevices: readonly TrustedMobileDevice[];
  readonly pendingPairing?: PendingPairingRequest | undefined;
}

export interface DesktopMobileHost {
  readonly transportState: TransportState;
  listPairedDevices(): readonly TrustedMobileDevice[];
  getStatus(): DesktopMobileStatusSnapshot;
  /** 若已有绑定手机则连接中继；无绑定手机时零出网直接返回 false（K6）。 */
  connectIfPaired(): Promise<boolean>;
  /** 打开一次性扫码配对窗口（120s），并按需建立中继连接。 */
  startPairing(ttlMs?: number): Promise<StartPairingResult | StartPairingFailure>;
  /** 桌面用户确认或拒绝手机发来的配对请求。 */
  confirmPairing(pairingNonce: string, accept: boolean): Promise<boolean>;
  /** 吊销某台已绑定手机：清白名单、断会话；若已无任何绑定手机则主动断中继。 */
  revokePairedMobile(mobileDeviceId: string): Promise<boolean>;
  /** 向所有在线已绑定手机推送待确认审批卡（E2EE）。 */
  notifyApprovalRequested(payload: ApprovalRequestedPayload): void;
  /** 向所有在线已绑定手机同步审批终态（例如已在桌面处理或超时）。 */
  notifyApprovalResolved(payload: ApprovalResolvedPayload): void;
  dispose(enterprise?: boolean): Promise<void>;
}

interface ActivePairingWindow {
  readonly payload: PairingQrPayload;
  pendingRequest?: PendingPairingRequest | undefined;
}

export function createDesktopMobileHost(options: DesktopMobileHostOptions): DesktopMobileHost {
  const crypto = options.crypto ?? nodeCryptoProvider;
  const nowMs = options.nowMs ?? (() => Date.now());
  const transport: MobileTransport =
    options.transport ??
    new RelayWebSocketTransport({
      relayUrl: options.relayUrl,
      deviceKind: 'desktop',
      getAccessToken: options.getAccessToken,
      createWebSocket: options.createWebSocket,
      autoReconnect: options.autoReconnect,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
    });

  let activePairing: ActivePairingWindow | null = null;
  const sessions = new Map<string, E2EESession>();
  const onlineMobiles = new Set<string>();
  const handledIdempotencyKeys = new Map<string, ApprovalResolvedPayload['outcome']>();

  const loadKeyPair = (): { publicKey: Uint8Array; privateKey: Uint8Array } | undefined => {
    const privB64 = options.vault.get(MOBILE_E2EE_PRIV_SECRET);
    const pubB64 = options.vault.get(MOBILE_E2EE_PUB_SECRET);
    if (privB64 && pubB64) {
      try {
        const privateKey = fromBase64(privB64);
        const publicKey = fromBase64(pubB64);
        if (privateKey.length === 32 && publicKey.length === 32) {
          return { publicKey, privateKey };
        }
      } catch {
        // 损坏时重新生成
      }
    }
    const fresh = crypto.generateX25519KeyPair();
    const okPriv = options.vault.set(MOBILE_E2EE_PRIV_SECRET, toBase64(fresh.privateKey));
    const okPub = options.vault.set(MOBILE_E2EE_PUB_SECRET, toBase64(fresh.publicKey));
    if (!okPriv || !okPub) return undefined;
    return fresh;
  };

  const loadTrustedDevices = (): TrustedMobileDevice[] => {
    const raw = options.vault.get(MOBILE_TRUSTED_DEVICES_SECRET);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (d): d is TrustedMobileDevice =>
          d !== null &&
          typeof d === 'object' &&
          typeof (d as TrustedMobileDevice).deviceId === 'string' &&
          typeof (d as TrustedMobileDevice).publicKeyB64 === 'string' &&
          typeof (d as TrustedMobileDevice).fingerprint === 'string' &&
          ((d as TrustedMobileDevice).platform === 'ios' ||
            (d as TrustedMobileDevice).platform === 'android'),
      );
    } catch {
      return [];
    }
  };

  const saveTrustedDevices = (list: readonly TrustedMobileDevice[]): boolean => {
    if (list.length === 0) {
      options.vault.remove(MOBILE_TRUSTED_DEVICES_SECRET);
      return true;
    }
    return options.vault.set(MOBILE_TRUSTED_DEVICES_SECRET, JSON.stringify(list));
  };

  const findTrusted = (mobileDeviceId: string): TrustedMobileDevice | undefined =>
    loadTrustedDevices().find((d) => d.deviceId === mobileDeviceId);

  const getOrCreateSession = (
    mobileDeviceId: string,
    sessionId: string,
  ): E2EESession | undefined => {
    const trusted = findTrusted(mobileDeviceId);
    if (!trusted) return undefined;
    const existing = sessions.get(mobileDeviceId);
    if (existing && existing.sessionId === sessionId) return existing;

    const keys = loadKeyPair();
    if (!keys) return undefined;
    const created = new E2EESession({
      sessionId,
      localRole: 'desktop',
      localDeviceId: options.desktopDeviceId,
      peerDeviceId: mobileDeviceId,
      localPrivateKey: keys.privateKey,
      peerPublicKey: fromBase64(trusted.publicKeyB64),
      crypto,
    });
    sessions.set(mobileDeviceId, created);
    return created;
  };

  const handlePairFrame = (frame: RelayPairFrame): void => {
    const win = activePairing;
    if (!win || frame.pairingNonce !== win.payload.pairingNonce) {
      transport.send({
        type: 'relay.pair.ack',
        v: MOBILE_PROTOCOL_VERSION,
        frameId: `ack_${frame.frameId}`,
        fromDeviceId: options.desktopDeviceId,
        toDeviceId: frame.fromDeviceId,
        pairingNonce: frame.pairingNonce,
        accepted: false,
        reasonCode: 'NONCE_MISMATCH',
      });
      return;
    }

    if (nowMs() > win.payload.expiresAt) {
      activePairing = null;
      transport.send({
        type: 'relay.pair.ack',
        v: MOBILE_PROTOCOL_VERSION,
        frameId: `ack_${frame.frameId}`,
        fromDeviceId: options.desktopDeviceId,
        toDeviceId: frame.fromDeviceId,
        pairingNonce: frame.pairingNonce,
        accepted: false,
        reasonCode: 'EXPIRED',
      });
      if (loadTrustedDevices().length === 0) void transport.disconnect();
      return;
    }

    // 校验手机公钥与指纹一致
    try {
      const pubBytes = fromBase64(frame.mobilePubKeyB64);
      if (computePublicKeyFingerprint(pubBytes, crypto) !== frame.mobileFingerprint) {
        transport.send({
          type: 'relay.pair.ack',
          v: MOBILE_PROTOCOL_VERSION,
          frameId: `ack_${frame.frameId}`,
          fromDeviceId: options.desktopDeviceId,
          toDeviceId: frame.fromDeviceId,
          pairingNonce: frame.pairingNonce,
          accepted: false,
          reasonCode: 'REJECTED',
        });
        return;
      }
    } catch {
      return;
    }

    const req: PendingPairingRequest = {
      pairingNonce: frame.pairingNonce,
      mobileDeviceId: frame.fromDeviceId,
      mobilePubKeyB64: frame.mobilePubKeyB64,
      mobileFingerprint: frame.mobileFingerprint,
      mobilePlatform: frame.mobilePlatform,
      receivedAt: nowMs(),
    };
    win.pendingRequest = req;
    options.onPairingRequest?.(req);
  };

  const sendRpcResponse = (session: E2EESession, response: MobileRpcResponse): void => {
    if (transport.state !== 'connected') return;
    transport.send(session.sealMessage(response));
  };

  const handleRpcRequest = async (session: E2EESession, req: MobileRpcRequest): Promise<void> => {
    try {
      switch (req.method) {
        case 'mobile.hello': {
          const hello = req.params as MobileHelloPayload | undefined;
          if (!hello || hello.protocolVersion !== MOBILE_PROTOCOL_VERSION) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'UNSUPPORTED_PROTOCOL_VERSION',
            });
            return;
          }
          const caps = await options.bridge.getCapabilities();
          const result: DesktopCapabilitiesPayload = {
            protocolVersion: MOBILE_PROTOCOL_VERSION,
            desktopName: options.desktopName,
            ...caps,
          };
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'tasks.list': {
          const tasks = await options.bridge.listTasks();
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: { tasks } });
          return;
        }
        case 'tasks.detail': {
          if (!options.bridge.getTaskDetail) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const params = req.params as { readonly taskId?: string } | undefined;
          if (!params?.taskId) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'INVALID_TASK_ID',
            });
            return;
          }
          const detail = await options.bridge.getTaskDetail(params.taskId);
          if (!detail) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'TASK_NOT_FOUND',
            });
            return;
          }
          const full: TaskDetailView = { ...detail, desktopName: options.desktopName };
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: full });
          return;
        }
        case 'task.start': {
          const params = req.params as TaskStartPayload;
          if (!params || typeof params.prompt !== 'string' || params.prompt.trim().length === 0) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'EMPTY_PROMPT',
              errorMessage: '请输入任务内容',
            });
            return;
          }
          // M-Q7 硬守卫：手机端严禁发起非 ask 档位
          if (params.approvalPolicy !== 'ask') {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'APPROVAL_POLICY_FORBIDDEN',
              errorMessage: '手机端只允许使用“请求批准”权限档位',
            });
            return;
          }
          const started = await options.bridge.startTask(params);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: started });
          return;
        }
        case 'task.followup': {
          const params = req.params as { readonly taskId: string; readonly prompt: string };
          await options.bridge.followupTask(params);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: {} });
          return;
        }
        case 'task.interrupt': {
          const params = req.params as { readonly taskId: string };
          await options.bridge.interruptTask(params);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: {} });
          return;
        }
        case 'approval.decide': {
          const params = req.params as ApprovalDecidePayload;
          if (
            !params ||
            (params.decision !== 'allow_once' && params.decision !== 'deny') ||
            typeof params.idempotencyKey !== 'string' ||
            params.idempotencyKey.length === 0
          ) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'INVALID_APPROVAL_DECISION',
              errorMessage: '手机端只支持“允许本次”或“拒绝”',
            });
            return;
          }
          const dedupeKey = `${params.approvalRequestId}:${params.idempotencyKey}`;
          const previousOutcome = handledIdempotencyKeys.get(dedupeKey);
          if (previousOutcome !== undefined) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: true,
              result: { outcome: previousOutcome, deduplicated: true },
            });
            return;
          }
          const decided = await options.bridge.decideApproval(params);
          handledIdempotencyKeys.set(dedupeKey, decided.outcome);
          sendRpcResponse(session, {
            kind: 'response',
            id: req.id,
            ok: true,
            result: { outcome: decided.outcome, deduplicated: false },
          });
          return;
        }
        case 'inbox.list': {
          const items = options.bridge.listInbox ? await options.bridge.listInbox() : [];
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: { items } });
          return;
        }
        case 'inbox.act': {
          if (!options.bridge.actInbox) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const params = req.params as InboxActPayload;
          const result = await options.bridge.actInbox(params);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'automations.list': {
          const automations = options.bridge.listAutomations
            ? await options.bridge.listAutomations()
            : [];
          sendRpcResponse(session, {
            kind: 'response',
            id: req.id,
            ok: true,
            result: { automations },
          });
          return;
        }
        case 'automation.toggle': {
          if (!options.bridge.toggleAutomation) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const params = req.params as {
            readonly automationId: string;
            readonly enabled: boolean;
          };
          const toggled = await options.bridge.toggleAutomation(params);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: toggled });
          return;
        }
        case 'usage.read': {
          if (!options.bridge.readUsage) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const usage = await options.bridge.readUsage();
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result: usage });
          return;
        }
        case 'upload.init': {
          if (!options.bridge.initUpload) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const result = await options.bridge.initUpload(req.params as UploadInitPayload);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'upload.chunk': {
          if (!options.bridge.appendUploadChunk) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const result = await options.bridge.appendUploadChunk(req.params as UploadChunkPayload);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'form.extract': {
          if (!options.bridge.extractForm) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const result = await options.bridge.extractForm(req.params as FormExtractPayload);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'form.crop': {
          if (!options.bridge.getFieldCrop) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const result = await options.bridge.getFieldCrop(req.params as FormCropPayload);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'form.submit': {
          if (!options.bridge.submitForm) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const result = await options.bridge.submitForm(req.params as FormSubmitPayload);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'artifact.preview': {
          if (!options.bridge.previewArtifact) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const result = await options.bridge.previewArtifact(req.params as ArtifactPreviewPayload);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'artifact.share': {
          if (!options.bridge.shareArtifact) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const params = req.params as { readonly artifactId: string };
          const result = await options.bridge.shareArtifact(params.artifactId);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        case 'artifact.openOnDesktop': {
          if (!options.bridge.openArtifactOnDesktop) {
            sendRpcResponse(session, {
              kind: 'response',
              id: req.id,
              ok: false,
              errorCode: 'NOT_SUPPORTED',
            });
            return;
          }
          const params = req.params as { readonly artifactId: string };
          const result = await options.bridge.openArtifactOnDesktop(params.artifactId);
          sendRpcResponse(session, { kind: 'response', id: req.id, ok: true, result });
          return;
        }
        default: {
          sendRpcResponse(session, {
            kind: 'response',
            id: req.id,
            ok: false,
            errorCode: 'METHOD_NOT_SUPPORTED',
          });
        }
      }
    } catch {
      sendRpcResponse(session, {
        kind: 'response',
        id: req.id,
        ok: false,
        errorCode: 'INTERNAL_ERROR',
      });
    }
  };

  const handleEnvelopeFrame = (frame: RelayEnvelopeFrame): void => {
    const session = getOrCreateSession(frame.fromDeviceId, frame.sessionId);
    if (!session) {
      // 未信任或已吊销的手机，静默丢弃
      options.logger?.warn('desktop.mobile.untrusted_envelope', { deviceId: frame.fromDeviceId });
      return;
    }
    let message: MobileRpcMessage;
    try {
      message = session.openMessage(frame);
    } catch {
      options.logger?.warn('desktop.mobile.e2ee_rejected', {
        deviceId: frame.fromDeviceId,
        sessionId: frame.sessionId,
      });
      return;
    }
    if (message.kind === 'request') {
      void handleRpcRequest(session, message);
    }
  };

  const broadcastEvent = (event: MobileRpcEvent): void => {
    if (transport.state !== 'connected') return;
    for (const [mobileId, session] of sessions.entries()) {
      if (!onlineMobiles.has(mobileId)) continue;
      if (!findTrusted(mobileId)) continue;
      transport.send(session.sealMessage(event));
    }
  };

  const offFrame = transport.onFrame((frame: RelayWireFrame) => {
    if (frame.type === 'relay.presence' && frame.deviceKind === 'mobile') {
      if (frame.status === 'online') onlineMobiles.add(frame.deviceId);
      else onlineMobiles.delete(frame.deviceId);
      return;
    }
    if (frame.type === 'relay.pair') {
      handlePairFrame(frame);
      return;
    }
    if (frame.type === 'relay.envelope') {
      handleEnvelopeFrame(frame);
    }
  });

  const offState = transport.onStateChange((state) => {
    options.onStateChange?.(state);
  });

  return {
    get transportState(): TransportState {
      return transport.state;
    },

    listPairedDevices(): readonly TrustedMobileDevice[] {
      return loadTrustedDevices();
    },

    getStatus(): DesktopMobileStatusSnapshot {
      return {
        transportState: transport.state,
        pairedDevices: loadTrustedDevices(),
        ...(activePairing?.pendingRequest ? { pendingPairing: activePairing.pendingRequest } : {}),
      };
    },

    async connectIfPaired(): Promise<boolean> {
      // K6 硬约束：未绑定任何手机时绝不出网
      if (loadTrustedDevices().length === 0) return false;
      if (!options.getAccessToken()) return false;
      await transport.connect();
      return true;
    },

    async startPairing(ttlMs = DEFAULT_PAIRING_TTL_MS) {
      if (!options.getAccessToken()) {
        return { ok: false, reason: 'NOT_SIGNED_IN' };
      }
      const keys = loadKeyPair();
      if (!keys) {
        return { ok: false, reason: 'KEYRING_UNAVAILABLE' };
      }
      const payload = createPairingPayload({
        relayUrl: options.relayUrl,
        desktopDeviceId: options.desktopDeviceId,
        desktopName: options.desktopName,
        desktopPublicKey: keys.publicKey,
        nowMs: nowMs(),
        ttlMs,
        crypto,
      });
      activePairing = { payload };
      try {
        await transport.connect();
      } catch {
        activePairing = null;
        return { ok: false, reason: 'CONNECT_FAILED' };
      }
      return {
        ok: true,
        qrUri: encodePairingUri(payload),
        payload,
      };
    },

    async confirmPairing(pairingNonce: string, accept: boolean): Promise<boolean> {
      const win = activePairing;
      const req = win?.pendingRequest;
      if (!win || !req || win.payload.pairingNonce !== pairingNonce) return false;

      activePairing = null;

      if (!accept || nowMs() > win.payload.expiresAt) {
        if (transport.state === 'connected') {
          transport.send({
            type: 'relay.pair.ack',
            v: MOBILE_PROTOCOL_VERSION,
            frameId: `ack_${pairingNonce}`,
            fromDeviceId: options.desktopDeviceId,
            toDeviceId: req.mobileDeviceId,
            pairingNonce,
            accepted: false,
            reasonCode: accept ? 'EXPIRED' : 'REJECTED',
          });
        }
        if (loadTrustedDevices().length === 0) await transport.disconnect();
        return false;
      }

      const existing = loadTrustedDevices().filter((d) => d.deviceId !== req.mobileDeviceId);
      const next: TrustedMobileDevice = {
        deviceId: req.mobileDeviceId,
        publicKeyB64: req.mobilePubKeyB64,
        fingerprint: req.mobileFingerprint,
        platform: req.mobilePlatform,
        pairedAt: nowMs(),
      };
      if (!saveTrustedDevices([...existing, next])) {
        return false;
      }
      onlineMobiles.add(req.mobileDeviceId);

      if (transport.state === 'connected') {
        transport.send({
          type: 'relay.pair.ack',
          v: MOBILE_PROTOCOL_VERSION,
          frameId: `ack_${pairingNonce}`,
          fromDeviceId: options.desktopDeviceId,
          toDeviceId: req.mobileDeviceId,
          pairingNonce,
          accepted: true,
          desktopPubKeyB64: win.payload.desktopPubKeyB64,
          desktopFingerprint: win.payload.desktopFingerprint,
        });
      }
      return true;
    },

    async revokePairedMobile(mobileDeviceId: string): Promise<boolean> {
      const current = loadTrustedDevices();
      const remaining = current.filter((d) => d.deviceId !== mobileDeviceId);
      if (remaining.length === current.length) return false;
      saveTrustedDevices(remaining);
      sessions.delete(mobileDeviceId);
      onlineMobiles.delete(mobileDeviceId);
      if (remaining.length === 0 && activePairing === null) {
        await transport.disconnect();
      }
      return true;
    },

    notifyApprovalRequested(payload: ApprovalRequestedPayload): void {
      broadcastEvent({ kind: 'event', method: 'approval.requested', params: payload });
    },

    notifyApprovalResolved(payload: ApprovalResolvedPayload): void {
      broadcastEvent({ kind: 'event', method: 'approval.resolved', params: payload });
    },

    async dispose(enterprise?: boolean): Promise<void> {
      if (enterprise) broadcastEvent({ kind: 'event', method: 'desktop.enterprise', params: {} });
      offFrame();
      offState();
      activePairing = null;
      sessions.clear();
      onlineMobiles.clear();
      await transport.disconnect();
    },
  };
}

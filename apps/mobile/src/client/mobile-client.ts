/**
 * EvoWork 手机端核心客户端（运行于 React Native Hermes / Node 测试环境）。
 *
 * 硬约束：
 *   1. 仅从 `@evowork/mobile-protocol/client` 导入，零 `node:*` 与零 `Buffer` 依赖；
 *   2. 手机 X25519 私钥与已绑定桌面公钥持久化在 `SecureVaultAdapter`（Keychain / Keystore）；
 *   3. 发起任务硬编码 `approvalPolicy: 'ask'`（M-Q7），审批仅提供 `allow_once | deny` 并自动生成幂等键。
 */
import {
  bytesToHex,
  computePublicKeyFingerprint,
  E2EESession,
  fromBase64,
  MOBILE_PROTOCOL_VERSION,
  parsePairingUriCore,
  RelayWebSocketTransport,
  toBase64,
  validateExtractedForm,
  type ApprovalDecidePayload,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type ArtifactPreviewPayload,
  type ArtifactPreviewResult,
  type ArtifactShareResult,
  type AutomationSummaryView,
  type CryptoProvider,
  type DesktopCapabilitiesPayload,
  type ExtractedFormField,
  type FormCropPayload,
  type FormCropResult,
  type FormExtractPayload,
  type FormExtractResult,
  type FormSubmitPayload,
  type FormSubmitResult,
  type FormValidationResult,
  type InboxActPayload,
  type InboxItemView,
  type MobileApprovalDecision,
  type MobileRpcEvent,
  type MobileRpcMessage,
  type MobileRpcRequest,
  type MobileRpcResponse,
  type MobileTaskSummaryView,
  type MobileTransport,
  type RelayPresenceFrame,
  type RelayWireFrame,
  type SkillFormTemplate,
  type TaskDetailView,
  type TransportState,
  type UploadChunkResult,
  type UploadInitPayload,
  type UploadInitResult,
  type UsageSummaryView,
  type WebSocketFactory,
} from '@evowork/mobile-protocol/client';

import type { MobilePlatform, SecureVaultAdapter } from '../native/contracts.js';

const MOBILE_PRIV_KEY = 'evowork.mobile.e2ee.priv';
const MOBILE_PUB_KEY = 'evowork.mobile.e2ee.pub';
const PAIRED_DESKTOPS_KEY = 'evowork.mobile.paired.desktops';

export interface PairedDesktop {
  readonly desktopDeviceId: string;
  readonly desktopName: string;
  readonly relayUrl: string;
  readonly desktopPubKeyB64: string;
  readonly desktopFingerprint: string;
  readonly pairedAt: number;
}

export interface MobileClientOptions {
  readonly mobileDeviceId: string;
  readonly platform: MobilePlatform;
  readonly appVersion: string;
  readonly crypto: CryptoProvider;
  readonly vault: SecureVaultAdapter;
  readonly getAccessToken: () => string | undefined | Promise<string | undefined>;
  readonly createWebSocket?: WebSocketFactory | undefined;
  readonly autoReconnect?: boolean | undefined;
  readonly heartbeatIntervalMs?: number | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly nowMs?: (() => number) | undefined;
}

export type PairWithQrResult =
  | { readonly ok: true; readonly desktop: PairedDesktop }
  | {
      readonly ok: false;
      readonly reason:
        | 'INVALID_SCHEME'
        | 'MALFORMED'
        | 'FINGERPRINT_MISMATCH'
        | 'EXPIRED'
        | 'REJECTED'
        | 'TIMEOUT';
    };

export class MobileClient {
  private readonly options: MobileClientOptions;
  private readonly nowMs: () => number;
  private transport: MobileTransport | null = null;
  private currentDesktopId: string | null = null;
  private session: E2EESession | null = null;
  private unsubFrame: (() => void) | null = null;
  private unsubState: (() => void) | null = null;

  private readonly pendingRpcs = new Map<
    string,
    {
      resolve: (res: MobileRpcResponse) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly pairAckWaiters = new Map<
    string,
    (frame: Extract<RelayWireFrame, { type: 'relay.pair.ack' }>) => void
  >();

  private readonly approvalReqListeners = new Set<(payload: ApprovalRequestedPayload) => void>();
  private readonly approvalResListeners = new Set<(payload: ApprovalResolvedPayload) => void>();
  private readonly enterpriseListeners = new Set<(id: string) => void>();
  onEnterprise(listener: (id: string) => void) {
    this.enterpriseListeners.add(listener);
    return () => this.enterpriseListeners.delete(listener);
  }
  private readonly presenceListeners = new Set<(frame: RelayPresenceFrame) => void>();
  private readonly stateListeners = new Set<(state: TransportState) => void>();

  constructor(options: MobileClientOptions) {
    this.options = options;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  get transportState(): TransportState {
    return this.transport?.state ?? 'disconnected';
  }

  get activeDesktopDeviceId(): string | null {
    return this.currentDesktopId;
  }

  onApprovalRequested(listener: (payload: ApprovalRequestedPayload) => void): () => void {
    this.approvalReqListeners.add(listener);
    return () => this.approvalReqListeners.delete(listener);
  }

  onApprovalResolved(listener: (payload: ApprovalResolvedPayload) => void): () => void {
    this.approvalResListeners.add(listener);
    return () => this.approvalResListeners.delete(listener);
  }

  onPresence(listener: (frame: RelayPresenceFrame) => void): () => void {
    this.presenceListeners.add(listener);
    return () => this.presenceListeners.delete(listener);
  }

  onStateChange(listener: (state: TransportState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  async listPairedDesktops(): Promise<readonly PairedDesktop[]> {
    const raw = await this.options.vault.getItem(PAIRED_DESKTOPS_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? (parsed as PairedDesktop[]) : [];
    } catch {
      return [];
    }
  }

  /**
   * 扫描桌面一次性二维码完成 E2EE 公钥配对并落入系统安全存储（Keychain / Keystore）。
   */
  async pairWithQrUri(qrUri: string, timeoutMs = 15_000): Promise<PairWithQrResult> {
    const parsed = parsePairingUriCore(qrUri, {
      nowMs: this.nowMs(),
      crypto: this.options.crypto,
    });
    if (!parsed.ok) return { ok: false, reason: parsed.reason };

    const keys = await this.ensureIdentityKeys();
    const fingerprint = computePublicKeyFingerprint(keys.publicKey, this.options.crypto);

    await this.connectTransport(parsed.payload.relayUrl);

    const ackPromise = new Promise<Extract<RelayWireFrame, { type: 'relay.pair.ack' }>>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          this.pairAckWaiters.delete(parsed.payload.pairingNonce);
          reject(new Error('PAIR_TIMEOUT'));
        }, timeoutMs);
        this.pairAckWaiters.set(parsed.payload.pairingNonce, (ack) => {
          clearTimeout(timer);
          resolve(ack);
        });
      },
    );

    this.transport!.send({
      type: 'relay.pair',
      v: MOBILE_PROTOCOL_VERSION,
      frameId: this.randomId('pair'),
      fromDeviceId: this.options.mobileDeviceId,
      toDeviceId: parsed.payload.desktopDeviceId,
      pairingNonce: parsed.payload.pairingNonce,
      mobilePubKeyB64: toBase64(keys.publicKey),
      mobileFingerprint: fingerprint,
      mobilePlatform: this.options.platform,
    });

    let ack: Extract<RelayWireFrame, { type: 'relay.pair.ack' }>;
    try {
      ack = await ackPromise;
    } catch {
      return { ok: false, reason: 'TIMEOUT' };
    }

    if (!ack.accepted) {
      return { ok: false, reason: ack.reasonCode === 'EXPIRED' ? 'EXPIRED' : 'REJECTED' };
    }

    const desktop: PairedDesktop = {
      desktopDeviceId: parsed.payload.desktopDeviceId,
      desktopName: parsed.payload.desktopName,
      relayUrl: parsed.payload.relayUrl,
      desktopPubKeyB64: parsed.payload.desktopPubKeyB64,
      desktopFingerprint: parsed.payload.desktopFingerprint,
      pairedAt: this.nowMs(),
    };

    const existing = (await this.listPairedDesktops()).filter(
      (d) => d.desktopDeviceId !== desktop.desktopDeviceId,
    );
    await this.options.vault.setItem(PAIRED_DESKTOPS_KEY, JSON.stringify([...existing, desktop]));

    this.currentDesktopId = desktop.desktopDeviceId;
    this.session = new E2EESession({
      sessionId: this.randomId('sess'),
      localRole: 'mobile',
      localDeviceId: this.options.mobileDeviceId,
      peerDeviceId: desktop.desktopDeviceId,
      localPrivateKey: keys.privateKey,
      peerPublicKey: fromBase64(desktop.desktopPubKeyB64),
      crypto: this.options.crypto,
    });

    return { ok: true, desktop };
  }

  async connectDesktop(desktopDeviceId: string): Promise<void> {
    const desktop = (await this.listPairedDesktops()).find(
      (d) => d.desktopDeviceId === desktopDeviceId,
    );
    if (!desktop) throw new Error('DESKTOP_NOT_PAIRED');

    const keys = await this.ensureIdentityKeys();
    await this.connectTransport(desktop.relayUrl);
    this.currentDesktopId = desktop.desktopDeviceId;
    this.session = new E2EESession({
      sessionId: this.randomId('sess'),
      localRole: 'mobile',
      localDeviceId: this.options.mobileDeviceId,
      peerDeviceId: desktop.desktopDeviceId,
      localPrivateKey: keys.privateKey,
      peerPublicKey: fromBase64(desktop.desktopPubKeyB64),
      crypto: this.options.crypto,
    });
  }

  async hello(): Promise<DesktopCapabilitiesPayload> {
    return this.request<DesktopCapabilitiesPayload>('mobile.hello', {
      protocolVersion: MOBILE_PROTOCOL_VERSION,
      appVersion: this.options.appVersion,
      platform: this.options.platform,
    });
  }

  async listTasks(): Promise<readonly MobileTaskSummaryView[]> {
    const res = await this.request<{ readonly tasks: readonly MobileTaskSummaryView[] }>(
      'tasks.list',
      {},
    );
    return res.tasks;
  }

  async getTaskDetail(taskId: string): Promise<TaskDetailView> {
    return this.request<TaskDetailView>('tasks.detail', { taskId });
  }

  async listInbox(): Promise<readonly InboxItemView[]> {
    const res = await this.request<{ readonly items: readonly InboxItemView[] }>('inbox.list', {});
    return res.items;
  }

  async actInbox(payload: InboxActPayload): Promise<{ readonly ok: boolean }> {
    return this.request<{ readonly ok: boolean }>('inbox.act', payload);
  }

  async listAutomations(): Promise<readonly AutomationSummaryView[]> {
    const res = await this.request<{ readonly automations: readonly AutomationSummaryView[] }>(
      'automations.list',
      {},
    );
    return res.automations;
  }

  async toggleAutomation(
    automationId: string,
    enabled: boolean,
  ): Promise<{ readonly enabled: boolean }> {
    return this.request<{ readonly enabled: boolean }>('automation.toggle', {
      automationId,
      enabled,
    });
  }

  async readUsage(): Promise<UsageSummaryView> {
    return this.request<UsageSummaryView>('usage.read', {});
  }

  /**
   * 加密分片上传单据照片到执行电脑（每片 48KB，自动计算 SHA-256 校验摘要，零 Buffer 依赖）。
   */
  async uploadPhoto(
    bytes: Uint8Array,
    meta: {
      readonly mimeType: UploadInitPayload['mimeType'];
      readonly addToLibrary: boolean;
      readonly captureOrder: number;
      readonly capturedAt?: string | undefined;
      readonly chunkSizeBytes?: number | undefined;
    },
  ): Promise<{ readonly uploadId: string; readonly sha256Hex: string }> {
    const chunkSize = meta.chunkSizeBytes ?? 48 * 1024;
    const totalChunks = Math.max(1, Math.ceil(bytes.length / chunkSize));
    const uploadId = this.randomId('up');
    const sha256Hex = bytesToHex(this.options.crypto.sha256(bytes));

    const initRes = await this.request<UploadInitResult>('upload.init', {
      uploadId,
      mimeType: meta.mimeType,
      totalBytes: bytes.length,
      totalChunks,
      sha256Hex,
      addToLibrary: meta.addToLibrary,
      captureOrder: meta.captureOrder,
      ...(meta.capturedAt ? { capturedAt: meta.capturedAt } : {}),
    });
    if (!initRes.accepted) throw new Error('UPLOAD_REJECTED');

    for (let i = 0; i < totalChunks; i += 1) {
      const slice = bytes.subarray(i * chunkSize, Math.min(bytes.length, (i + 1) * chunkSize));
      const chunkRes = await this.request<UploadChunkResult>('upload.chunk', {
        uploadId,
        chunkIndex: i,
        dataB64: toBase64(slice),
      });
      if (i === totalChunks - 1 && !chunkRes.completed) {
        throw new Error('UPLOAD_INCOMPLETE');
      }
    }

    return { uploadId, sha256Hex };
  }

  async extractForm(payload: FormExtractPayload): Promise<FormExtractResult> {
    return this.request<FormExtractResult>('form.extract', payload, 30_000);
  }

  async fetchFieldCrop(extractionId: string, fieldKey: string): Promise<FormCropResult> {
    const payload: FormCropPayload = { extractionId, fieldKey };
    return this.request<FormCropResult>('form.crop', payload);
  }

  async submitForm(
    payload: Omit<FormSubmitPayload, 'idempotencyKey'> & { readonly idempotencyKey?: string },
  ): Promise<FormSubmitResult> {
    return this.request<FormSubmitResult>('form.submit', {
      ...payload,
      idempotencyKey: payload.idempotencyKey ?? this.randomId('fsub'),
    });
  }

  async previewArtifact(
    artifactId: string,
    options?: { readonly page?: number; readonly maxRows?: number },
  ): Promise<ArtifactPreviewResult> {
    const payload: ArtifactPreviewPayload = {
      artifactId,
      ...(options?.page !== undefined ? { page: options.page } : {}),
      ...(options?.maxRows !== undefined ? { maxRows: options.maxRows } : {}),
    };
    return this.request<ArtifactPreviewResult>('artifact.preview', payload);
  }

  async shareArtifact(artifactId: string): Promise<ArtifactShareResult> {
    return this.request<ArtifactShareResult>('artifact.share', { artifactId });
  }

  async openArtifactOnDesktop(artifactId: string): Promise<{ readonly ok: boolean }> {
    return this.request<{ readonly ok: boolean }>('artifact.openOnDesktop', { artifactId });
  }

  /**
   * Phase 1.5：向中继推送网关上报本机推送令牌（iOS APNs / Android FCM 或国内厂商通道）。
   */
  async registerPushToken(
    relayWsUrl: string,
    provider: 'apns' | 'fcm' | 'huawei' | 'xiaomi' | 'oppo' | 'vivo',
    pushToken: string,
  ): Promise<boolean> {
    const token = await this.options.getAccessToken();
    if (!token) return false;
    let origin: string;
    try {
      const parsed = new URL(relayWsUrl);
      parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
      origin = parsed.origin;
    } catch {
      return false;
    }
    const res = await (this.options.fetchFn ?? fetch)(`${origin}/v1/push/register`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        platform: this.options.platform,
        provider,
        pushToken,
      }),
    });
    return res.ok;
  }

  /** M-Q7：强制以 `approvalPolicy: 'ask'` 发起任务。 */
  async startTask(
    prompt: string,
    options?: { readonly projectId?: string; readonly attachmentIds?: readonly string[] },
  ): Promise<{ readonly taskId: string }> {
    return this.request<{ readonly taskId: string }>('task.start', {
      prompt,
      approvalPolicy: 'ask',
      ...(options?.projectId !== undefined ? { projectId: options.projectId } : {}),
      ...(options?.attachmentIds !== undefined ? { attachmentIds: options.attachmentIds } : {}),
    });
  }

  async followupTask(taskId: string, prompt: string): Promise<void> {
    await this.request('task.followup', { taskId, prompt });
  }

  async interruptTask(taskId: string): Promise<void> {
    await this.request('task.interrupt', { taskId });
  }

  async decideApproval(
    approvalRequestId: string,
    taskId: string,
    decision: MobileApprovalDecision,
    idempotencyKey?: string,
  ): Promise<{
    readonly outcome: ApprovalResolvedPayload['outcome'];
    readonly deduplicated: boolean;
  }> {
    const payload: ApprovalDecidePayload = {
      approvalRequestId,
      taskId,
      decision,
      idempotencyKey: idempotencyKey ?? this.randomId('idem'),
    };
    return this.request('approval.decide', payload);
  }

  /** 复用共享包确定性表单本地校验（不发网络请求）。 */
  validateForm(
    template: SkillFormTemplate,
    fields: readonly ExtractedFormField[],
    nowDate?: Date,
  ): FormValidationResult {
    return validateExtractedForm(template, fields, nowDate);
  }

  async disconnect(): Promise<void> {
    for (const pending of this.pendingRpcs.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('MOBILE_CLIENT_DISCONNECTED'));
    }
    this.pendingRpcs.clear();
    this.pairAckWaiters.clear();
    this.session = null;
    this.currentDesktopId = null;
    this.unsubFrame?.();
    this.unsubState?.();
    this.unsubFrame = null;
    this.unsubState = null;
    const t = this.transport;
    this.transport = null;
    if (t) await t.disconnect();
  }

  private async request<T>(
    method: MobileRpcRequest['method'],
    params: unknown,
    timeoutMs = 10_000,
  ): Promise<T> {
    if (!this.transport || this.transport.state !== 'connected' || !this.session) {
      throw new Error('MOBILE_NOT_CONNECTED');
    }
    const id = this.randomId('req');
    const rpc: MobileRpcRequest = { kind: 'request', id, method, params };
    const responsePromise = new Promise<MobileRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(id);
        reject(new Error(`RPC_TIMEOUT:${method}`));
      }, timeoutMs);
      this.pendingRpcs.set(id, { resolve, reject, timer });
    });

    this.transport.send(this.session.sealMessage(rpc));
    const res = await responsePromise;
    if (!res.ok) {
      throw new Error(res.errorCode ?? 'RPC_FAILED');
    }
    return res.result as T;
  }

  private async ensureIdentityKeys(): Promise<{
    readonly publicKey: Uint8Array;
    readonly privateKey: Uint8Array;
  }> {
    const privB64 = await this.options.vault.getItem(MOBILE_PRIV_KEY);
    const pubB64 = await this.options.vault.getItem(MOBILE_PUB_KEY);
    if (privB64 && pubB64) {
      const privateKey = fromBase64(privB64);
      const publicKey = fromBase64(pubB64);
      if (privateKey.length === 32 && publicKey.length === 32) {
        return { publicKey, privateKey };
      }
    }
    const fresh = this.options.crypto.generateX25519KeyPair();
    await this.options.vault.setItem(MOBILE_PRIV_KEY, toBase64(fresh.privateKey));
    await this.options.vault.setItem(MOBILE_PUB_KEY, toBase64(fresh.publicKey));
    return fresh;
  }

  private async connectTransport(relayUrl: string): Promise<void> {
    if (this.transport) {
      await this.disconnect();
    }
    const next = new RelayWebSocketTransport({
      relayUrl,
      deviceKind: 'mobile',
      getAccessToken: this.options.getAccessToken,
      createWebSocket: this.options.createWebSocket,
      autoReconnect: this.options.autoReconnect,
      heartbeatIntervalMs: this.options.heartbeatIntervalMs,
    });
    this.transport = next;
    this.unsubState = next.onStateChange((state) => {
      for (const listener of this.stateListeners) listener(state);
    });
    this.unsubFrame = next.onFrame((frame) => this.handleIncomingFrame(frame));
    await next.connect();
  }

  private handleIncomingFrame(frame: RelayWireFrame): void {
    if (frame.type === 'relay.presence') {
      for (const listener of this.presenceListeners) listener(frame);
      return;
    }
    if (frame.type === 'relay.pair.ack') {
      const waiter = this.pairAckWaiters.get(frame.pairingNonce);
      if (waiter) {
        this.pairAckWaiters.delete(frame.pairingNonce);
        waiter(frame);
      }
      return;
    }
    if (frame.type === 'relay.envelope' && this.session) {
      let msg: MobileRpcMessage;
      try {
        msg = this.session.openMessage(frame);
      } catch {
        return;
      }
      if (msg.kind === 'response') {
        const pending = this.pendingRpcs.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          this.pendingRpcs.delete(msg.id);
          pending.resolve(msg);
        }
        return;
      }
      if (msg.kind === 'event') {
        if (msg.method === 'desktop.enterprise') {
          for (const listener of this.enterpriseListeners) listener(frame.fromDeviceId);
        } else this.handleRpcEvent(msg);
      }
    }
  }

  private handleRpcEvent(event: MobileRpcEvent): void {
    if (event.method === 'approval.requested') {
      const payload = event.params as ApprovalRequestedPayload;
      for (const listener of this.approvalReqListeners) listener(payload);
    } else if (event.method === 'approval.resolved') {
      const payload = event.params as ApprovalResolvedPayload;
      for (const listener of this.approvalResListeners) listener(payload);
    }
  }

  private randomId(prefix: string): string {
    return `${prefix}_${bytesToHex(this.options.crypto.randomBytes(8))}`;
  }
}

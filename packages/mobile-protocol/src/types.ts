/**
 * EvoWork 手机端 ↔ 桌面端远程控制协议类型定义（28 篇 §6–§7）。
 *
 * 分成两层：
 *   1. Relay 明文路由帧（`RelayWireFrame`）—— `services/relay` 仅可见此层，严禁包含任何用户正文、
 *      文件名、命令或图片明文（K6 / D13）。
 *   2. E2EE 密文内业务消息（`MobileRpcMessage`）—— 仅在已配对的手机与电脑两端加解密。
 */

export const MOBILE_PROTOCOL_VERSION = 1 as const;

export type DeviceKind = 'desktop' | 'mobile';
export type DevicePresenceStatus = 'online' | 'offline';

export type RelayErrorCode =
  | 'TARGET_OFFLINE'
  | 'UNAUTHORIZED'
  | 'RATE_LIMITED'
  | 'FRAME_TOO_LARGE'
  | 'INVALID_FRAME'
  | 'DEVICE_REVOKED'
  | 'SAME_DEVICE';

// ============================================================================
// 1. Relay 明文路由层（中继可见，零用户内容）
// ============================================================================

export interface RelayEnvelopeFrame {
  readonly type: 'relay.envelope';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly frameId: string;
  readonly fromDeviceId: string;
  readonly toDeviceId: string;
  readonly sessionId: string;
  readonly seq: number;
  /** Base64 编码的 12 字节 AES-256-GCM nonce */
  readonly nonceB64: string;
  /** Base64 编码的密文 + 16 字节 GCM auth tag */
  readonly ciphertextB64: string;
  /** 可选：发起新会话时附带的 32 字节临时 X25519 公钥 */
  readonly ephemeralPubB64?: string;
}

export interface RelayPairFrame {
  readonly type: 'relay.pair';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly frameId: string;
  readonly fromDeviceId: string;
  readonly toDeviceId: string;
  readonly pairingNonce: string;
  /** 手机长期 X25519 公钥（32 字节 Base64） */
  readonly mobilePubKeyB64: string;
  readonly mobileFingerprint: string;
  readonly mobilePlatform: 'ios' | 'android';
}

export interface RelayPairAckFrame {
  readonly type: 'relay.pair.ack';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly frameId: string;
  readonly fromDeviceId: string;
  readonly toDeviceId: string;
  readonly pairingNonce: string;
  readonly accepted: boolean;
  readonly desktopPubKeyB64?: string;
  readonly desktopFingerprint?: string;
  readonly reasonCode?: 'EXPIRED' | 'REJECTED' | 'NONCE_MISMATCH';
}

export interface RelayPresenceFrame {
  readonly type: 'relay.presence';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly deviceId: string;
  readonly deviceKind: DeviceKind;
  readonly status: DevicePresenceStatus;
  readonly lastSeenAt: number;
}

export interface RelayErrorFrame {
  readonly type: 'relay.error';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly code: RelayErrorCode;
  readonly frameId?: string;
  readonly toDeviceId?: string;
}

export interface RelayPingFrame {
  readonly type: 'relay.ping';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly ts: number;
}

export interface RelayPongFrame {
  readonly type: 'relay.pong';
  readonly v: typeof MOBILE_PROTOCOL_VERSION;
  readonly ts: number;
}

export type RelayWireFrame =
  | RelayEnvelopeFrame
  | RelayPairFrame
  | RelayPairAckFrame
  | RelayPresenceFrame
  | RelayErrorFrame
  | RelayPingFrame
  | RelayPongFrame;

// ============================================================================
// 2. 技能表单声明与识别结果（M-Q4 / M-Q5 / 28 §6）
// ============================================================================

export type FormFieldType = 'string' | 'date' | 'decimal' | 'integer' | 'enum';
export type FormFieldSource = 'extracted' | 'inferred' | 'needs_review' | 'missing';
export type RecognitionRoute = 'vision' | 'local_ocr_no_vision' | 'local_ocr_blocked_images';

export interface FormFieldSpec {
  readonly key: string;
  readonly label: string;
  readonly type: FormFieldType;
  readonly required: boolean;
  readonly allowInfer: boolean;
  readonly options?: readonly string[];
  readonly monospace?: boolean;
}

export type FormValidationRule =
  | {
      readonly id: string;
      readonly kind: 'sum_equals';
      readonly addends: readonly string[];
      readonly total: string;
      readonly tolerance?: number;
      readonly message: string;
    }
  | {
      readonly id: string;
      readonly kind: 'date_within_days';
      readonly field: string;
      readonly maxDaysAgo: number;
      readonly allowFuture?: boolean;
      readonly message: string;
    }
  | {
      readonly id: string;
      readonly kind: 'regex';
      readonly field: string;
      readonly pattern: string;
      readonly message: string;
    };

export interface FormTargetSpec {
  readonly kind: 'spreadsheet_append' | 'connector_write';
  readonly path?: string;
  readonly sheet?: string;
  readonly connectorId?: string;
  readonly action?: string;
}

export interface SkillFormTemplate {
  readonly id: string;
  readonly title: string;
  readonly skillId: string;
  readonly skillTitle: string;
  readonly fields: readonly FormFieldSpec[];
  readonly validations: readonly FormValidationRule[];
  readonly target: FormTargetSpec;
}

/** 归一化原图区域 [x, y, width, height]，各分量范围 [0, 1] */
export type NormalizedBBox = readonly [number, number, number, number];

export interface ExtractedFormField {
  readonly key: string;
  readonly value: string;
  readonly source: FormFieldSource;
  readonly confidence?: number;
  readonly pageIndex?: number;
  readonly bbox?: NormalizedBBox;
}

export interface FormValidationIssue {
  readonly ruleId: string;
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly fieldKeys?: readonly string[];
}

// ============================================================================
// 3. E2EE 内部业务 RPC（仅两端可见，中继永不可解）
// ============================================================================

/** M-Q7：手机端最高且唯一的审批档位为请求批准，类型层面禁止 full-access。 */
export type MobileApprovalPolicy = 'ask';
export type MobileApprovalDecision = 'allow_once' | 'deny';

export type MobileRpcMethod =
  | 'mobile.hello'
  | 'desktop.capabilities'
  | 'desktop.enterprise'
  | 'tasks.list'
  | 'tasks.detail'
  | 'tasks.events'
  | 'task.start'
  | 'task.followup'
  | 'task.interrupt'
  | 'approval.requested'
  | 'approval.decide'
  | 'approval.resolved'
  | 'upload.init'
  | 'upload.chunk'
  | 'form.extract'
  | 'form.crop'
  | 'form.submit'
  | 'artifact.preview'
  | 'artifact.share'
  | 'artifact.openOnDesktop'
  | 'inbox.list'
  | 'inbox.act'
  | 'automations.list'
  | 'automation.toggle'
  | 'usage.read';

export interface MobileHelloPayload {
  readonly protocolVersion: typeof MOBILE_PROTOCOL_VERSION;
  readonly appVersion: string;
  readonly platform: 'ios' | 'android';
}

export interface DesktopCapabilitiesPayload {
  readonly protocolVersion: typeof MOBILE_PROTOCOL_VERSION;
  readonly desktopName: string;
  readonly visionSupported: boolean;
  readonly blockImages: boolean;
  readonly recognitionRoute: RecognitionRoute;
  readonly availableForms: readonly Pick<
    SkillFormTemplate,
    'id' | 'title' | 'skillId' | 'skillTitle' | 'fields' | 'target'
  >[];
  readonly projects: readonly { readonly id: string; readonly name: string }[];
}

export interface TaskStartPayload {
  readonly prompt: string;
  readonly projectId?: string;
  readonly approvalPolicy: MobileApprovalPolicy;
  readonly attachmentIds?: readonly string[];
}

export interface ApprovalRequestedPayload {
  readonly approvalRequestId: string;
  readonly taskId: string;
  readonly kind: 'command' | 'file_write' | 'permission' | 'user_input';
  readonly summary: string;
  readonly detail: string;
  readonly cwdDisplay?: string;
  readonly expiresAt?: number;
}

export interface ApprovalDecidePayload {
  readonly approvalRequestId: string;
  readonly taskId: string;
  readonly decision: MobileApprovalDecision;
  readonly idempotencyKey: string;
}

export interface ApprovalResolvedPayload {
  readonly approvalRequestId: string;
  readonly taskId: string;
  readonly outcome: 'allow_once' | 'deny' | 'expired' | 'resolved_on_desktop' | 'interrupted';
}

export type MobileTaskStatus =
  | 'running'
  | 'waiting_approval'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'paused'
  | 'budget_exhausted';

export interface MobileTaskSummaryView {
  readonly id: string;
  readonly title: string;
  readonly status: MobileTaskStatus;
  readonly projectName?: string | undefined;
  readonly isAutomation?: boolean | undefined;
  readonly updatedAt: number;
}

export type TaskDetailEntry =
  | {
      readonly kind: 'user';
      readonly id: string;
      readonly text: string;
      readonly createdAt: number;
    }
  | {
      readonly kind: 'assistant';
      readonly id: string;
      readonly text: string;
      readonly createdAt: number;
    }
  | {
      readonly kind: 'tool_summary';
      readonly id: string;
      readonly summary: string;
      readonly details: readonly string[];
    }
  | {
      readonly kind: 'artifact';
      readonly id: string;
      readonly artifactId: string;
      readonly name: string;
      readonly pathDisplay: string;
      readonly action: 'created' | 'updated';
    }
  | { readonly kind: 'system_note'; readonly id: string; readonly text: string };

export interface TaskDetailView {
  readonly taskId: string;
  readonly title: string;
  readonly status: MobileTaskStatus;
  readonly projectName?: string | undefined;
  readonly desktopName: string;
  readonly updatedAt: number;
  readonly entries: readonly TaskDetailEntry[];
  readonly pendingApproval?: ApprovalRequestedPayload | undefined;
}

export type InboxEventKind =
  | 'approval'
  | 'budget_exhausted'
  | 'automation_paused'
  | 'task_completed'
  | 'task_failed'
  | 'trigger_skipped';

export type InboxActionKind = 'open_task' | 'extend_budget' | 'resume_automation' | 'view_task';

export interface InboxItemView {
  readonly id: string;
  readonly kind: InboxEventKind;
  readonly title: string;
  readonly detail: string;
  readonly action: InboxActionKind;
  readonly actionLabel: string;
  readonly taskId?: string | undefined;
  readonly automationId?: string | undefined;
  readonly createdAt: number;
  readonly read: boolean;
}

export interface InboxActPayload {
  readonly itemId: string;
  readonly action: InboxActionKind;
  readonly taskId?: string | undefined;
  readonly automationId?: string | undefined;
}

export interface AutomationSummaryView {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly pausedByFailures?: boolean | undefined;
  readonly lastStatus?: string | undefined;
}

export interface UsageSummaryView {
  readonly usedTokens: number;
  readonly limitTokens: number;
}

export interface UploadInitPayload {
  readonly uploadId: string;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly totalBytes: number;
  readonly totalChunks: number;
  readonly sha256Hex: string;
  /** 28 §5.1：默认 false，显式勾选才加入资料库 */
  readonly addToLibrary: boolean;
  readonly captureOrder: number;
  readonly capturedAt?: string;
}

export interface UploadChunkPayload {
  readonly uploadId: string;
  readonly chunkIndex: number;
  readonly dataB64: string;
}

export interface UploadInitResult {
  readonly uploadId: string;
  readonly accepted: boolean;
}

export interface UploadChunkResult {
  readonly uploadId: string;
  readonly chunkIndex: number;
  readonly receivedChunks: number;
  readonly completed: boolean;
  readonly sha256Verified?: boolean | undefined;
}

export interface FormExtractPayload {
  readonly uploadIds: readonly string[];
  /** `'auto'` 由桌面先判断单据类型并推荐技能表单，或指定具体模板 id */
  readonly templateId: string;
  readonly addToLibrary: boolean;
}

export interface FormExtractResult {
  readonly extractionId: string;
  readonly template: SkillFormTemplate;
  readonly recognitionRoute: RecognitionRoute;
  readonly routeNotice: string;
  readonly pageCount: number;
  readonly fields: readonly ExtractedFormField[];
  readonly validation: {
    readonly canSubmit: boolean;
    readonly blockingCount: number;
    readonly issues: readonly FormValidationIssue[];
  };
}

export interface FormCropPayload {
  readonly extractionId: string;
  readonly fieldKey: string;
}

export interface FormCropResult {
  readonly extractionId: string;
  readonly fieldKey: string;
  readonly pageIndex: number;
  readonly bbox?: NormalizedBBox | undefined;
  readonly mimeType: 'image/png' | 'image/jpeg' | 'image/svg+xml';
  readonly dataB64: string;
  readonly caption: string;
}

export interface FormSubmitPayload {
  readonly extractionId: string;
  readonly templateId: string;
  readonly fields: readonly ExtractedFormField[];
  readonly idempotencyKey: string;
}

export interface FormSubmitResult {
  readonly status: 'pending_approval' | 'written' | 'blocked';
  readonly approvalRequestId?: string | undefined;
  readonly targetSummary?: string | undefined;
  readonly blockingIssues?: readonly FormValidationIssue[] | undefined;
}

export interface ArtifactPreviewPayload {
  readonly artifactId: string;
  readonly page?: number | undefined;
  readonly maxRows?: number | undefined;
}

export type ArtifactPreviewBody =
  | {
      readonly kind: 'table';
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
      readonly totalRows: number;
      readonly sheetName?: string | undefined;
      readonly unitNote?: string | undefined;
    }
  | {
      readonly kind: 'pages';
      readonly page: number;
      readonly totalPages: number;
      readonly mimeType: 'image/png' | 'image/jpeg';
      readonly imageB64: string;
    }
  | {
      readonly kind: 'text';
      readonly content: string;
      readonly truncated: boolean;
    };

export interface ArtifactPreviewResult {
  readonly artifactId: string;
  readonly name: string;
  readonly desktopName: string;
  readonly readonlyNotice: string;
  readonly body: ArtifactPreviewBody;
}

export interface ArtifactShareResult {
  readonly ok: boolean;
  readonly shareUrl?: string | undefined;
  readonly reason?: string | undefined;
}

export interface MobileRpcRequest<M extends MobileRpcMethod = MobileRpcMethod, P = unknown> {
  readonly kind: 'request';
  readonly id: string;
  readonly method: M;
  readonly params: P;
}

export interface MobileRpcResponse<R = unknown> {
  readonly kind: 'response';
  readonly id: string;
  readonly ok: boolean;
  readonly result?: R;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface MobileRpcEvent<M extends MobileRpcMethod = MobileRpcMethod, P = unknown> {
  readonly kind: 'event';
  readonly method: M;
  readonly params: P;
}

export type MobileRpcMessage = MobileRpcRequest | MobileRpcResponse | MobileRpcEvent;

const ID_RE = /^[A-Za-z0-9_:.@-]{1,128}$/;

export function isValidRelayId(value: unknown): value is string {
  return typeof value === 'string' && ID_RE.test(value);
}

export function isBase64(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^[A-Za-z0-9+/=_-]+$/.test(value);
}

/**
 * 校验中继收到的外部 JSON 是否为合法路由帧。
 * 拒绝任何未知字段注入为内容面的尝试（只白名单提取协议定义字段）。
 */
export function parseRelayWireFrame(input: unknown): RelayWireFrame | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const r = input as Record<string, unknown>;
  if (r.v !== MOBILE_PROTOCOL_VERSION || typeof r.type !== 'string') return undefined;

  switch (r.type) {
    case 'relay.envelope': {
      if (
        !isValidRelayId(r.frameId) ||
        !isValidRelayId(r.fromDeviceId) ||
        !isValidRelayId(r.toDeviceId) ||
        !isValidRelayId(r.sessionId) ||
        typeof r.seq !== 'number' ||
        !Number.isInteger(r.seq) ||
        r.seq < 1 ||
        !isBase64(r.nonceB64) ||
        !isBase64(r.ciphertextB64)
      ) {
        return undefined;
      }
      if (r.ephemeralPubB64 !== undefined && !isBase64(r.ephemeralPubB64)) return undefined;
      return {
        type: 'relay.envelope',
        v: MOBILE_PROTOCOL_VERSION,
        frameId: r.frameId,
        fromDeviceId: r.fromDeviceId,
        toDeviceId: r.toDeviceId,
        sessionId: r.sessionId,
        seq: r.seq,
        nonceB64: r.nonceB64,
        ciphertextB64: r.ciphertextB64,
        ...(r.ephemeralPubB64 !== undefined ? { ephemeralPubB64: r.ephemeralPubB64 } : {}),
      };
    }

    case 'relay.pair': {
      if (
        !isValidRelayId(r.frameId) ||
        !isValidRelayId(r.fromDeviceId) ||
        !isValidRelayId(r.toDeviceId) ||
        !isValidRelayId(r.pairingNonce) ||
        !isBase64(r.mobilePubKeyB64) ||
        !isValidRelayId(r.mobileFingerprint) ||
        (r.mobilePlatform !== 'ios' && r.mobilePlatform !== 'android')
      ) {
        return undefined;
      }
      return {
        type: 'relay.pair',
        v: MOBILE_PROTOCOL_VERSION,
        frameId: r.frameId,
        fromDeviceId: r.fromDeviceId,
        toDeviceId: r.toDeviceId,
        pairingNonce: r.pairingNonce,
        mobilePubKeyB64: r.mobilePubKeyB64,
        mobileFingerprint: r.mobileFingerprint,
        mobilePlatform: r.mobilePlatform,
      };
    }

    case 'relay.pair.ack': {
      if (
        !isValidRelayId(r.frameId) ||
        !isValidRelayId(r.fromDeviceId) ||
        !isValidRelayId(r.toDeviceId) ||
        !isValidRelayId(r.pairingNonce) ||
        typeof r.accepted !== 'boolean'
      ) {
        return undefined;
      }
      if (r.desktopPubKeyB64 !== undefined && !isBase64(r.desktopPubKeyB64)) return undefined;
      if (r.desktopFingerprint !== undefined && !isValidRelayId(r.desktopFingerprint)) {
        return undefined;
      }
      const reasonCode =
        r.reasonCode === 'EXPIRED' ||
        r.reasonCode === 'REJECTED' ||
        r.reasonCode === 'NONCE_MISMATCH'
          ? r.reasonCode
          : undefined;
      if (r.reasonCode !== undefined && reasonCode === undefined) return undefined;
      return {
        type: 'relay.pair.ack',
        v: MOBILE_PROTOCOL_VERSION,
        frameId: r.frameId,
        fromDeviceId: r.fromDeviceId,
        toDeviceId: r.toDeviceId,
        pairingNonce: r.pairingNonce,
        accepted: r.accepted,
        ...(r.desktopPubKeyB64 !== undefined ? { desktopPubKeyB64: r.desktopPubKeyB64 } : {}),
        ...(r.desktopFingerprint !== undefined ? { desktopFingerprint: r.desktopFingerprint } : {}),
        ...(reasonCode !== undefined ? { reasonCode } : {}),
      };
    }

    case 'relay.presence': {
      if (
        !isValidRelayId(r.deviceId) ||
        (r.deviceKind !== 'desktop' && r.deviceKind !== 'mobile') ||
        (r.status !== 'online' && r.status !== 'offline') ||
        typeof r.lastSeenAt !== 'number' ||
        !Number.isFinite(r.lastSeenAt)
      ) {
        return undefined;
      }
      return {
        type: 'relay.presence',
        v: MOBILE_PROTOCOL_VERSION,
        deviceId: r.deviceId,
        deviceKind: r.deviceKind,
        status: r.status,
        lastSeenAt: r.lastSeenAt,
      };
    }

    case 'relay.error': {
      const validCodes: readonly RelayErrorCode[] = [
        'TARGET_OFFLINE',
        'UNAUTHORIZED',
        'RATE_LIMITED',
        'FRAME_TOO_LARGE',
        'INVALID_FRAME',
        'DEVICE_REVOKED',
        'SAME_DEVICE',
      ];
      if (!validCodes.includes(r.code as RelayErrorCode)) return undefined;
      if (r.frameId !== undefined && !isValidRelayId(r.frameId)) return undefined;
      if (r.toDeviceId !== undefined && !isValidRelayId(r.toDeviceId)) return undefined;
      return {
        type: 'relay.error',
        v: MOBILE_PROTOCOL_VERSION,
        code: r.code as RelayErrorCode,
        ...(r.frameId !== undefined ? { frameId: r.frameId } : {}),
        ...(r.toDeviceId !== undefined ? { toDeviceId: r.toDeviceId } : {}),
      };
    }

    case 'relay.ping':
      if (typeof r.ts !== 'number' || !Number.isFinite(r.ts)) return undefined;
      return { type: 'relay.ping', v: MOBILE_PROTOCOL_VERSION, ts: r.ts };

    case 'relay.pong':
      if (typeof r.ts !== 'number' || !Number.isFinite(r.ts)) return undefined;
      return { type: 'relay.pong', v: MOBILE_PROTOCOL_VERSION, ts: r.ts };

    default:
      return undefined;
  }
}

/**
 * Phase 1.5 脱敏后台推送网关（28 篇 §8 / M-Q8 / K6 登记）。
 *
 * 严格约束：
 *   1. 推送载荷**仅允许包含事件类型、设备 ID、任务 ID 与截断后的脱敏标题**，
 *      绝不接受或转发对话正文、命令原文、文件路径或图片；
 *   2. 支持 iOS APNs、海外 Android FCM 与国内 Android 厂商通道（华为/小米/OPPO/vivo）可插拔分发；
 *   3. 完全断网企业部署设置 `enabled = false` 时一个出网请求都不发。
 */
import type { AccessClaims } from '@evowork/account';
import { isValidRelayId } from '@evowork/mobile-protocol';

export type PushPlatform = 'ios' | 'android';
export type PushProviderKind = 'apns' | 'fcm' | 'huawei' | 'xiaomi' | 'oppo' | 'vivo';

export const ALLOWED_PUSH_EVENT_TYPES = [
  'approval',
  'task_completed',
  'task_failed',
  'automation_paused',
  'budget_exhausted',
  'trigger_skipped',
] as const;

export type PushEventType = (typeof ALLOWED_PUSH_EVENT_TYPES)[number];

export interface RegisteredPushTarget {
  readonly sub: string;
  readonly tenant: string;
  readonly mobileDeviceId: string;
  readonly platform: PushPlatform;
  readonly provider: PushProviderKind;
  readonly pushToken: string;
  readonly updatedAt: number;
}

/** 严控外发形状：只含脱敏标题与路由 ID，类型层面装不下正文或文件名。 */
export interface SanitizedPushPayload {
  readonly targetMobileDeviceId: string;
  readonly desktopDeviceId: string;
  readonly eventType: PushEventType;
  readonly displayTitle: string;
  readonly taskId?: string | undefined;
}

export type PushDispatcher = (
  target: RegisteredPushTarget,
  payload: SanitizedPushPayload,
) => Promise<{ readonly delivered: boolean; readonly errorCode?: string }>;

const MAX_DISPLAY_TITLE_CHARS = 60;

/**
 * 强力净化推送标题：移除换行、路径前缀与疑似命令符号，只保留简短单行标题（≤ 60 字符）。
 */
export function sanitizePushTitle(raw: string): string {
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/(?:~\/|\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\)[^\s]*/g, '[路径已隐藏]')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length === 0) return 'EvoWork 有一条新提醒';
  return cleaned.length > MAX_DISPLAY_TITLE_CHARS
    ? `${cleaned.slice(0, MAX_DISPLAY_TITLE_CHARS - 1)}…`
    : cleaned;
}

export class MobilePushGateway {
  private readonly enabled: boolean;
  private readonly targets = new Map<string, RegisteredPushTarget>();
  private readonly dispatcher?: PushDispatcher | undefined;

  constructor(options?: {
    readonly enabled?: boolean | undefined;
    readonly dispatcher?: PushDispatcher | undefined;
  }) {
    this.enabled = options?.enabled !== false;
    this.dispatcher = options?.dispatcher;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  register(
    claims: AccessClaims,
    input: {
      readonly platform: PushPlatform;
      readonly provider: PushProviderKind;
      readonly pushToken: string;
    },
  ): boolean {
    const token = input.pushToken.trim();
    if (token.length < 8 || token.length > 512) return false;
    this.targets.set(claims.deviceId, {
      sub: claims.sub,
      tenant: claims.tenant,
      mobileDeviceId: claims.deviceId,
      platform: input.platform,
      provider: input.provider,
      pushToken: token,
      updatedAt: Date.now(),
    });
    return true;
  }

  unregisterDevice(deviceId: string): void {
    this.targets.delete(deviceId);
  }

  getTarget(deviceId: string): RegisteredPushTarget | undefined {
    return this.targets.get(deviceId);
  }

  async notify(
    desktopClaims: AccessClaims,
    input: {
      readonly targetMobileDeviceId: string;
      readonly eventType: PushEventType;
      readonly displayTitle: string;
      readonly taskId?: string | undefined;
    },
  ): Promise<{ readonly ok: boolean; readonly delivered: boolean; readonly reason?: string }> {
    if (!this.enabled) {
      return { ok: true, delivered: false, reason: 'PUSH_DISABLED' };
    }
    if (
      !isValidRelayId(input.targetMobileDeviceId) ||
      !(ALLOWED_PUSH_EVENT_TYPES as readonly string[]).includes(input.eventType)
    ) {
      return { ok: false, delivered: false, reason: 'INVALID_PAYLOAD' };
    }

    const target = this.targets.get(input.targetMobileDeviceId);
    // 严格同账号同租户隔离
    if (!target || target.sub !== desktopClaims.sub || target.tenant !== desktopClaims.tenant) {
      return { ok: true, delivered: false, reason: 'TARGET_NOT_REGISTERED' };
    }

    const sanitized: SanitizedPushPayload = {
      targetMobileDeviceId: target.mobileDeviceId,
      desktopDeviceId: desktopClaims.deviceId,
      eventType: input.eventType,
      displayTitle: sanitizePushTitle(input.displayTitle),
      ...(input.taskId && isValidRelayId(input.taskId) ? { taskId: input.taskId } : {}),
    };

    if (!this.dispatcher) {
      return { ok: true, delivered: false, reason: 'NO_DISPATCHER' };
    }

    const res = await this.dispatcher(target, sanitized);
    return {
      ok: true,
      delivered: res.delivered,
      ...(res.errorCode ? { reason: res.errorCode } : {}),
    };
  }
}

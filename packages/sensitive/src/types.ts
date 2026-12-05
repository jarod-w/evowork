/**
 * 敏感信息保护核心类型（26 篇 · D12 · SD-Q1–SD-Q15）。
 *
 * **无网络、无存储、无平台专属 API**：同时运行于云端（identity / gateway）
 * 与浏览器（apps/web 纯前端试跑），并为未来本机网关（方案 A）预留接口。
 */

export const BUILTIN_TYPE_IDS = [
  'cn_mobile',
  'cn_landline',
  'cn_id_card',
  'bank_card',
  'email',
  'cn_uscc',
  'passport',
  'cn_plate',
  'ip_address',
  'secret',
] as const;

export type BuiltinTypeId = (typeof BUILTIN_TYPE_IDS)[number];

export type SensitiveAction = 'surrogate' | 'placeholder' | 'mask' | 'block' | 'log';

export type SensitiveExecutionMode = 'cloud' | 'local';

export type SensitiveFailMode = 'closed' | 'open';

export type KeepAttribute =
  | 'carrier'
  | 'areaCode'
  | 'province'
  | 'birthYear'
  | 'gender'
  | 'bin'
  | 'publicDomain'
  | 'authority';

export interface BuiltinRuleConfig {
  readonly action: SensitiveAction;
  readonly keep?: readonly KeepAttribute[] | undefined;
}

export interface CustomDictRule {
  readonly id: string;
  readonly label: string;
  readonly kind: 'dictionary';
  readonly action: SensitiveAction;
  readonly terms: readonly string[];
  readonly aliases?: Readonly<Record<string, string>> | undefined;
  readonly caseInsensitive?: boolean | undefined;
}

export interface CustomRegexRule {
  readonly id: string;
  readonly label: string;
  readonly kind: 'regex';
  readonly action: SensitiveAction;
  readonly pattern: string;
}

export type CustomRule = CustomDictRule | CustomRegexRule;

export interface SensitivePolicyConfig {
  readonly version: number;
  readonly enabled: boolean;
  readonly executionMode: SensitiveExecutionMode;
  readonly failMode: SensitiveFailMode;
  /** SD-Q12=A：启用保护时是否拦截含 `input_image` 的请求（默认 false）。 */
  readonly blockImages: boolean;
  readonly types: Readonly<Partial<Record<BuiltinTypeId, BuiltinRuleConfig>>>;
  readonly custom: readonly CustomRule[];
  readonly allow: readonly string[];
}

export interface Detection {
  /** 内置类型 id，或自定义规则 id（如 `custom:<id>`）。 */
  readonly type: string;
  /** 统计归类用类型名（内置类型 id / `custom_dict` / `custom_regex`）。 */
  readonly category: string;
  readonly label: string;
  readonly start: number;
  readonly end: number;
  readonly original: string;
  readonly action: SensitiveAction;
  /** 重叠裁决优先级：3=自定义词典，2=有校验位内置，1=上下文/正则内置，0=自定义正则。 */
  readonly priority: number;
  readonly customRuleId?: string | undefined;
}

export interface SurrogateMappingEntry {
  readonly type: string;
  readonly category: string;
  readonly original: string;
  readonly surrogate: string;
  readonly action: SensitiveAction;
}

export interface SensitiveHitSummary {
  /** 实际完成仿真/占位替换的按类型计数。 */
  readonly surrogate: Readonly<Record<string, number>>;
  /** 历史/工具输出中拦截类自动降级为不可逆部分打码的计数（SD-Q6）。 */
  readonly downgraded: Readonly<Record<string, number>>;
  /** 配置为不可逆部分打码的计数。 */
  readonly masked: Readonly<Record<string, number>>;
  /** 仅记录（log）的命中计数。 */
  readonly logged: Readonly<Record<string, number>>;
  /** 总计被仿真/占位/打码处理的次数（供过程块展示）。 */
  readonly totalProtected: number;
  /** 发生拦截时的类型计数（仅在被拦截时非空）。 */
  readonly blocked?: Readonly<Record<string, number>> | undefined;
}

export interface SessionKeyContext {
  readonly tenant: string;
  readonly subject: string;
  readonly sessionKey: string;
}

/**
 * 方案 C（云端主密钥）与方案 A（本机 safeStorage 设备密钥，预留）的唯一抽象接口。
 */
export interface SensitiveKeyProvider {
  deriveSessionKey(ctx: SessionKeyContext): Uint8Array;
}

/**
 * 策略加载源抽象：云端从 identity 存储读，本机（方案 A 预留）从已验签策略文件读。
 */
export interface SensitivePolicyProvider {
  getPolicy(
    tenant: string,
  ): Promise<SensitivePolicyConfig | undefined> | SensitivePolicyConfig | undefined;
}

export interface MaskRequestContext {
  readonly tenant: string;
  readonly subject: string;
  readonly sessionKey?: string | undefined;
  readonly policy: SensitivePolicyConfig;
  readonly keyProvider: SensitiveKeyProvider;
  /** 单条自定义正则超时预算（毫秒，默认 25）。 */
  readonly regexBudgetMs?: number | undefined;
  /** 可选：条目摘要缓存，减少多轮全历史重复扫描。 */
  readonly scanCache?: ItemScanCache | undefined;
}

export interface MaskedRequestResult {
  readonly blocked: false;
  /** 已替换仿真值后的请求对象（不修改入参）。 */
  readonly request: Record<string, unknown>;
  /** 本次请求内的 `仿真值 → 原值` 反查映射（仅存于内存，请求结束即丢弃）。 */
  readonly reverseMap: ReadonlyMap<string, SurrogateMappingEntry>;
  readonly summary: SensitiveHitSummary;
  readonly sessionEphemeral: boolean;
}

export interface BlockedRequestResult {
  readonly blocked: true;
  readonly reason: 'sensitive_block' | 'image_blocked' | 'engine_error';
  readonly errorCode: 'invalid_prompt';
  readonly message: string;
  readonly summary: SensitiveHitSummary;
}

export type MaskRequestOutcome = MaskedRequestResult | BlockedRequestResult;

export interface ItemScanCache {
  get(key: string): readonly Detection[] | undefined;
  set(key: string, detections: readonly Detection[]): void;
}

export interface SensitiveStatsIncrement {
  readonly policyVersion: number;
  readonly category: string;
  readonly action: SensitiveAction | 'downgraded_mask' | 'image_blocked';
  readonly count: number;
}

export class SensitiveRegexTimeoutError extends Error {
  override readonly name = 'SensitiveRegexTimeoutError';
  constructor(
    readonly ruleId: string,
    readonly elapsedMs: number,
  ) {
    super(`自定义正则 ${ruleId} 执行超时（${elapsedMs}ms）`);
  }
}

export class SensitivePolicyValidationError extends Error {
  override readonly name = 'SensitivePolicyValidationError';
  constructor(
    readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/**
 * 网关与云端入口共用的统一执行阶段接口（方案 C 本期实现，方案 A 预留 `ServerOptions.sensitive`）。
 */
export interface SensitiveStage {
  maskRequest(
    request: Record<string, unknown>,
    ctx: { readonly tenant: string; readonly subject: string },
  ): Promise<MaskRequestOutcome>;
  createRestorer(reverseMap: ReadonlyMap<string, SurrogateMappingEntry>): StreamRestorer;
  /** 将本次统计增量（仅类型、版本、动作、计数）回调给外层统计持久化。 */
  readonly onStats?:
    ((tenant: string, increments: readonly SensitiveStatsIncrement[]) => void) | undefined;
}

export interface StreamRestorer {
  /** 处理单条 ResponsesEvent，返回 0..N 条已还原事件（支持合并/补发 delta）。 */
  processEvent(event: Record<string, unknown>): Record<string, unknown>[];
  /** 流结束或中止时冲刷全部残留缓冲区。 */
  flush(): Record<string, unknown>[];
  /** 纯文本整段还原（用于非 SSE 错误体等场景）。 */
  restoreText(text: string): string;
}

/**
 * `ResponsesRequest` 敏感信息扫描、仿真遮蔽与防卡死分流（26 §5.3 / §8 / §12）。
 */

import { sha256Hex } from './crypto.js';
import { compileRules, detectSensitive, type CompiledRules } from './detectors.js';
import { generateReplacement, normalizeValue, partialMask } from './generators.js';
import { BUILTIN_LABEL_MAP } from './policy.js';
import {
  type BlockedRequestResult,
  type CustomDictRule,
  type Detection,
  type ItemScanCache,
  type MaskedRequestResult,
  type MaskRequestContext,
  type MaskRequestOutcome,
  type SensitiveHitSummary,
  type SensitivePolicyConfig,
  type SensitiveStatsIncrement,
  type SurrogateMappingEntry,
} from './types.js';

interface CachedDetectionShape {
  readonly type: string;
  readonly category: string;
  readonly label: string;
  readonly start: number;
  readonly end: number;
  readonly action: Detection['action'];
  readonly priority: number;
  readonly customRuleId?: string | undefined;
}

/**
 * 有界内存 LRU + TTL 条目检测缓存（26 §5.4）。
 * **不缓存任何原文字符串**：仅缓存相对偏移和类型，命中后从本次请求的入参切片。
 */
export function createMemoryScanCache(options?: {
  readonly maxEntries?: number | undefined;
  readonly ttlMs?: number | undefined;
}): ItemScanCache {
  const maxEntries = options?.maxEntries ?? 2_000;
  const ttlMs = options?.ttlMs ?? 10 * 60 * 1000;
  const store = new Map<
    string,
    { readonly expiresAt: number; readonly shapes: readonly CachedDetectionShape[] }
  >();

  return {
    get(key: string): readonly Detection[] | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      // LRU 刷新
      store.delete(key);
      store.set(key, entry);
      return entry.shapes.map((s) => ({ ...s, original: '' }));
    },
    set(key: string, detections: readonly Detection[]): void {
      if (store.size >= maxEntries) {
        const oldest = store.keys().next().value;
        if (oldest !== undefined) store.delete(oldest);
      }
      store.set(key, {
        expiresAt: Date.now() + ttlMs,
        shapes: detections.map((d) => ({
          type: d.type,
          category: d.category,
          label: d.label,
          start: d.start,
          end: d.end,
          action: d.action,
          priority: d.priority,
          ...(d.customRuleId !== undefined ? { customRuleId: d.customRuleId } : {}),
        })),
      });
    },
  };
}

function scanWithCache(
  text: string,
  compiled: CompiledRules,
  cacheKeyPrefix: string,
  cache: ItemScanCache | undefined,
  regexBudgetMs: number | undefined,
): Detection[] {
  if (!text) return [];
  if (cache && text.length >= 64) {
    const cacheKey = `${cacheKeyPrefix}:${sha256Hex(text)}`;
    const hit = cache.get(cacheKey);
    if (hit) {
      return hit.map((d) => ({ ...d, original: text.slice(d.start, d.end) }));
    }
    const fresh = detectSensitive(text, compiled, { regexBudgetMs });
    cache.set(cacheKey, fresh);
    return fresh;
  }
  return detectSensitive(text, compiled, { regexBudgetMs });
}

interface TextSlot {
  readonly text: string;
  readonly isLatestUserInput: boolean;
  readonly detections: Detection[];
  readonly apply: (replaced: string) => void;
}

function emptySummary(): SensitiveHitSummary {
  return {
    surrogate: {},
    downgraded: {},
    masked: {},
    logged: {},
    totalProtected: 0,
  };
}

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function formatBlockMessage(
  blockedCounts: Readonly<Record<string, number>>,
  labelByType: ReadonlyMap<string, string>,
): string {
  const parts = Object.entries(blockedCounts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => {
      const label =
        labelByType.get(type) ??
        (BUILTIN_LABEL_MAP as Readonly<Record<string, string>>)[type] ??
        type;
      return `${count} 处${label}`;
    });
  return `本轮内容包含 ${parts.join('、')}，组织策略不允许发送给模型。请删除后重试。`;
}

function hasImageInContent(content: unknown): boolean {
  if (!Array.isArray(content)) return false;
  for (const part of content) {
    if (
      part &&
      typeof part === 'object' &&
      (part as Record<string, unknown>).type === 'input_image'
    ) {
      return true;
    }
  }
  return false;
}

function requestContainsImage(request: Record<string, unknown>): boolean {
  if (!Array.isArray(request.input)) return false;
  for (const item of request.input) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (rec.type === 'message' && hasImageInContent(rec.content)) return true;
    if (rec.type === 'function_call_output' && hasImageInContent(rec.output)) return true;
  }
  return false;
}

function cloneRequest(request: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
}

/**
 * 扫描并遮蔽一条 `ResponsesRequest`（不修改入参）。
 * 支持通过已编译规则复用，避免云端每请求重复构建 Aho-Corasick 自动机。
 */
export function maskResponsesRequest(
  request: Record<string, unknown>,
  ctx: MaskRequestContext,
  compiledRules?: CompiledRules,
): MaskRequestOutcome {
  const policy = ctx.policy;
  if (!policy.enabled) {
    return {
      blocked: false,
      request,
      reverseMap: new Map(),
      summary: emptySummary(),
      sessionEphemeral: false,
    };
  }

  // SD-Q12=A：拦截含图片请求
  if (policy.blockImages && requestContainsImage(request)) {
    const result: BlockedRequestResult = {
      blocked: true,
      reason: 'image_blocked',
      errorCode: 'invalid_prompt',
      message: '组织的数据保护策略当前不允许在模型对话中发送图片。请移除图片后重试。',
      summary: {
        ...emptySummary(),
        blocked: { input_image: 1 },
      },
    };
    return result;
  }

  const compiled = compiledRules ?? compileRules(policy);
  const cachePrefix = `${ctx.tenant}:${policy.version}`;
  const customDictById = new Map<string, CustomDictRule>();
  for (const r of policy.custom) {
    if (r.kind === 'dictionary') customDictById.set(r.id, r);
  }

  // 克隆一份可变副本，只在命中发生时写入
  const cloned = cloneRequest(request);
  const slots: TextSlot[] = [];

  const collectText = (
    text: string,
    isLatestUserInput: boolean,
    apply: (replaced: string) => void,
  ): void => {
    if (!text) return;
    const detections = scanWithCache(text, compiled, cachePrefix, ctx.scanCache, ctx.regexBudgetMs);
    if (detections.length > 0) {
      slots.push({ text, isLatestUserInput, detections, apply });
    }
  };

  // 1. instructions
  if (typeof cloned.instructions === 'string') {
    collectText(cloned.instructions, false, (replaced) => {
      cloned.instructions = replaced;
    });
  }

  // 2. input[]
  if (Array.isArray(cloned.input)) {
    const inputArr = cloned.input as unknown[];
    const lastIdx = inputArr.length - 1;

    for (let idx = 0; idx < inputArr.length; idx += 1) {
      const rawItem = inputArr[idx];
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
      const item = rawItem as Record<string, unknown>;
      const isLatestUser = idx === lastIdx && item.type === 'message' && item.role === 'user';

      if (item.type === 'message') {
        if (typeof item.content === 'string') {
          collectText(item.content, isLatestUser, (replaced) => {
            item.content = replaced;
          });
        } else if (Array.isArray(item.content)) {
          for (const part of item.content) {
            if (!part || typeof part !== 'object') continue;
            const p = part as Record<string, unknown>;
            if (
              (p.type === 'input_text' || p.type === 'output_text' || p.type === 'text') &&
              typeof p.text === 'string'
            ) {
              collectText(p.text, isLatestUser, (replaced) => {
                p.text = replaced;
              });
            }
          }
        }
      } else if (item.type === 'function_call' && typeof item.arguments === 'string') {
        collectJsonArguments(
          item.arguments,
          (text, setter) => {
            collectText(text, false, setter);
          },
          (finalJson) => {
            item.arguments = finalJson;
          },
        );
      } else if (item.type === 'function_call_output') {
        if (typeof item.output === 'string') {
          collectText(item.output, false, (replaced) => {
            item.output = replaced;
          });
        } else if (Array.isArray(item.output)) {
          for (const part of item.output) {
            if (!part || typeof part !== 'object') continue;
            const p = part as Record<string, unknown>;
            if (
              (p.type === 'input_text' || p.type === 'output_text' || p.type === 'text') &&
              typeof p.text === 'string'
            ) {
              collectText(p.text, false, (replaced) => {
                p.text = replaced;
              });
            }
          }
        }
      } else if (item.type === 'reasoning') {
        if (Array.isArray(item.summary)) {
          for (const part of item.summary) {
            if (
              part &&
              typeof part === 'object' &&
              typeof (part as Record<string, unknown>).text === 'string'
            ) {
              const p = part as Record<string, unknown>;
              collectText(p.text as string, false, (replaced) => {
                p.text = replaced;
              });
            }
          }
        }
        if (Array.isArray(item.content)) {
          for (const part of item.content) {
            if (
              part &&
              typeof part === 'object' &&
              typeof (part as Record<string, unknown>).text === 'string'
            ) {
              const p = part as Record<string, unknown>;
              collectText(p.text as string, false, (replaced) => {
                p.text = replaced;
              });
            }
          }
        }
      } else if (item.type === 'agent_message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (!part || typeof part !== 'object') continue;
          const p = part as Record<string, unknown>;
          if (p.type === 'input_text' && typeof p.text === 'string') {
            collectText(p.text, false, (replaced) => {
              p.text = replaced;
            });
          }
        }
      }
    }
  }

  // 无任何命中 → 零开销直接返回原请求
  if (slots.length === 0) {
    return {
      blocked: false,
      request,
      reverseMap: new Map(),
      summary: emptySummary(),
      sessionEphemeral: false,
    };
  }

  // Pass 1：检查 SD-Q6 末条拦截，并收集全部原值集合防止仿真撞车
  const blockedCounts: Record<string, number> = {};
  const labelByType = new Map<string, string>();
  const existingValues = new Set<string>();

  for (const slot of slots) {
    for (const d of slot.detections) {
      labelByType.set(d.category, d.label);
      existingValues.add(d.original);
      existingValues.add(normalizeValue(d.type, d.original));
      if (d.action === 'block' && slot.isLatestUserInput) {
        inc(blockedCounts, d.category);
      }
    }
  }

  if (Object.keys(blockedCounts).length > 0) {
    return {
      blocked: true,
      reason: 'sensitive_block',
      errorCode: 'invalid_prompt',
      message: formatBlockMessage(blockedCounts, labelByType),
      summary: {
        ...emptySummary(),
        blocked: blockedCounts,
      },
    };
  }

  // Pass 2：确定性生成仿真值并替换
  const rawSessionKey =
    ctx.sessionKey ??
    (typeof request.prompt_cache_key === 'string' && request.prompt_cache_key.trim().length > 0
      ? request.prompt_cache_key.trim()
      : undefined);
  const sessionEphemeral = rawSessionKey === undefined;
  const sessionKeyStr =
    rawSessionKey ?? `ephemeral-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const sessionKey = ctx.keyProvider.deriveSessionKey({
    tenant: ctx.tenant,
    subject: ctx.subject,
    sessionKey: sessionKeyStr,
  });

  const genCtx = {
    sessionKey,
    policy,
    existingValues,
    placeholderCounters: new Map<string, number>(),
    assignedByNormKey: new Map<string, string>(),
  };

  const reverseMap = new Map<string, SurrogateMappingEntry>();
  const surrogateCounts: Record<string, number> = {};
  const downgradedCounts: Record<string, number> = {};
  const maskedCounts: Record<string, number> = {};
  const loggedCounts: Record<string, number> = {};
  let totalProtected = 0;

  for (const slot of slots) {
    let cursor = 0;
    let out = '';
    for (const d of slot.detections) {
      out += slot.text.slice(cursor, d.start);
      cursor = d.end;

      if (d.action === 'log') {
        out += d.original;
        inc(loggedCounts, d.category);
      } else if (d.action === 'block') {
        // SD-Q6：历史或工具输出命中拦截类 → 降级为不可逆部分打码，防止任务永久卡死
        out += partialMask(d.type, d.original);
        inc(downgradedCounts, d.category);
        totalProtected += 1;
      } else if (d.action === 'mask') {
        out += partialMask(d.type, d.original);
        inc(maskedCounts, d.category);
        totalProtected += 1;
      } else {
        const customRule = d.customRuleId ? customDictById.get(d.customRuleId) : undefined;
        const replacement = generateReplacement(
          {
            type: d.type,
            label: d.label,
            original: d.original,
            action: d.action,
            ...(customRule !== undefined ? { customRule } : {}),
          },
          genCtx,
        );
        out += replacement;
        existingValues.add(replacement);
        reverseMap.set(replacement, {
          type: d.type,
          category: d.category,
          original: d.original,
          surrogate: replacement,
          action: d.action,
        });
        inc(surrogateCounts, d.category);
        totalProtected += 1;
      }
    }
    out += slot.text.slice(cursor);
    slot.apply(out);
  }

  const result: MaskedRequestResult = {
    blocked: false,
    request: cloned,
    reverseMap,
    summary: {
      surrogate: surrogateCounts,
      downgraded: downgradedCounts,
      masked: maskedCounts,
      logged: loggedCounts,
      totalProtected,
    },
    sessionEphemeral,
  };
  return result;
}

/**
 * 解析 JSON 格式的工具调用参数，仅扫描字符串值并在替换后安全序列化（26 §5.3）。
 */
function collectJsonArguments(
  rawArgs: string,
  collect: (text: string, setter: (replaced: string) => void) => void,
  commitJson: (finalJson: string) => void,
): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArgs);
  } catch {
    collect(rawArgs, commitJson);
    return;
  }
  if (!parsed || typeof parsed !== 'object') {
    collect(rawArgs, commitJson);
    return;
  }

  let dirty = false;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        const val = node[i];
        if (typeof val === 'string') {
          const idx = i;
          collect(val, (replaced) => {
            node[idx] = replaced;
            dirty = true;
            commitJson(JSON.stringify(parsed));
          });
        } else {
          walk(val);
        }
      }
    } else if (node && typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      for (const key of Object.keys(obj)) {
        const val = obj[key];
        if (typeof val === 'string') {
          collect(val, (replaced) => {
            obj[key] = replaced;
            dirty = true;
            commitJson(JSON.stringify(parsed));
          });
        } else {
          walk(val);
        }
      }
    }
  };
  walk(parsed);
  if (dirty) commitJson(JSON.stringify(parsed));
}

/** 将 `MaskRequestOutcome` 转为周期聚合统计增量（仅类型、版本、动作、计数，SD-Q10=A）。 */
export function statsIncrementsFromOutcome(
  policyVersion: number,
  outcome: MaskRequestOutcome,
): SensitiveStatsIncrement[] {
  const out: SensitiveStatsIncrement[] = [];
  if (outcome.blocked) {
    if (outcome.reason === 'image_blocked') {
      out.push({
        policyVersion,
        category: 'input_image',
        action: 'image_blocked',
        count: 1,
      });
    } else if (outcome.summary.blocked) {
      for (const [category, count] of Object.entries(outcome.summary.blocked)) {
        if (count > 0) out.push({ policyVersion, category, action: 'block', count });
      }
    }
    return out;
  }

  const pushMap = (
    map: Readonly<Record<string, number>>,
    action: SensitiveStatsIncrement['action'],
  ) => {
    for (const [category, count] of Object.entries(map)) {
      if (count > 0) out.push({ policyVersion, category, action, count });
    }
  };
  pushMap(outcome.summary.surrogate, 'surrogate');
  pushMap(outcome.summary.downgraded, 'downgraded_mask');
  pushMap(outcome.summary.masked, 'mask');
  pushMap(outcome.summary.logged, 'log');
  return out;
}

/**
 * 供 WEB 管理端浏览器内纯前端试跑使用的同步封装（26 §10.2）：
 * 返回全部命中、替换后文本、映射表和是否拦截。
 */
export interface PlaygroundResult {
  readonly detections: readonly Detection[];
  readonly blocked: boolean;
  readonly blockMessage?: string | undefined;
  readonly maskedText: string;
  readonly mappings: readonly SurrogateMappingEntry[];
  readonly reverseMap: ReadonlyMap<string, SurrogateMappingEntry>;
  readonly summary: SensitiveHitSummary;
}

export function runPlaygroundMask(
  text: string,
  policy: SensitivePolicyConfig,
  sessionKeyBytes: Uint8Array,
): PlaygroundResult {
  const compiled = compileRules(policy);
  const detections = detectSensitive(text, compiled);
  if (detections.length === 0) {
    return {
      detections: [],
      blocked: false,
      maskedText: text,
      mappings: [],
      reverseMap: new Map(),
      summary: emptySummary(),
    };
  }

  const blockedCounts: Record<string, number> = {};
  const labelByType = new Map<string, string>();
  const existingValues = new Set<string>();
  for (const d of detections) {
    labelByType.set(d.category, d.label);
    existingValues.add(d.original);
    existingValues.add(normalizeValue(d.type, d.original));
    if (d.action === 'block') inc(blockedCounts, d.category);
  }

  const customDictById = new Map<string, CustomDictRule>();
  for (const r of policy.custom) {
    if (r.kind === 'dictionary') customDictById.set(r.id, r);
  }

  const genCtx = {
    sessionKey: sessionKeyBytes,
    policy,
    existingValues,
    placeholderCounters: new Map<string, number>(),
    assignedByNormKey: new Map<string, string>(),
  };

  const reverseMap = new Map<string, SurrogateMappingEntry>();
  const mappings: SurrogateMappingEntry[] = [];
  const surrogateCounts: Record<string, number> = {};
  const maskedCounts: Record<string, number> = {};
  const loggedCounts: Record<string, number> = {};
  let totalProtected = 0;

  let cursor = 0;
  let maskedText = '';
  for (const d of detections) {
    maskedText += text.slice(cursor, d.start);
    cursor = d.end;

    if (d.action === 'log') {
      maskedText += d.original;
      inc(loggedCounts, d.category);
    } else if (d.action === 'block') {
      maskedText += partialMask(d.type, d.original);
      totalProtected += 1;
    } else if (d.action === 'mask') {
      maskedText += partialMask(d.type, d.original);
      inc(maskedCounts, d.category);
      totalProtected += 1;
    } else {
      const customRule = d.customRuleId ? customDictById.get(d.customRuleId) : undefined;
      const replacement = generateReplacement(
        {
          type: d.type,
          label: d.label,
          original: d.original,
          action: d.action,
          ...(customRule !== undefined ? { customRule } : {}),
        },
        genCtx,
      );
      maskedText += replacement;
      existingValues.add(replacement);
      const entry: SurrogateMappingEntry = {
        type: d.type,
        category: d.category,
        original: d.original,
        surrogate: replacement,
        action: d.action,
      };
      if (!reverseMap.has(replacement)) {
        reverseMap.set(replacement, entry);
        mappings.push(entry);
      }
      inc(surrogateCounts, d.category);
      totalProtected += 1;
    }
  }
  maskedText += text.slice(cursor);

  const blocked = Object.keys(blockedCounts).length > 0;
  return {
    detections,
    blocked,
    ...(blocked ? { blockMessage: formatBlockMessage(blockedCounts, labelByType) } : {}),
    maskedText,
    mappings,
    reverseMap,
    summary: {
      surrogate: surrogateCounts,
      downgraded: {},
      masked: maskedCounts,
      logged: loggedCounts,
      totalProtected,
      ...(blocked ? { blocked: blockedCounts } : {}),
    },
  };
}

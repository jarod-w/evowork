/**
 * 流式 SSE 与 ResponsesEvent 敏感信息还原（26 §7）。
 *
 * 核心保证：
 *   1. 跨任意 delta 切分点还原结果与整段还原 100% 一致；
 *   2. 同一输出条目的所有 delta 拼接逐字等于 `.done` 及 `output_item.done` / `response.completed`；
 *   3. 号码类支持常见分隔符变体（如 `139-5506-2184` → `138-1234-5678`），保留模型使用的分隔格式；
 *   4. JSON 工具调用参数缓冲至 `.done`，解析后只还原字符串值（自动解码 `\uXXXX`），再序列化补发 delta + done。
 */

import { AhoCorasick, type AcMatch, type AcPattern } from './aho-corasick.js';
import type { StreamRestorer, SurrogateMappingEntry } from './types.js';

const MAX_PENDING_CHARS = 16_384;

function formatByGroups(clean: string, groups: readonly number[], sep: string): string {
  const parts: string[] = [];
  let idx = 0;
  for (const size of groups) {
    if (idx >= clean.length) break;
    parts.push(clean.slice(idx, idx + size));
    idx += size;
  }
  if (idx < clean.length) parts.push(clean.slice(idx));
  return parts.join(sep);
}

function expandVariants(entry: SurrogateMappingEntry): AcPattern<string>[] {
  const seen = new Map<string, string>();
  const add = (pattern: string, replacement: string): void => {
    if (pattern.length === 0 || seen.has(pattern)) return;
    seen.set(pattern, replacement);
  };

  // 1. 精确原样映射始终优先
  add(entry.surrogate, entry.original);

  // 2. 号码类常见分隔符变体（SD-Q15：支持完整值与分隔符变体，不做局部尾号还原）
  if (entry.type === 'cn_mobile') {
    const cleanSur = entry.surrogate.replace(/[\s.-]/g, '');
    const cleanOrig = entry.original.replace(/[\s.-]/g, '');
    if (cleanSur.length === 11 && cleanOrig.length === 11) {
      add(cleanSur, cleanOrig);
      for (const sep of ['-', ' ', '.']) {
        add(formatByGroups(cleanSur, [3, 4, 4], sep), formatByGroups(cleanOrig, [3, 4, 4], sep));
        add(formatByGroups(cleanSur, [4, 4, 3], sep), formatByGroups(cleanOrig, [4, 4, 3], sep));
      }
    }
  } else if (entry.type === 'bank_card') {
    const cleanSur = entry.surrogate.replace(/[\s.-]/g, '');
    const cleanOrig = entry.original.replace(/[\s.-]/g, '');
    if (cleanSur.length >= 16 && cleanOrig.length === cleanSur.length) {
      add(cleanSur, cleanOrig);
      for (const sep of ['-', ' ', '.']) {
        add(
          formatByGroups(cleanSur, [4, 4, 4, 4, 4], sep),
          formatByGroups(cleanOrig, [4, 4, 4, 4, 4], sep),
        );
      }
    }
  } else if (entry.type === 'cn_id_card') {
    const cleanSur = entry.surrogate.replace(/[\s-]/g, '');
    const cleanOrig = entry.original.replace(/[\s-]/g, '');
    if (cleanSur.length === 18 && cleanOrig.length === 18) {
      add(cleanSur, cleanOrig);
      for (const sep of ['-', ' ']) {
        add(formatByGroups(cleanSur, [6, 8, 4], sep), formatByGroups(cleanOrig, [6, 8, 4], sep));
        add(
          formatByGroups(cleanSur, [6, 4, 4, 4], sep),
          formatByGroups(cleanOrig, [6, 4, 4, 4], sep),
        );
      }
    }
  } else if (entry.type === 'cn_landline') {
    const surSep = entry.surrogate.search(/[- ]/);
    const origSep = entry.original.search(/[- ]/);
    if (surSep > 0 && origSep > 0) {
      const surArea = entry.surrogate.slice(0, surSep);
      const surLocal = entry.surrogate.slice(surSep + 1);
      const origArea = entry.original.slice(0, origSep);
      const origLocal = entry.original.slice(origSep + 1);
      add(`${surArea}-${surLocal}`, `${origArea}-${origLocal}`);
      add(`${surArea} ${surLocal}`, `${origArea} ${origLocal}`);
      add(`${surArea}${surLocal}`, `${origArea}${origLocal}`);
    }
  }

  return Array.from(seen.entries()).map(([pattern, value]) => ({ pattern, value }));
}

export function buildRestoreAutomaton(
  reverseMap: ReadonlyMap<string, SurrogateMappingEntry>,
): AhoCorasick<string> {
  const patterns: AcPattern<string>[] = [];
  const dedup = new Set<string>();
  for (const entry of reverseMap.values()) {
    for (const variant of expandVariants(entry)) {
      if (dedup.has(variant.pattern)) continue;
      dedup.add(variant.pattern);
      patterns.push(variant);
    }
  }
  return new AhoCorasick(patterns);
}

/** 选出最长优先、按位置非重叠的匹配，并执行整段替换。 */
function applyMatches(text: string, matches: readonly AcMatch<string>[]): string {
  if (matches.length === 0) return text;
  const ranked = [...matches].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    return b.end - b.start - (a.end - a.start);
  });
  const chosen: AcMatch<string>[] = [];
  let lastEnd = 0;
  for (const m of ranked) {
    if (m.start < lastEnd) continue;
    chosen.push(m);
    lastEnd = m.end;
  }
  let cursor = 0;
  let out = '';
  for (const m of chosen) {
    out += text.slice(cursor, m.start);
    out += m.value;
    cursor = m.end;
  }
  out += text.slice(cursor);
  return out;
}

export function restorePlainText(
  text: string,
  reverseMap: ReadonlyMap<string, SurrogateMappingEntry>,
): string {
  if (!text || reverseMap.size === 0) return text;
  const ac = buildRestoreAutomaton(reverseMap);
  return applyMatches(text, ac.search(text));
}

/** 单路文本流还原器：扣住尾部最长可能前缀，保障任意切分点还原一致。 */
export class StreamingTextRestorer {
  private pending = '';
  private accumulated = '';

  constructor(private readonly ac: AhoCorasick<string>) {}

  push(chunk: string): string {
    if (!chunk) return '';
    if (this.ac.empty) {
      this.accumulated += chunk;
      return chunk;
    }
    this.pending += chunk;

    // 异常超长未结束流的防无限扣留保护（26 §13）
    if (this.pending.length > MAX_PENDING_CHARS) {
      const cut = this.pending.length - Math.max(0, this.ac.maxPatternLength - 1);
      const head = this.pending.slice(0, cut);
      this.pending = this.pending.slice(cut);
      const restored = applyMatches(head, this.ac.search(head));
      this.accumulated += restored;
      return restored;
    }

    const tailHold = this.ac.trailingPrefixLength(this.pending);
    let safeCut = this.pending.length - tailHold;
    if (safeCut <= 0) return '';

    const matches = this.ac.search(this.pending);
    for (const m of matches) {
      if (m.start < safeCut && m.end > safeCut) {
        safeCut = Math.min(safeCut, m.start);
      }
    }
    if (safeCut <= 0) return '';

    const head = this.pending.slice(0, safeCut);
    this.pending = this.pending.slice(safeCut);
    const headMatches = matches.filter((m) => m.end <= safeCut);
    const restored = applyMatches(head, headMatches);
    this.accumulated += restored;
    return restored;
  }

  flush(): string {
    if (this.pending.length === 0) return '';
    const tail = this.pending;
    this.pending = '';
    const restored = this.ac.empty ? tail : applyMatches(tail, this.ac.search(tail));
    this.accumulated += restored;
    return restored;
  }

  get totalRestored(): string {
    return this.accumulated;
  }
}

function restoreJsonString(raw: string, ac: AhoCorasick<string>): string {
  if (ac.empty || !raw) return raw;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return applyMatches(raw, ac.search(raw));
  }
  if (!parsed || typeof parsed !== 'object') {
    return applyMatches(raw, ac.search(raw));
  }

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return applyMatches(node, ac.search(node));
    }
    if (Array.isArray(node)) {
      return node.map(walk);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = walk(v);
      }
      return out;
    }
    return node;
  };
  return JSON.stringify(walk(parsed));
}

function restoreOutputItem(
  rawItem: Record<string, unknown>,
  ac: AhoCorasick<string>,
  restoredTextByKey: ReadonlyMap<string, string>,
  restoredArgsByKey: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const item = JSON.parse(JSON.stringify(rawItem)) as Record<string, unknown>;
  const itemId = typeof item.id === 'string' ? item.id : '';

  if (item.type === 'message' && Array.isArray(item.content)) {
    for (let idx = 0; idx < item.content.length; idx += 1) {
      const part = item.content[idx];
      if (!part || typeof part !== 'object') continue;
      const p = part as Record<string, unknown>;
      if (typeof p.text === 'string') {
        const key = `output_text:${itemId}:${idx}`;
        p.text = restoredTextByKey.get(key) ?? applyMatches(p.text, ac.search(p.text));
      }
    }
  } else if (item.type === 'function_call' && typeof item.arguments === 'string') {
    const key = itemId || (typeof item.call_id === 'string' ? item.call_id : '');
    item.arguments =
      (key ? restoredArgsByKey.get(key) : undefined) ?? restoreJsonString(item.arguments, ac);
  } else if (item.type === 'reasoning') {
    if (Array.isArray(item.summary)) {
      for (let idx = 0; idx < item.summary.length; idx += 1) {
        const part = item.summary[idx];
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string'
        ) {
          const p = part as Record<string, unknown>;
          const key = `reasoning_summary:${itemId}:${idx}`;
          p.text =
            restoredTextByKey.get(key) ??
            applyMatches(p.text as string, ac.search(p.text as string));
        }
      }
    }
    if (Array.isArray(item.content)) {
      for (let idx = 0; idx < item.content.length; idx += 1) {
        const part = item.content[idx];
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string'
        ) {
          const p = part as Record<string, unknown>;
          const key = `reasoning_text:${itemId}:${idx}`;
          p.text =
            restoredTextByKey.get(key) ??
            applyMatches(p.text as string, ac.search(p.text as string));
        }
      }
    }
  }

  return item;
}

/**
 * 创建整条 Responses SSE 事件流的还原器（26 §7.2–7.4）。
 */
export function createStreamRestorer(
  reverseMap: ReadonlyMap<string, SurrogateMappingEntry>,
): StreamRestorer {
  const ac = buildRestoreAutomaton(reverseMap);
  const textStreams = new Map<
    string,
    {
      readonly restorer: StreamingTextRestorer;
      readonly deltaTemplate: Record<string, unknown>;
    }
  >();
  const restoredTextByKey = new Map<string, string>();
  const argBuffers = new Map<
    string,
    {
      raw: string;
      readonly deltaTemplate: Record<string, unknown>;
    }
  >();
  const restoredArgsByKey = new Map<string, string>();

  const streamKey = (kind: string, event: Record<string, unknown>): string => {
    const itemId = typeof event.item_id === 'string' ? event.item_id : '';
    const idx =
      typeof event.content_index === 'number'
        ? event.content_index
        : typeof event.summary_index === 'number'
          ? event.summary_index
          : 0;
    return `${kind}:${itemId}:${idx}`;
  };

  const handleTextDelta = (
    kind: string,
    event: Record<string, unknown>,
  ): Record<string, unknown>[] => {
    const delta = typeof event.delta === 'string' ? event.delta : '';
    const key = streamKey(kind, event);
    let slot = textStreams.get(key);
    if (!slot) {
      slot = { restorer: new StreamingTextRestorer(ac), deltaTemplate: { ...event } };
      textStreams.set(key, slot);
    }
    const emitted = slot.restorer.push(delta);
    if (!emitted) return [];
    return [{ ...event, delta: emitted }];
  };

  const handleTextDone = (
    kind: string,
    event: Record<string, unknown>,
  ): Record<string, unknown>[] => {
    const key = streamKey(kind, event);
    const slot = textStreams.get(key);
    const out: Record<string, unknown>[] = [];
    let finalText: string;

    if (slot) {
      const tail = slot.restorer.flush();
      if (tail) {
        out.push({ ...slot.deltaTemplate, delta: tail });
      }
      finalText = slot.restorer.totalRestored;
      textStreams.delete(key);
    } else {
      const rawText = typeof event.text === 'string' ? event.text : '';
      finalText = applyMatches(rawText, ac.search(rawText));
    }

    restoredTextByKey.set(key, finalText);
    out.push({ ...event, text: finalText });
    return out;
  };

  return {
    processEvent(event: Record<string, unknown>): Record<string, unknown>[] {
      if (ac.empty) return [event];
      const type = event.type;

      // 1. 文本流 delta / done
      if (type === 'response.output_text.delta') {
        return handleTextDelta('output_text', event);
      }
      if (type === 'response.output_text.done') {
        return handleTextDone('output_text', event);
      }
      if (type === 'response.reasoning_summary_text.delta') {
        return handleTextDelta('reasoning_summary', event);
      }
      if (type === 'response.reasoning_summary_text.done') {
        return handleTextDone('reasoning_summary', event);
      }
      if (type === 'response.reasoning_text.delta') {
        return handleTextDelta('reasoning_text', event);
      }
      if (type === 'response.reasoning_text.done') {
        return handleTextDone('reasoning_text', event);
      }

      // 2. 工具调用参数（缓冲至 done，解析 JSON 只还原字符串值后补发 delta + done）
      if (type === 'response.function_call_arguments.delta') {
        const key =
          typeof event.item_id === 'string'
            ? event.item_id
            : typeof event.call_id === 'string'
              ? event.call_id
              : 'default';
        const delta = typeof event.delta === 'string' ? event.delta : '';
        const existing = argBuffers.get(key);
        if (existing) {
          existing.raw += delta;
        } else {
          argBuffers.set(key, { raw: delta, deltaTemplate: { ...event } });
        }
        return [];
      }
      if (type === 'response.function_call_arguments.done') {
        const key =
          typeof event.item_id === 'string'
            ? event.item_id
            : typeof event.call_id === 'string'
              ? event.call_id
              : 'default';
        const buf = argBuffers.get(key);
        const rawArgs = typeof event.arguments === 'string' ? event.arguments : (buf?.raw ?? '');
        const restoredArgs = restoreJsonString(rawArgs, ac);
        restoredArgsByKey.set(key, restoredArgs);
        argBuffers.delete(key);

        const out: Record<string, unknown>[] = [];
        if (buf && restoredArgs.length > 0) {
          out.push({ ...buf.deltaTemplate, delta: restoredArgs });
        }
        out.push({ ...event, arguments: restoredArgs });
        return out;
      }

      // 3. output_item.added / output_item.done（内核写历史真源）
      if (
        (type === 'response.output_item.added' || type === 'response.output_item.done') &&
        event.item &&
        typeof event.item === 'object'
      ) {
        return [
          {
            ...event,
            item: restoreOutputItem(
              event.item as Record<string, unknown>,
              ac,
              restoredTextByKey,
              restoredArgsByKey,
            ),
          },
        ];
      }

      // 4. response.completed（含完整 output 数组）
      if (type === 'response.completed' && event.response && typeof event.response === 'object') {
        const resp = event.response as Record<string, unknown>;
        if (Array.isArray(resp.output)) {
          const restoredOutput = resp.output.map((item) =>
            item && typeof item === 'object'
              ? restoreOutputItem(
                  item as Record<string, unknown>,
                  ac,
                  restoredTextByKey,
                  restoredArgsByKey,
                )
              : item,
          );
          return [{ ...event, response: { ...resp, output: restoredOutput } }];
        }
        return [event];
      }

      // 5. response.failed（上游报错可能复述仿真输入）
      if (type === 'response.failed' && event.response && typeof event.response === 'object') {
        const resp = event.response as Record<string, unknown>;
        if (resp.error && typeof resp.error === 'object') {
          const err = resp.error as Record<string, unknown>;
          if (typeof err.message === 'string') {
            return [
              {
                ...event,
                response: {
                  ...resp,
                  error: { ...err, message: applyMatches(err.message, ac.search(err.message)) },
                },
              },
            ];
          }
        }
      }

      return [event];
    },

    flush(): Record<string, unknown>[] {
      const out: Record<string, unknown>[] = [];
      for (const [key, slot] of textStreams.entries()) {
        const tail = slot.restorer.flush();
        if (tail) {
          out.push({ ...slot.deltaTemplate, delta: tail });
        }
        restoredTextByKey.set(key, slot.restorer.totalRestored);
      }
      textStreams.clear();

      for (const [key, buf] of argBuffers.entries()) {
        const restored = restoreJsonString(buf.raw, ac);
        if (restored) {
          out.push({ ...buf.deltaTemplate, delta: restored });
        }
        restoredArgsByKey.set(key, restored);
      }
      argBuffers.clear();
      return out;
    },

    restoreText(text: string): string {
      if (ac.empty || !text) return text;
      return applyMatches(text, ac.search(text));
    },
  };
}

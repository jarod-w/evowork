/**
 * Aho-Corasick 多模式匹配自动机。
 *
 * 两处共用：
 *   1. 自定义词典的高速多词检测（支持大小写不敏感）；
 *   2. 流式 SSE 还原（同时支持完整匹配和尾部最长可能前缀扣留长度计算）。
 */

export interface AcPattern<T> {
  readonly pattern: string;
  readonly value: T;
}

export interface AcMatch<T> {
  readonly start: number;
  readonly end: number;
  readonly pattern: string;
  readonly value: T;
}

interface AcNode<T> {
  readonly next: Map<string, number>;
  fail: number;
  readonly outputs: AcPattern<T>[];
  readonly depth: number;
}

export class AhoCorasick<T> {
  private readonly nodes: AcNode<T>[];
  readonly maxPatternLength: number;
  private readonly caseInsensitive: boolean;

  constructor(patterns: readonly AcPattern<T>[], options?: { caseInsensitive?: boolean }) {
    this.caseInsensitive = options?.caseInsensitive ?? false;
    this.nodes = [{ next: new Map(), fail: 0, outputs: [], depth: 0 }];
    let maxLen = 0;

    for (const item of patterns) {
      if (item.pattern.length === 0) continue;
      const key = this.caseInsensitive ? item.pattern.toLowerCase() : item.pattern;
      if (key.length > maxLen) maxLen = key.length;
      let state = 0;
      for (let i = 0; i < key.length; i += 1) {
        const ch = key[i]!;
        let nextState = this.nodes[state]!.next.get(ch);
        if (nextState === undefined) {
          nextState = this.nodes.length;
          this.nodes.push({ next: new Map(), fail: 0, outputs: [], depth: i + 1 });
          this.nodes[state]!.next.set(ch, nextState);
        }
        state = nextState;
      }
      this.nodes[state]!.outputs.push(item);
    }

    this.maxPatternLength = maxLen;

    // BFS 构建失配指针
    const queue: number[] = [];
    for (const child of this.nodes[0]!.next.values()) {
      this.nodes[child]!.fail = 0;
      queue.push(child);
    }

    let head = 0;
    while (head < queue.length) {
      const current = queue[head]!;
      head += 1;
      const node = this.nodes[current]!;
      for (const [ch, child] of node.next.entries()) {
        queue.push(child);
        let f = node.fail;
        while (f !== 0 && !this.nodes[f]!.next.has(ch)) {
          f = this.nodes[f]!.fail;
        }
        const target = this.nodes[f]!.next.get(ch) ?? 0;
        this.nodes[child]!.fail = target;
        const failOutputs = this.nodes[target]!.outputs;
        if (failOutputs.length > 0) {
          this.nodes[child]!.outputs.push(...failOutputs);
        }
      }
    }
  }

  get empty(): boolean {
    return this.maxPatternLength === 0;
  }

  /** 返回全部命中，按起始位置升序、长度降序。 */
  search(text: string): AcMatch<T>[] {
    if (this.empty || text.length === 0) return [];
    const haystack = this.caseInsensitive ? text.toLowerCase() : text;
    const matches: AcMatch<T>[] = [];
    let state = 0;

    for (let i = 0; i < haystack.length; i += 1) {
      const ch = haystack[i]!;
      while (state !== 0 && !this.nodes[state]!.next.has(ch)) {
        state = this.nodes[state]!.fail;
      }
      state = this.nodes[state]!.next.get(ch) ?? 0;
      const outputs = this.nodes[state]!.outputs;
      if (outputs.length > 0) {
        for (const out of outputs) {
          const end = i + 1;
          const start = end - out.pattern.length;
          matches.push({ start, end, pattern: out.pattern, value: out.value });
        }
      }
    }
    return matches;
  }

  /**
   * 计算文本末尾有多少字符仍是自动机中某个模式的前缀（供流式还原扣留尾部）。
   * 只需跟踪到达文本末尾时的当前状态深度即可在 O(n) 内得出精确扣留长度。
   */
  trailingPrefixLength(text: string): number {
    if (this.empty || text.length === 0) return 0;
    const haystack = this.caseInsensitive ? text.toLowerCase() : text;
    const startIdx = Math.max(0, haystack.length - this.maxPatternLength);
    let state = 0;
    for (let i = startIdx; i < haystack.length; i += 1) {
      const ch = haystack[i]!;
      while (state !== 0 && !this.nodes[state]!.next.has(ch)) {
        state = this.nodes[state]!.fail;
      }
      state = this.nodes[state]!.next.get(ch) ?? 0;
    }
    // 如果停在叶子且没有后续边，沿 fail 链向上找最近可继续延展的前缀
    let s = state;
    while (s !== 0 && this.nodes[s]!.next.size === 0) {
      s = this.nodes[s]!.fail;
    }
    return this.nodes[s]!.depth;
  }
}

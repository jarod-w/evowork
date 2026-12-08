/**
 * AX 树增量 Diff（12 §5.1 / §5.4）。
 *
 * 仅在内存中对同一应用同一窗口的连续观测做行级增量比较，不落盘、不进审计。
 * 当没有基线、窗口切换、显式关闭 diff 或差异体积接近全量时自动回退全量快照。
 */
export interface AxDiffResult {
  readonly full: boolean;
  readonly unchanged?: boolean;
  readonly base_state_id?: string;
  readonly reason:
    'NO_BASELINE' | 'WINDOW_CHANGED' | 'DIFF_DISABLED' | 'DIFF_TOO_LARGE' | 'UNCHANGED' | 'DIFF';
  readonly text: string;
}

export function computeAxDiff(options: {
  readonly previousText?: string | undefined;
  readonly currentText: string;
  readonly baseStateId?: string | undefined;
  readonly disableDiff?: boolean | undefined;
  readonly windowChanged?: boolean | undefined;
}): AxDiffResult {
  const { previousText, currentText, baseStateId, disableDiff, windowChanged } = options;
  if (disableDiff) {
    return { full: true, reason: 'DIFF_DISABLED', text: currentText };
  }
  if (!previousText || !baseStateId) {
    return { full: true, reason: 'NO_BASELINE', text: currentText };
  }
  if (windowChanged) {
    return { full: true, reason: 'WINDOW_CHANGED', text: currentText };
  }
  if (previousText === currentText) {
    return {
      full: false,
      unchanged: true,
      base_state_id: baseStateId,
      reason: 'UNCHANGED',
      text: '(画面元素未变化)',
    };
  }

  const prevLines = previousText.split('\n');
  const currLines = currentText.split('\n');
  const prevCounts = new Map<string, number>();
  for (const line of prevLines) prevCounts.set(line, (prevCounts.get(line) ?? 0) + 1);
  const currCounts = new Map<string, number>();
  for (const line of currLines) currCounts.set(line, (currCounts.get(line) ?? 0) + 1);

  const removed: string[] = [];
  const added: string[] = [];
  const remainingPrev = new Map(prevCounts);
  for (const line of currLines) {
    const count = remainingPrev.get(line) ?? 0;
    if (count > 0) remainingPrev.set(line, count - 1);
    else added.push(`+ ${line}`);
  }
  const remainingCurr = new Map(currCounts);
  for (const line of prevLines) {
    const count = remainingCurr.get(line) ?? 0;
    if (count > 0) remainingCurr.set(line, count - 1);
    else removed.push(`- ${line}`);
  }

  const diffText = [...removed, ...added].join('\n');
  if (
    diffText.length === 0 ||
    currentText.length === 0 ||
    diffText.length >= Math.floor(currentText.length * 0.75)
  ) {
    return { full: true, reason: 'DIFF_TOO_LARGE', text: currentText };
  }
  return {
    full: false,
    unchanged: false,
    base_state_id: baseStateId,
    reason: 'DIFF',
    text: diffText,
  };
}

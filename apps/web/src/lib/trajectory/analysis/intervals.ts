export interface Interval {
  start: number;
  end: number;
}
export const lengthMs = (span: Interval) => span.end - span.start;

export function contains(range: Interval, point: number) {
  return point >= range.start && point < range.end;
}

// 零时长是已知的点，保留样本但不增加并发。
export function clip(span: Interval, range?: Interval): Interval | null {
  if (span.start > span.end) return null;
  if (!range) return span;
  if (span.start === span.end) return contains(range, span.start) ? span : null;
  const start = Math.max(range.start, span.start);
  const end = Math.min(range.end, span.end);
  return end > start ? { start, end } : null;
}
export function union(spans: readonly Interval[]) {
  const result: Interval[] = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    if (span.end <= span.start) continue;
    const last = result.at(-1);
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else result.push({ ...span });
  }
  return result;
}
export const sumMs = (spans: readonly Interval[]) =>
  spans.reduce((total, span) => total + lengthMs(span), 0);

export function concurrency(threads: Map<string, Interval[]>) {
  const changes = new Map<number, number>();
  for (const ranges of threads.values()) {
    for (const { start, end } of union(ranges)) {
      changes.set(start, (changes.get(start) ?? 0) + 1);
      changes.set(end, (changes.get(end) ?? 0) - 1);
    }
  }
  let active = 0,
    peak = 0;
  for (const [, delta] of [...changes].sort(([a], [b]) => a - b)) {
    active += delta;
    peak = Math.max(peak, active);
  }
  return peak;
}

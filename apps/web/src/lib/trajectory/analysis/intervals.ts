export interface Interval {
  start: number;
  end: number;
}
export const lengthMs = (span: Interval) => span.end - span.start;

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

export function overlap(spans: readonly Interval[]) {
  const changes = new Map<number, number>();
  for (const { start, end } of spans) {
    if (end <= start) continue;
    changes.set(start, (changes.get(start) ?? 0) + 1);
    changes.set(end, (changes.get(end) ?? 0) - 1);
  }
  const ranges: Interval[] = [];
  let active = 0,
    peak = 0,
    previous = 0;
  for (const [instant, delta] of [...changes].sort(([a], [b]) => a - b)) {
    if (active > 1) ranges.push({ start: previous, end: instant });
    previous = instant;
    active += delta;
    peak = Math.max(peak, active);
  }
  return { peak, ranges: union(ranges) };
}

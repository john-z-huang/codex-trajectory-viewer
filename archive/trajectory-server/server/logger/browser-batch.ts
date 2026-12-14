import { validBrowserInput } from "./browser-input.js";
import { isRecord, safeId, safeNumber, safeTime } from "./values.js";
import type { LoggerContext } from "./types.js";

type Enqueue = (
  event: string,
  fields: Record<string, unknown>,
  context: LoggerContext,
) => Promise<boolean>;
type BrowserEvent = Record<string, unknown> & {
  event: string;
  client_id: string;
  event_id: string;
};
type BatchResult = { accepted: number; duplicate: number; rejected: number };
type PendingEvent = { key: string; promise: Promise<boolean> };
type SeenEvent = { expires: number; completed: boolean };
type RateWindow = { start: number; count: number };

function isBrowserEvent(raw: unknown): raw is BrowserEvent {
  if (!isRecord(raw) || typeof raw.event !== "string") return false;
  if (!safeId(raw.client_id) || !safeId(raw.event_id)) return false;
  return validBrowserInput(raw, raw.event);
}

function eventContext(input: BrowserEvent): LoggerContext {
  return {
    operation_id: safeId(input.operation_id) ? input.operation_id : undefined,
    request_id: safeId(input.request_id) ? input.request_id : undefined,
    client_id: input.client_id,
    tab_id: safeId(input.tab_id) ? input.tab_id : undefined,
    client_time: safeTime(input.client_time) ? input.client_time : undefined,
    client_seq: safeNumber(input.client_seq),
    event_id: input.event_id,
  };
}

/** 去重占位覆盖写入过程；失败后释放占位，允许相同事件重试。 */
export class BrowserBatchReceiver {
  private readonly seenEvents = new Map<string, SeenEvent>();
  private readonly rateWindows = new Map<string, RateWindow>();

  constructor(
    private readonly enqueue: Enqueue,
    private readonly now: () => number,
  ) {}

  private pruneExpired(now: number): void {
    for (const [key, seen] of this.seenEvents)
      if (seen.expires <= now) this.seenEvents.delete(key);
  }

  private reserveEvent(key: string, now: number): boolean {
    if (this.seenEvents.size >= 4096) {
      const evictable = [...this.seenEvents].find(
        ([, seen]) => seen.completed,
      )?.[0];
      if (!evictable) return false;
      this.seenEvents.delete(evictable);
    }
    this.seenEvents.set(key, { expires: now + 10 * 60_000, completed: false });
    return true;
  }

  private rateAllows(clientId: string): boolean {
    const now = this.now();
    if (this.rateWindows.size > 2048) {
      for (const [key, window] of this.rateWindows)
        if (now - window.start >= 60_000) this.rateWindows.delete(key);
      if (this.rateWindows.size > 2048 && !this.rateWindows.has(clientId))
        return false;
    }
    const total = this.rateWindow("*", now);
    const client = this.rateWindow(clientId, now);
    if (total.count + 1 > 3000 || client.count + 1 > 300) return false;
    total.count += 1;
    client.count += 1;
    this.rateWindows.set("*", total);
    this.rateWindows.set(clientId, client);
    return true;
  }

  private rateWindow(key: string, now: number): RateWindow {
    const window = this.rateWindows.get(key) ?? { start: now, count: 0 };
    if (now - window.start >= 60_000) {
      window.start = now;
      window.count = 0;
    }
    return window;
  }

  private admit(input: BrowserEvent, now: number): PendingEvent | null {
    const key = `${input.client_id}:${input.event_id}`;
    if (this.seenEvents.has(key)) return null;
    if (!this.reserveEvent(key, now)) return null;
    if (!this.rateAllows(input.client_id)) {
      this.seenEvents.delete(key);
      return null;
    }
    return {
      key,
      promise: this.enqueue(input.event, input, eventContext(input)),
    };
  }

  private async settle(pending: PendingEvent[]): Promise<number> {
    const settled = await Promise.all(
      pending.map(async ({ key, promise }) => ({
        key,
        success: await promise,
      })),
    );
    let accepted = 0;
    for (const item of settled) {
      if (!item.success) {
        this.seenEvents.delete(item.key);
        continue;
      }
      accepted += 1;
      const seen = this.seenEvents.get(item.key);
      if (seen) seen.completed = true;
    }
    return accepted;
  }

  async accept(events: unknown[]): Promise<BatchResult> {
    const now = this.now();
    this.pruneExpired(now);
    const result = { accepted: 0, duplicate: 0, rejected: 0 };
    const pending: PendingEvent[] = [];
    for (const raw of events.slice(0, 50)) {
      const input = isBrowserEvent(raw) ? raw : null;
      if (
        input &&
        this.seenEvents.get(`${input.client_id}:${input.event_id}`)?.completed
      ) {
        result.duplicate += 1;
        continue;
      }
      const admitted = input ? this.admit(input, now) : null;
      if (admitted) pending.push(admitted);
      else result.rejected += 1;
    }
    result.accepted = await this.settle(pending);
    result.rejected += pending.length - result.accepted;
    return result;
  }
}

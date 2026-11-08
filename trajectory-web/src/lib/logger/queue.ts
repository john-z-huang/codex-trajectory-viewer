import type { BrowserEvent, LogBatch } from "./model.ts";

const MAX_BATCH_EVENTS = 50;
const MAX_BATCH_BYTES = 64 * 1024;
const MAX_QUEUE_EVENTS = 200;
const MAX_QUEUE_BYTES = 256 * 1024;

function utf8Bytes(value: string) {
  return new TextEncoder().encode(value).byteLength;
}

export class BrowserLogQueue {
  private readonly items: { event: BrowserEvent; bytes: number }[] = [];
  private bytes = 0;
  private dropped = 0;

  get length() {
    return this.items.length;
  }

  enqueue(event: BrowserEvent): boolean {
    const bytes = utf8Bytes(JSON.stringify(event));
    if (bytes > MAX_BATCH_BYTES || !this.makeRoom(event, bytes)) {
      this.dropped += 1;
      return false;
    }
    this.items.push({ event, bytes });
    this.bytes += bytes;
    return true;
  }

  private makeRoom(event: BrowserEvent, bytes: number): boolean {
    while (
      this.items.length >= MAX_QUEUE_EVENTS ||
      this.bytes + bytes > MAX_QUEUE_BYTES
    ) {
      const lowest = this.items.findIndex(
        (item) => item.event.event !== "browser_error",
      );
      // 队列满时只允许错误事件淘汰最早的非错误事件，不淘汰已有错误事件。
      if (lowest < 0 || event.event !== "browser_error") return false;
      const [removed] = this.items.splice(lowest, 1);
      this.bytes -= removed.bytes;
      this.dropped += 1;
    }
    return true;
  }

  batch(): LogBatch {
    const events: BrowserEvent[] = [];
    let body = '{"events":[]}';
    for (const item of this.items) {
      if (events.length >= MAX_BATCH_EVENTS) break;
      const candidateBody = JSON.stringify({ events: [...events, item.event] });
      if (utf8Bytes(candidateBody) > MAX_BATCH_BYTES) break;
      events.push(item.event);
      body = candidateBody;
    }
    return { events, body };
  }

  remove(events: readonly BrowserEvent[]): void {
    const ids = new Set(events.map((event) => event.event_id));
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      if (!ids.has(this.items[index].event.event_id)) continue;
      this.bytes -= this.items[index].bytes;
      this.items.splice(index, 1);
    }
  }

  discard(events: readonly BrowserEvent[]): void {
    this.remove(events);
    this.dropped += events.length;
  }

  clear(): void {
    this.dropped += this.items.length;
    this.items.length = 0;
    this.bytes = 0;
  }

  status() {
    return {
      queued: this.items.length,
      queuedBytes: this.bytes,
      dropped: this.dropped,
    };
  }
}

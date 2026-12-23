import { constants } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import { locate, SourceError, type Roots } from "./location.js";
import { parse, Scope, supplement, type Supplement } from "./records.js";

interface Range {
  start: number;
  end: number;
  sequence: number;
}
interface Index {
  revision: string;
  partial: boolean;
  ranges: Map<string | null, Range[]>;
}
interface Request {
  id: string;
  path: string | null;
  turnIds: string[];
  first: boolean;
  last: boolean;
  seen?: string[];
  signal: AbortSignal;
}

async function revision(handle: FileHandle, file: string) {
  const info = await handle.stat({ bigint: true });
  const current = await stat(file, { bigint: true });
  if (
    info.dev !== current.dev ||
    info.ino !== current.ino ||
    !info.isFile() ||
    info.nlink !== 1n
  )
    throw new SourceError("历史文件已替换");
  return createHash("sha256")
    .update(
      [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":"),
    )
    .digest("hex");
}

// 同一文件句柄供索引和所有区间共用，避免为每个区间注册流的 close 监听器。
async function* chunks(handle: FileHandle, signal: AbortSignal, range?: Range) {
  let position = range?.start ?? 0;
  const end = range?.end ?? Infinity;
  const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, end - position));
  while (position < end) {
    signal.throwIfAborted();
    const length = Math.min(buffer.length, end - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    signal.throwIfAborted();
    if (!bytesRead) return;
    position += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

async function* lines(handle: FileHandle, signal: AbortSignal, range?: Range) {
  let start = range?.start ?? 0;
  let sequence = range?.sequence ?? 1;
  let pending = Buffer.alloc(0);
  for await (const chunk of chunks(handle, signal, range)) {
    const data = Buffer.concat([pending, chunk]);
    let offset = 0;
    for (let i = data.indexOf(10); i >= 0; i = data.indexOf(10, offset)) {
      const end = start + i - offset + 1;
      yield {
        start,
        end,
        sequence: sequence++,
        text: data.toString("utf8", offset, i),
      };
      start = end;
      offset = i + 1;
    }
    pending = data.subarray(offset);
  }
  if (pending.length)
    yield {
      start,
      end: start + pending.length,
      sequence,
      text: pending.toString(),
    };
}
function extend(index: Index, id: string | null, line: Range) {
  const spans = index.ranges.get(id) ?? [];
  const last = spans.at(-1);
  if (last?.end === line.start) last.end = line.end;
  else
    spans.push({ start: line.start, end: line.end, sequence: line.sequence });
  index.ranges.set(id, spans);
}
async function build(handle: FileHandle, request: Request, stamp: string) {
  const scope = new Scope(request.id);
  const index: Index = { revision: stamp, partial: false, ranges: new Map() };
  for await (const line of lines(handle, request.signal)) {
    if (!line.text.trim()) continue;
    const record = parse(line.text);
    if (!record) {
      index.partial = true;
      continue;
    }
    extend(index, scope.accept(record), line);
  }
  scope.verify();
  return index;
}
async function readRanges(
  handle: FileHandle,
  request: Request,
  [turnId, ranges]: [string | null, Range[]],
) {
  const rows: Supplement[] = [];
  for (const range of ranges) {
    for await (const line of lines(handle, request.signal, range)) {
      const record = parse(line.text);
      if (!record) throw new SourceError("历史记录读取期间发生变化");
      rows.push(
        supplement(record, {
          threadId: request.id,
          turnId,
          sequence: line.sequence,
        }),
      );
    }
  }

  return rows;
}
async function select(handle: FileHandle, index: Index, request: Request) {
  const turns = new Set(request.turnIds);
  const seen = new Set(request.seen);
  const selected = new Map<string | null, Supplement[]>();
  for (const [turnId, ranges] of index.ranges) {
    if (turnId === null && !request.first) continue;
    if (
      turnId !== null &&
      !turns.has(turnId) &&
      !(request.last && (request.first || request.seen) && !seen.has(turnId))
    )
      continue;
    selected.set(turnId, await readRanges(handle, request, [turnId, ranges]));
  }
  return selected;
}
export class HistoryCompat {
  private cache = new Map<string, Index>();
  constructor(private roots: Roots) {}
  private store(key: string, index: Index) {
    this.cache.delete(key);
    if (this.cache.size >= 8)
      this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, index);
  }
  async read(request: Request) {
    request.signal.throwIfAborted();
    const file = await locate(this.roots, request.id, request.path);
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stamp = await revision(handle, file);
      const key = JSON.stringify([request.id, file]);
      let index = this.cache.get(key);
      if (index?.revision !== stamp)
        index = await build(handle, request, stamp);
      const selected = await select(handle, index, request);
      request.signal.throwIfAborted();
      if ((await revision(handle, file)) !== stamp)
        throw new SourceError("历史文件已变化，请刷新");
      this.store(key, index);
      return { revision: stamp, partial: index.partial, selected };
    } finally {
      await handle.close();
    }
  }
}

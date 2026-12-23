import { constants } from "node:fs";
import { open, stat, type FileHandle } from "node:fs/promises";
import { createHash } from "node:crypto";
import { locate, SourceError, type Roots } from "./location.js";
import { decodeHistory } from "./compression.js";
import {
  parse,
  Scope,
  supplement,
  type RecordLine,
  type Supplement,
} from "./records.js";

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

function finishLine(pending: Buffer[], tail: Buffer) {
  if (!pending.length) return tail;
  pending.push(tail);
  const data = Buffer.concat(pending);
  pending.length = 0;
  return data;
}
async function* lines(source: AsyncIterable<Buffer>, range?: Range) {
  let start = range?.start ?? 0;
  let sequence = range?.sequence ?? 1;
  const pending: Buffer[] = [];
  for await (const chunk of source) {
    let offset = 0;
    for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, offset)) {
      const data = finishLine(pending, chunk.subarray(offset, i));
      const end = start + data.length + 1;
      yield { start, end, sequence: sequence++, text: data.toString("utf8") };
      start = end;
      offset = i + 1;
    }
    if (offset < chunk.length)
      pending.push(Buffer.from(chunk.subarray(offset)));
  }
  if (pending.length) {
    const data = Buffer.concat(pending);
    yield {
      start,
      end: start + data.length,
      sequence,
      text: data.toString("utf8"),
    };
  }
}
function extend(index: Index, id: string | null, line: Range) {
  const spans = index.ranges.get(id) ?? [];
  const last = spans.at(-1);
  if (last?.end === line.start) last.end = line.end;
  else
    spans.push({ start: line.start, end: line.end, sequence: line.sequence });
  index.ranges.set(id, spans);
}
async function scan(
  source: AsyncIterable<Buffer>,
  request: Request,
  accept: (id: string | null, line: Range, record: RecordLine) => void,
) {
  const scope = new Scope(request.id);
  let partial = false;
  for await (const line of lines(source)) {
    request.signal.throwIfAborted();
    if (!line.text.trim()) continue;
    const record = parse(line.text);
    if (!record) {
      partial = true;
      continue;
    }
    accept(scope.accept(record), line, record);
  }
  scope.verify();
  return partial;
}
async function build(handle: FileHandle, request: Request, stamp: string) {
  const index: Index = { revision: stamp, partial: false, ranges: new Map() };
  index.partial = await scan(
    chunks(handle, request.signal),
    request,
    (id, line) => extend(index, id, line),
  );
  return index;
}
async function readRanges(
  handle: FileHandle,
  request: Request,
  [turnId, ranges]: [string | null, Range[]],
) {
  const rows: Supplement[] = [];
  for (const range of ranges) {
    for await (const line of lines(
      chunks(handle, request.signal, range),
      range,
    )) {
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
function pageFilter(request: Request) {
  const turns = new Set(request.turnIds);
  const seen = new Set(request.seen);
  const includeRemaining =
    request.last && (request.first || request.seen !== undefined);
  return (id: string | null) =>
    id === null
      ? request.first
      : turns.has(id) || (includeRemaining && !seen.has(id));
}
async function select(handle: FileHandle, index: Index, request: Request) {
  const include = pageFilter(request);
  const selected = new Map<string | null, Supplement[]>();
  for (const [turnId, ranges] of index.ranges) {
    if (include(turnId))
      selected.set(turnId, await readRanges(handle, request, [turnId, ranges]));
  }
  return selected;
}
// 压缩帧不能按解压后的偏移量寻址。每页只保留目标记录，其余行仍须校验线程。
async function compressedPage(handle: FileHandle, request: Request) {
  const include = pageFilter(request);
  const selected = new Map<string | null, Supplement[]>();
  const partial = await decodeHistory(handle, request.signal, (source) =>
    scan(source, request, (turnId, line, record) => {
      if (!include(turnId)) return;
      const rows = selected.get(turnId) ?? [];
      rows.push(
        supplement(record, {
          threadId: request.id,
          turnId,
          sequence: line.sequence,
        }),
      );
      selected.set(turnId, rows);
    }),
  );
  return { selected, partial };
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
      if (!file.endsWith(".zst") && index?.revision !== stamp)
        index = await build(handle, request, stamp);
      const page = index
        ? {
            selected: await select(handle, index, request),
            partial: index.partial,
          }
        : await compressedPage(handle, request);
      request.signal.throwIfAborted();
      if ((await revision(handle, file)) !== stamp)
        throw new SourceError("历史文件已变化，请刷新");
      if (index) this.store(key, index);
      return { revision: stamp, ...page };
    } finally {
      await handle.close();
    }
  }
}

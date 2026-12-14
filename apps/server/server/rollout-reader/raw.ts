import {
  asReadError,
  RolloutReaderError,
  staleRevision,
  throwIfAborted,
} from "./errors.js";
import { assertStable, readBuffer } from "./file-access.js";
import type { RolloutIndexStore } from "./index-store.js";
import { lineSpan } from "./lines.js";
import { READ_CHUNK_BYTES, ROLLOUT_MAX_RAW_CHUNK_BYTES } from "./limits.js";
import type {
  IndexedRead,
  LineSpan,
  ReadRequest,
  RolloutRawChunk,
} from "./model.js";
import { isUtf8Boundary, safeUtf8PrefixLength } from "./utf8.js";

async function requiredSpan(
  context: IndexedRead,
  lineNumber: number,
): Promise<LineSpan> {
  const span = await lineSpan(context, lineNumber);
  if (!span)
    throw new RolloutReaderError(404, "line_not_found", "指定的轨迹行不存在。");
  return span;
}

async function validateOffset(
  context: IndexedRead,
  span: LineSpan,
  offset: number,
): Promise<void> {
  if (offset > span.byteLength)
    throw new RolloutReaderError(
      416,
      "offset_out_of_range",
      "原文偏移超出该行范围。",
    );
  if (offset <= 0 || offset >= span.byteLength) return;
  const prefixStart = Math.max(0, offset - 3);
  const length = Math.min(4, span.byteLength - prefixStart);
  const prefix = await readBuffer(
    context.opened.handle,
    { position: span.startOffset + prefixStart, length },
    context.signal,
  );
  if (!isUtf8Boundary(prefix, offset - prefixStart))
    throw new RolloutReaderError(
      416,
      "offset_not_utf8_boundary",
      "原文偏移必须落在 UTF-8 字符边界上。",
    );
}

export async function readRawChunk(
  context: IndexedRead,
  lineNumber: number,
  offset: number,
): Promise<RolloutRawChunk> {
  const span = await requiredSpan(context, lineNumber);
  await validateOffset(context, span, offset);
  const maximum = Math.min(
    ROLLOUT_MAX_RAW_CHUNK_BYTES,
    span.byteLength - offset,
  );
  if (maximum === 0)
    return {
      revision: context.index.revision,
      lineNumber,
      byteLength: span.byteLength,
      offset,
      nextOffset: offset,
      done: true,
      raw: "",
    };
  const readLength = Math.min(
    span.byteLength - offset,
    ROLLOUT_MAX_RAW_CHUNK_BYTES + 3,
  );
  const bytes = await readBuffer(
    context.opened.handle,
    { position: span.startOffset + offset, length: readLength },
    context.signal,
  );
  const safeLength = safeUtf8PrefixLength(bytes, maximum);
  const length = safeLength > 0 ? safeLength : Math.min(bytes.length, maximum);
  const nextOffset = offset + length;
  return {
    revision: context.index.revision,
    lineNumber,
    byteLength: span.byteLength,
    offset,
    nextOffset,
    done: nextOffset >= span.byteLength,
    raw: bytes.subarray(0, length).toString("utf8"),
  };
}

async function* streamSpan(
  context: IndexedRead,
  span: LineSpan,
): AsyncGenerator<Buffer> {
  let position = span.startOffset;
  let remaining = span.byteLength;
  while (remaining > 0) {
    throwIfAborted(context.signal);
    const length = Math.min(READ_CHUNK_BYTES, remaining);
    const buffer = await readBuffer(
      context.opened.handle,
      { position, length },
      context.signal,
    );
    if (buffer.length === 0) throw staleRevision();
    position += buffer.length;
    remaining -= buffer.length;
    yield buffer;
  }
}

export async function* streamLine(
  store: RolloutIndexStore,
  request: ReadRequest,
  lineNumber: number,
): AsyncGenerator<Buffer> {
  const context = await store.openRead(request);
  try {
    const span = await requiredSpan(context, lineNumber);
    await assertStable(store.home, context.opened, request.signal);
    yield* streamSpan(context, span);
    await assertStable(store.home, context.opened, request.signal);
  } catch (error) {
    throw asReadError(error);
  } finally {
    // 消费方提前结束迭代时也必须关闭只读句柄。
    await context.opened.handle.close().catch(() => undefined);
  }
}

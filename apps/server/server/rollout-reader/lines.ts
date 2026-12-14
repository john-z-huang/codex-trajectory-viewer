import { readBlocks } from "./file-access.js";
import { nearestCheckpoint } from "./index-data.js";
import { ROLLOUT_PAGE_SIZE } from "./limits.js";
import type {
  IndexedRead,
  LineSpan,
  RolloutIndex,
  RolloutLineRecord,
  RolloutMetadata,
  RolloutPageData,
} from "./model.js";
import { PhysicalLines, type PhysicalLine } from "./physical-lines.js";

async function* physicalLines(
  context: IndexedRead,
  firstLine: number,
  previewFromLine: number,
): AsyncGenerator<PhysicalLine> {
  const checkpoint = nearestCheckpoint(context.index, firstLine);
  const cursor = new PhysicalLines(checkpoint, previewFromLine);
  for await (const block of readBlocks(
    context.opened,
    checkpoint.byteOffset,
    context.signal,
  ))
    yield* cursor.consume(block);
  const tail = cursor.tail();
  if (tail) yield tail;
}

/** Offsets are exclusive, in bytes including CR and LF. Never decode a partial line. */
export async function historyPrefix(context: IndexedRead, offset: number) {
  const { index } = context;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > index.totalBytes)
    return;
  const rollout = overviewMetadata(index);
  if (offset === 0) return { rollout, lineLimit: 0 };
  if (offset === index.totalBytes)
    return { rollout, lineLimit: index.totalLines };
  const start = beforeOffset(index, offset);
  for await (const line of physicalLines(context, start, Infinity)) {
    const end = line.startOffset + line.byteLength + 1;
    if (end === offset) return { rollout, lineLimit: line.lineNumber };
    if (end > offset) break;
  }
}

function beforeOffset(index: RolloutIndex, offset: number) {
  let start = 1;
  for (const point of index.checkpoints) {
    if (point.byteOffset >= offset) break;
    start = point.lineNumber;
  }
  return start;
}

export async function readLines(
  context: IndexedRead,
  firstLine: number,
  lastLine: number,
): Promise<RolloutLineRecord[]> {
  const lines: RolloutLineRecord[] = [];
  if (!(nearestCheckpoint(context.index, firstLine).lineNumber <= lastLine))
    return lines;
  for await (const line of physicalLines(context, firstLine, firstLine)) {
    context.cacheSpan(line.lineNumber, {
      startOffset: line.startOffset,
      byteLength: line.byteLength,
    });
    if (line.lineNumber >= firstLine) {
      const record: RolloutLineRecord = {
        lineNumber: line.lineNumber,
        byteLength: line.byteLength,
        oversized: line.oversized,
      };
      if (!line.oversized) record.raw = line.raw;
      lines.push(record);
    }
    if (line.lineNumber >= lastLine) break;
  }
  return lines;
}

export async function lineSpan(
  context: IndexedRead,
  lineNumber: number,
): Promise<LineSpan | null> {
  const { index } = context;
  if (
    !Number.isSafeInteger(lineNumber) ||
    lineNumber < 1 ||
    lineNumber > index.totalLines
  )
    return null;
  const cached = index.spans.get(lineNumber);
  if (cached) {
    index.spans.delete(lineNumber);
    index.spans.set(lineNumber, cached);
    return cached;
  }
  // 原文定位不需要预览，扫描超大行时只保留字节计数。
  for await (const line of physicalLines(context, lineNumber, Infinity)) {
    if (line.lineNumber !== lineNumber) continue;
    const span = { startOffset: line.startOffset, byteLength: line.byteLength };
    context.cacheSpan(lineNumber, span);
    return span;
  }
  return null;
}

export function overviewMetadata(index: RolloutIndex): RolloutMetadata {
  return {
    revision: index.revision,
    totalLines: index.totalLines,
    totalBytes: index.totalBytes,
    startLine: 0,
    endLine: 0,
    pageSize: ROLLOUT_PAGE_SIZE,
    indexStride: index.stride,
    indexBytes: index.logicalBytes,
    summaryComplete: index.summaryComplete,
    summaryWarning: index.summaryComplete
      ? null
      : "子代理状态摘要不完整，请结合原始轨迹分析。",
  };
}

export async function readPage(
  context: IndexedRead,
  requestedLine: number,
  exact = false,
): Promise<RolloutPageData> {
  const { index } = context;
  const normalized =
    index.totalLines === 0
      ? 0
      : Math.min(Math.max(1, requestedLine), index.totalLines);
  const pageStart =
    normalized === 0
      ? 0
      : Math.floor((normalized - 1) / ROLLOUT_PAGE_SIZE) * ROLLOUT_PAGE_SIZE +
        1;
  const startLine = exact ? normalized : pageStart;
  const endLine =
    pageStart === 0
      ? 0
      : Math.min(index.totalLines, pageStart + ROLLOUT_PAGE_SIZE - 1);
  const lines =
    startLine === 0 ? [] : await readLines(context, startLine, endLine);
  return {
    rollout: {
      ...overviewMetadata(index),
      startLine,
      endLine: lines.at(-1)?.lineNumber ?? 0,
      summaryWarning: index.summaryComplete
        ? null
        : "子代理状态摘要不完整：存在超长轨迹行或超出摘要缓存上限的活动记录。",
    },
    lines,
  };
}

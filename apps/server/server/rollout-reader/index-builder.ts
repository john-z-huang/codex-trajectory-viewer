import { createHash } from "node:crypto";
import { RolloutReaderError, staleRevision } from "./errors.js";
import {
  applyRevision,
  assertStable,
  makeRevision,
  readBlocks,
} from "./file-access.js";
import {
  addLineActivities,
  cacheLineSpan,
  compactCheckpoints,
  indexLogicalBytes,
} from "./index-data.js";
import { INITIAL_CHECKPOINT_STRIDE } from "./limits.js";
import type { OpenedFile, RolloutIndex } from "./model.js";
import { PhysicalLines, type PhysicalLine } from "./physical-lines.js";

function emptyIndex(opened: OpenedFile): RolloutIndex {
  return {
    filePath: opened.filePath,
    identity: opened.identity,
    digest: "",
    revision: opened.revision,
    totalLines: 0,
    totalBytes: opened.size,
    stride: INITIAL_CHECKPOINT_STRIDE,
    checkpoints: [],
    spans: new Map(),
    activities: new Map(),
    activityBytes: 0,
    summaryComplete: true,
    logicalBytes: 0,
  };
}

function indexLine(index: RolloutIndex, line: PhysicalLine): void {
  if ((line.lineNumber - 1) % index.stride === 0) {
    index.checkpoints.push({
      lineNumber: line.lineNumber,
      byteOffset: line.startOffset,
    });
    compactCheckpoints(index);
  }
  if (line.oversized) index.summaryComplete = false;
  else if (line.raw) addLineActivities(index, line.raw);
  cacheLineSpan(index, line.lineNumber, {
    startOffset: line.startOffset,
    byteLength: line.byteLength,
  });
  index.totalLines = line.lineNumber;
}

function previousSnapshot(opened: OpenedFile) {
  if (!opened.previousRevision) return;
  const previous = { ...opened };
  try {
    applyRevision(previous, opened.previousRevision);
    return previous;
  } catch (error) {
    // 截断、替换或无效的旧版本只会令增量失效，仍可读取当前窗口。
    if (!(error instanceof RolloutReaderError)) throw error;
  }
}

function checkPrefix(
  opened: OpenedFile,
  previous: OpenedFile,
  boundary: { digest: string; lastByte: number },
) {
  if (boundary.digest === previous.digest)
    opened.continuation = {
      revision: previous.revision,
      recheckLastLine:
        previous.size < opened.size && boundary.lastByte !== 0x0a,
    };
}

/** 在原有索引扫描中核对前缀，校验结果只属于本次打开的文件。 */
export async function hashSnapshot(
  opened: OpenedFile,
  signal?: AbortSignal,
  consume?: (block: Buffer) => void,
) {
  const previous = previousSnapshot(opened);
  const hash = createHash("sha256");
  let remaining = previous?.size ?? 0;
  for await (const block of readBlocks(opened, 0, signal)) {
    if (previous && remaining > 0 && remaining <= block.length) {
      const digest = hash
        .copy()
        .update(block.subarray(0, remaining))
        .digest("hex");
      checkPrefix(opened, previous, { digest, lastByte: block[remaining - 1] });
    }
    remaining -= block.length;
    hash.update(block);
    consume?.(block);
  }
  const digest = hash.digest("hex");
  if (opened.digest && opened.digest !== digest) throw staleRevision();
  return digest;
}

/** 构建只消费打开时的前缀，摘要和行定位各自遵守固定预算。 */
export async function buildIndex(
  home: string,
  opened: OpenedFile,
  signal?: AbortSignal,
): Promise<RolloutIndex> {
  const index = emptyIndex(opened);
  const lines = new PhysicalLines({ lineNumber: 1, byteOffset: 0 });
  index.digest = await hashSnapshot(opened, signal, (block) => {
    for (const line of lines.consume(block)) indexLine(index, line);
  });
  const tail = lines.tail();
  if (tail) indexLine(index, tail);
  opened.digest = index.digest;
  index.revision = opened.revision = makeRevision(
    opened.identity,
    index.digest,
  );
  index.logicalBytes = indexLogicalBytes(index);
  await assertStable(home, opened, signal);
  return index;
}

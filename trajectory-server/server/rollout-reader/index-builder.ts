import { createHash } from "node:crypto";
import { staleRevision } from "./errors.js";
import { assertStable, makeRevision, readBlocks } from "./file-access.js";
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

/** 构建只消费打开时的前缀，摘要和行定位各自遵守固定预算。 */
export async function buildIndex(
  home: string,
  opened: OpenedFile,
  signal?: AbortSignal,
): Promise<RolloutIndex> {
  const index = emptyIndex(opened);
  const lines = new PhysicalLines({ lineNumber: 1, byteOffset: 0 });
  const hash = createHash("sha256");
  for await (const block of readBlocks(opened, 0, signal)) {
    hash.update(block);
    for (const line of lines.consume(block)) indexLine(index, line);
  }
  const tail = lines.tail();
  if (tail) indexLine(index, tail);
  index.digest = hash.digest("hex");
  if (opened.digest && opened.digest !== index.digest) throw staleRevision();
  opened.digest = index.digest;
  index.revision = opened.revision = makeRevision(
    opened.identity,
    index.digest,
  );
  index.logicalBytes = indexLogicalBytes(index);
  await assertStable(home, opened, signal);
  return index;
}

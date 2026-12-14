/** rollout 公共接口；内部按文件快照、索引缓存与读取能力分责。 */
import type { SubagentActivity } from "./types.js";
import { RolloutIndexStore } from "./rollout-reader/index-store.js";
import {
  overviewMetadata,
  readPage,
  historyPrefix,
} from "./rollout-reader/lines.js";
import { readRawChunk, streamLine } from "./rollout-reader/raw.js";
import { scanWindow } from "./rollout-reader/scan.js";
import { searchBytes } from "./rollout-reader/search.js";
import type {
  RolloutMetadata,
  RolloutPageData,
  RolloutRawChunk,
  RolloutReaderDiagnostics,
  RolloutScanRequest,
  RolloutScanResult,
  RolloutScanVisitor,
} from "./rollout-reader/model.js";

export { RolloutReaderError } from "./rollout-reader/errors.js";
export {
  ROLLOUT_PAGE_SIZE,
  ROLLOUT_MAX_LINE_BYTES,
  ROLLOUT_MAX_RAW_CHUNK_BYTES,
  ROLLOUT_INDEX_CACHE_MAX_FILES,
  ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES,
} from "./rollout-reader/limits.js";
export type {
  RolloutLineRecord,
  RolloutMetadata,
  RolloutScanRequest,
  RolloutScanVisit,
  RolloutScanResult,
  RolloutPageData,
  RolloutRawChunk,
  RolloutReaderDiagnostics,
} from "./rollout-reader/model.js";

export class RolloutReaderStore {
  private readonly indexes: RolloutIndexStore;

  constructor(home: string) {
    this.indexes = new RolloutIndexStore(home);
  }

  getDiagnostics(): RolloutReaderDiagnostics {
    return this.indexes.getDiagnostics();
  }

  async readHistoryPrefix(
    filePath: string,
    offset: number,
    signal?: AbortSignal,
  ) {
    return this.indexes.withIndex({ filePath, signal }, (context) =>
      historyPrefix(context, offset),
    );
  }

  async readOverview(
    filePath: string,
    signal?: AbortSignal,
  ): Promise<{ rollout: RolloutMetadata; activities: SubagentActivity[] }> {
    return this.indexes.withIndex({ filePath, signal }, async ({ index }) => ({
      rollout: overviewMetadata(index),
      activities: [...index.activities.values()],
    }));
  }

  async scanWindow(
    request: RolloutScanRequest,
    visit: RolloutScanVisitor,
  ): Promise<RolloutScanResult> {
    return this.indexes.withIndex(request, (context) =>
      scanWindow(context, request, visit),
    );
  }

  async readWindow(
    filePath: string,
    line = 1,
    signal?: AbortSignal,
    previousRevision?: string,
  ): Promise<RolloutPageData & { activities: SubagentActivity[] }> {
    return this.indexes.withIndex(
      { filePath, signal, previousRevision },
      async (context) => {
        const page = await readPage(context, line);
        if (context.opened.continuation)
          page.rollout.continuation = context.opened.continuation;
        return { ...page, activities: [...context.index.activities.values()] };
      },
    );
  }

  async readPage(
    filePath: string,
    revision: string,
    line: number,
    signal?: AbortSignal,
    exact = false,
  ): Promise<RolloutPageData> {
    return this.indexes.withIndex({ filePath, revision, signal }, (context) =>
      readPage(context, line, exact),
    );
  }

  async readRawChunk(
    filePath: string,
    revision: string,
    lineNumber: number,
    offset: number,
    signal?: AbortSignal,
  ): Promise<RolloutRawChunk> {
    return this.indexes.withIndex({ filePath, revision, signal }, (context) =>
      readRawChunk(context, lineNumber, offset),
    );
  }

  async search(
    filePath: string,
    revision: string,
    query: string,
    afterLine: number,
    signal?: AbortSignal,
  ): Promise<{ revision: string; lineNumber: number | null }> {
    return this.indexes.withIndex(
      { filePath, revision, signal },
      async (context) => ({
        revision: context.index.revision,
        lineNumber: await searchBytes(context, Buffer.from(query, "utf8"), {
          afterLine,
          throughLine: context.index.totalLines,
        }),
      }),
    );
  }

  async *streamLine(
    filePath: string,
    revision: string,
    lineNumber: number,
    signal?: AbortSignal,
  ): AsyncGenerator<Buffer> {
    yield* streamLine(this.indexes, { filePath, revision, signal }, lineNumber);
  }
}

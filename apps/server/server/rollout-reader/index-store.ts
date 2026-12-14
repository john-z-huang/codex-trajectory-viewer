import path from "node:path";
import { IndexBuildGate } from "./build-gate.js";
import { asReadError, staleRevision, throwIfAborted } from "./errors.js";
import { applyRevision, assertStable, openFile } from "./file-access.js";
import { buildIndex, hashSnapshot } from "./index-builder.js";
import { cacheLineSpan } from "./index-data.js";
import {
  ROLLOUT_INDEX_CACHE_MAX_FILES,
  ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES,
} from "./limits.js";
import type {
  IndexedRead,
  LineSpan,
  OpenedFile,
  ReadRequest,
  RolloutIndex,
  RolloutReaderDiagnostics,
} from "./model.js";

/** 缓存实例独占预算计数；异步校验后再次确认条目所有权才调整 LRU。 */
export class RolloutIndexStore {
  readonly home: string;
  private readonly cache = new Map<string, RolloutIndex>();
  private readonly buildGate = new IndexBuildGate();
  private cacheLogicalBytes = 0;
  private buildCount = 0;
  private evictionCount = 0;

  constructor(home: string) {
    this.home = path.resolve(home);
  }

  getDiagnostics(): RolloutReaderDiagnostics {
    return {
      cachedFiles: this.cache.size,
      logicalBytes: this.cacheLogicalBytes,
      builds: this.buildCount,
      evictions: this.evictionCount,
      activeBuilds: this.buildGate.activeCount,
      maxConcurrentBuilds: this.buildGate.maxObserved,
      queuedBuilds: this.buildGate.queuedCount,
    };
  }

  async openRead(request: ReadRequest): Promise<IndexedRead> {
    let opened: OpenedFile | undefined;
    try {
      opened = await openFile(this.home, request.filePath);
      opened.previousRevision = request.previousRevision;
      if (request.revision !== undefined)
        applyRevision(opened, request.revision);
      const index = await this.getIndex(opened, request.signal);
      if (request.revision && index.revision !== request.revision)
        throw staleRevision();
      return {
        opened,
        index,
        signal: request.signal,
        cacheSpan: (line, span) => this.rememberSpan(index, line, span),
      };
    } catch (error) {
      await opened?.handle.close().catch(() => undefined);
      throw asReadError(error);
    }
  }

  async withIndex<T>(
    request: ReadRequest,
    work: (context: IndexedRead) => Promise<T>,
  ): Promise<T> {
    let context: IndexedRead | undefined;
    try {
      throwIfAborted(request.signal);
      // 旧分页接口将空版本视作当前版本；流式接口仍要求有效版本。
      context = await this.openRead({
        ...request,
        revision: request.revision || undefined,
      });
      const value = await work(context);
      await assertStable(this.home, context.opened, request.signal);
      return value;
    } catch (error) {
      throw asReadError(error);
    } finally {
      // 读取结果或原始异常优先，关闭失败不能覆盖它们。
      await context?.opened.handle.close().catch(() => undefined);
    }
  }

  private async getIndex(
    opened: OpenedFile,
    signal?: AbortSignal,
  ): Promise<RolloutIndex> {
    const cached = this.cache.get(opened.filePath);
    if (
      cached?.identity === opened.identity &&
      (!opened.digest || cached.digest === opened.digest)
    ) {
      opened.digest = cached.digest;
      opened.revision = cached.revision;
      // 另一个窗口可能已先建好新索引，仍需独立确认本次请求的旧前缀。
      if (
        opened.previousRevision &&
        opened.previousRevision !== cached.revision
      )
        await hashSnapshot(opened, signal);
      await assertStable(this.home, opened, signal);
      if (this.cache.get(opened.filePath) === cached) {
        this.cache.delete(opened.filePath);
        this.cache.set(opened.filePath, cached);
      }
      return cached;
    }
    if (cached) this.removeCacheEntry(opened.filePath, cached);
    const index = await this.buildGate.run(signal, async () => {
      this.buildCount += 1;
      return buildIndex(this.home, opened, signal);
    });
    await assertStable(this.home, opened, signal);
    this.insertCacheEntry(opened.filePath, index);
    return index;
  }

  private rememberSpan(
    index: RolloutIndex,
    line: number,
    span: LineSpan,
  ): void {
    const old = index.logicalBytes;
    cacheLineSpan(index, line, span);
    if (this.cache.get(index.filePath) !== index) return;
    this.cacheLogicalBytes += index.logicalBytes - old;
    this.enforceCacheBudget();
  }

  private insertCacheEntry(filePath: string, index: RolloutIndex): void {
    const previous = this.cache.get(filePath);
    if (previous) this.removeCacheEntry(filePath, previous);
    if (index.logicalBytes > ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES) return;
    this.cache.set(filePath, index);
    this.cacheLogicalBytes += index.logicalBytes;
    this.enforceCacheBudget();
  }

  private removeCacheEntry(filePath: string, index: RolloutIndex): void {
    if (this.cache.get(filePath) !== index) return;
    this.cache.delete(filePath);
    this.cacheLogicalBytes = Math.max(
      0,
      this.cacheLogicalBytes - index.logicalBytes,
    );
  }

  private enforceCacheBudget(): void {
    while (
      this.cache.size > ROLLOUT_INDEX_CACHE_MAX_FILES ||
      this.cacheLogicalBytes > ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES
    ) {
      const oldestPath = this.cache.keys().next().value;
      if (oldestPath === undefined) break;
      const oldest = this.cache.get(oldestPath);
      if (oldest) this.removeCacheEntry(oldestPath, oldest);
      this.evictionCount += 1;
    }
  }
}

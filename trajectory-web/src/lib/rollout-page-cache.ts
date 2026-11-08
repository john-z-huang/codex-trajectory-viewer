export type CacheRevision = string | number;
export interface RolloutPageCacheOptions {
  maxPages?: number;
  maxBytes?: number;
}
export interface RolloutPageCacheDiagnostics {
  pageCount: number;
  logicalBytes: number;
  maxPages: number;
  maxBytes: number;
}
export interface RolloutPageCache<Page> {
  get(revision: CacheRevision, startLine: number): Readonly<Page> | undefined;
  set(revision: CacheRevision, startLine: number, page: Page): boolean;
  clear(revision?: CacheRevision): void;
  diagnostics(): RolloutPageCacheDiagnostics;
}
interface CacheEntry<Page> {
  revision: CacheRevision;
  startLine: number;
  value: Readonly<Page>;
  bytes: number;
}

const DEFAULT_MAX_PAGES = 4;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const encoder = new TextEncoder();

function positiveLimit(value: number, fallback: number): number {
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function cacheKey(revision: CacheRevision, startLine: number): string | null {
  if (
    (typeof revision !== "string" && typeof revision !== "number") ||
    !Number.isSafeInteger(startLine) ||
    startLine < 0
  )
    return null;
  return JSON.stringify([revision, startLine]);
}

function freezeJsonTree<Page>(root: Page): Readonly<Page> {
  const pending: unknown[] = [root];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== "object" || Object.isFrozen(value)) continue;
    for (const child of Object.values(value)) pending.push(child);
    Object.freeze(value);
  }
  return root;
}

class PageCache<Page> {
  private readonly pages = new Map<string, CacheEntry<Page>>();
  private logicalBytes = 0;
  private readonly pageLimit: number;
  private readonly byteLimit: number;
  constructor({
    maxPages = DEFAULT_MAX_PAGES,
    maxBytes = DEFAULT_MAX_BYTES,
  }: RolloutPageCacheOptions) {
    this.pageLimit = positiveLimit(maxPages, DEFAULT_MAX_PAGES);
    this.byteLimit = positiveLimit(maxBytes, DEFAULT_MAX_BYTES);
  }
  private remove(key: string): boolean {
    const entry = this.pages.get(key);
    if (!entry) return false;
    this.pages.delete(key);
    this.logicalBytes -= entry.bytes;
    return true;
  }
  get(revision: CacheRevision, startLine: number): Readonly<Page> | undefined {
    const key = cacheKey(revision, startLine);
    if (key === null) return undefined;
    const entry = this.pages.get(key);
    if (!entry) return undefined;
    this.pages.delete(key);
    this.pages.set(key, entry);
    return entry.value;
  }
  private cloneEntry(
    revision: CacheRevision,
    startLine: number,
    page: Page,
  ): CacheEntry<Page> | null {
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(page);
    } catch {
      return null;
    }
    if (typeof serialized !== "string") return null;
    const bytes = encoder.encode(serialized).byteLength;
    if (bytes > this.byteLimit || this.pageLimit === 0 || this.byteLimit === 0)
      return null;
    try {
      // 输入为已投影的 JSON 页，往返复制后冻结，避免调用方改变缓存字节预算。
      const value = freezeJsonTree(JSON.parse(serialized) as Page);
      return { revision, startLine, value, bytes };
    } catch {
      return null;
    }
  }
  private evictFor(bytes: number): void {
    while (
      this.pages.size >= this.pageLimit ||
      this.logicalBytes + bytes > this.byteLimit
    ) {
      const oldest = this.pages.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
  }
  set(revision: CacheRevision, startLine: number, page: Page): boolean {
    const key = cacheKey(revision, startLine);
    if (key === null) return false;
    // 被拒绝的替换也必须移除同 key 的旧值。
    this.remove(key);
    const entry = this.cloneEntry(revision, startLine, page);
    if (!entry) return false;
    this.evictFor(entry.bytes);
    this.pages.set(key, entry);
    this.logicalBytes += entry.bytes;
    return true;
  }
  clear(revision?: CacheRevision): void {
    if (revision === undefined) {
      this.pages.clear();
      this.logicalBytes = 0;
      return;
    }
    for (const [key, entry] of this.pages) {
      if (entry.revision === revision) this.remove(key);
    }
  }
  diagnostics(): RolloutPageCacheDiagnostics {
    return {
      pageCount: this.pages.size,
      logicalBytes: this.logicalBytes,
      maxPages: this.pageLimit,
      maxBytes: this.byteLimit,
    };
  }
}
export function createRolloutPageCache<Page = unknown>(
  options: RolloutPageCacheOptions = {},
): RolloutPageCache<Page> {
  const cache = new PageCache<Page>(options);
  return {
    get: (revision, line) => cache.get(revision, line),
    set: (revision, line, page) => cache.set(revision, line, page),
    clear: (revision) => cache.clear(revision),
    diagnostics: () => cache.diagnostics(),
  };
}
export {
  DEFAULT_MAX_PAGES as ROLLOUT_PAGE_CACHE_MAX_PAGES,
  DEFAULT_MAX_BYTES as ROLLOUT_PAGE_CACHE_MAX_BYTES,
};

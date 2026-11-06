/**
 * 只读索引 JSONL 物理行并提供有界分页、原文和搜索。
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import { subagentActivityFromRollout } from "./subagents.js";
import type { SubagentActivity } from "./types.js";

export const ROLLOUT_PAGE_SIZE = 32;
export const ROLLOUT_MAX_LINE_BYTES = 64 * 1024;
export const ROLLOUT_MAX_RAW_CHUNK_BYTES = 16 * 1024;
export const ROLLOUT_INDEX_CACHE_MAX_FILES = 16;
export const ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES = 8 * 1024 * 1024;

const READ_CHUNK_BYTES = 64 * 1024;
const INITIAL_CHECKPOINT_STRIDE = 128;
const MAX_CHECKPOINTS_PER_FILE = 4_096;
const MAX_CACHED_LINE_SPANS = 4_096;
const MAX_ACTIVITY_COUNT = 2_048;
const MAX_ACTIVITY_LOGICAL_BYTES = 1024 * 1024;
const CHECKPOINT_LOGICAL_BYTES = 24;
const LINE_SPAN_LOGICAL_BYTES = 32;
const ACTIVITY_OBJECT_LOGICAL_BYTES = 64;
const MAX_BUILD_CONCURRENCY = 2;
const MAX_BUILD_WAITERS = 16;
const MAX_FILE_SIZE = BigInt(Number.MAX_SAFE_INTEGER);

export interface RolloutLineRecord {
  lineNumber: number;
  byteLength: number;
  raw?: string;
  oversized: boolean;
}

export interface RolloutMetadata {
  revision: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  pageSize: number;
  totalBytes: number;
  indexStride: number;
  indexBytes: number;
  summaryComplete: boolean;
  summaryWarning: string | null;
}

export interface RolloutScanRequest {
  filePath: string;
  revision: string;
  window: { firstLine: number; limit: number };
  query?: string;
  signal?: AbortSignal;
}

export interface RolloutScanVisit {
  line: RolloutLineRecord;
  matches: boolean;
  metadata: RolloutMetadata;
  scanned: number;
}

export interface RolloutScanResult {
  rollout: RolloutMetadata;
  scanned: number;
  nextLine: number | null;
  scanLimited: boolean;
}

type RolloutScanAction = "continue" | "stop" | "defer";
type RolloutScanVisitor = (state: RolloutScanVisit) => RolloutScanAction;

interface RolloutScanContext {
  opened: OpenedFile;
  index: RolloutIndex;
  request: RolloutScanRequest;
  result: RolloutScanResult;
}

export interface RolloutPageData {
  rollout: RolloutMetadata;
  lines: RolloutLineRecord[];
}

export interface RolloutRawChunk {
  revision: string;
  lineNumber: number;
  byteLength: number;
  offset: number;
  nextOffset: number;
  done: boolean;
  raw: string;
}

export interface RolloutReaderDiagnostics {
  cachedFiles: number;
  logicalBytes: number;
  builds: number;
  evictions: number;
  activeBuilds: number;
  maxConcurrentBuilds: number;
  queuedBuilds: number;
}

interface Checkpoint {
  lineNumber: number;
  byteOffset: number;
}

interface LineSpan {
  startOffset: number;
  byteLength: number;
}

interface RolloutIndex {
  filePath: string;
  identity: string;
  digest: string;
  revision: string;
  totalLines: number;
  totalBytes: number;
  stride: number;
  checkpoints: Checkpoint[];
  spans: Map<number, LineSpan>;
  activities: Map<string, SubagentActivity>;
  activityBytes: number;
  summaryComplete: boolean;
  logicalBytes: number;
}

interface OpenedFile {
  handle: FileHandle;
  filePath: string;
  rootPath: string;
  revision: string;
  size: number;
  identity: string;
  digest?: string;
}

interface BuildWaiter {
  resolve(): void;
  reject(error: Error): void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * 携带 rollout 读取失败的稳定分类与状态。
 */
export class RolloutReaderError extends Error {
  readonly status: number;
  readonly code: string;

  /**
   * 保存 rollout 读取错误分类与 HTTP 状态。
   */
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "RolloutReaderError";
    this.status = status;
    this.code = code;
  }
}

/**
 * 构造统一的读取取消错误。
 */
function abortError(): Error {
  const error = new Error("Operation aborted");
  error.name = "AbortError";
  return error;
}

/**
 * 在继续读取前及时响应取消信号。
 */
function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/**
 * 组合文件身份与时间信息以检测替换或改写。
 */
function statIdentity(info: Awaited<ReturnType<FileHandle["stat"]>>): string {
  const big = info as typeof info & {
    dev: bigint;
    ino: bigint;
    size: bigint;
    mtimeNs: bigint;
    ctimeNs: bigint;
  };
  return [big.dev, big.ino, big.size, big.mtimeNs, big.ctimeNs]
    .map(String)
    .join(":");
}

/**
 * 比较版本所需的稳定文件身份。
 */
function sameStatIdentity(left: string, right: string): boolean {
  return left === right;
}

/**
 * 将文件身份与前缀摘要编码为版本。
 */
function makeRevision(identity: string, digest: string): string {
  return `${Buffer.from(identity).toString("base64url")}.${digest}`;
}

/**
 * 限制读取到版本原有的字节边界。
 */
function applyRevision(opened: OpenedFile, revision: string): void {
  if (revision.length > 256) throw staleRevision();
  const [encoded, digest, extra] = revision.split(".");
  const identity = Buffer.from(encoded ?? "", "base64url").toString();
  if (
    extra !== undefined ||
    !/^\d+:\d+:\d+:-?\d+:-?\d+$/.test(identity) ||
    !/^[a-f0-9]{64}$/.test(digest ?? "")
  )
    throw staleRevision();
  const [dev, ino, bytes] = identity.split(":");
  const current = opened.identity.split(":");
  const size = Number(bytes);
  if (
    dev !== current[0] ||
    ino !== current[1] ||
    !Number.isSafeInteger(size) ||
    size > opened.size
  )
    throw staleRevision();
  opened.size = size;
  opened.identity = identity;
  opened.digest = digest;
  opened.revision = revision;
}

/**
 * 确认路径位于配置的允许来源根目录内。
 */
function isWithinRoot(rootPath: string, filePath: string): boolean {
  const relative = path.relative(rootPath, filePath);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/**
 * 返回历史版本失效错误而不修复源数据。
 */
function staleRevision(): RolloutReaderError {
  return new RolloutReaderError(
    409,
    "revision_mismatch",
    "会话文件已更改，请重新加载当前窗口。",
  );
}

/**
 * 返回当前允许范围中不存在来源的错误。
 */
function notFound(): RolloutReaderError {
  return new RolloutReaderError(
    404,
    "file_unavailable",
    "会话轨迹文件不可用。",
  );
}

/**
 * 将底层文件错误转换为稳定读取错误。
 */
function asReadError(error: unknown): Error {
  if (error instanceof RolloutReaderError) return error;
  if (error instanceof Error && error.name === "AbortError") return error;
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  )
    return notFound();
  return new RolloutReaderError(
    500,
    "rollout_read_failed",
    "读取会话轨迹失败。",
  );
}

/**
 * 识别 UTF-8 后续字节，避免错误切片。
 */
function isUtf8Continuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/**
 * 根据首字节确定 UTF-8 序列长度。
 */
function utf8SequenceLength(lead: number): number {
  if (lead <= 0x7f) return 1;
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 1;
}

/**
 * 在字节预算内寻找完整字符前缀。
 */
function safeUtf8PrefixLength(buffer: Buffer, maxLength: number): number {
  const end = Math.min(buffer.length, maxLength);
  let cursor = end;
  while (cursor > 0 && isUtf8Continuation(buffer[cursor - 1]!)) cursor -= 1;
  const leadIndex = cursor - 1;
  if (leadIndex < 0) return end;
  const expectedLength = utf8SequenceLength(buffer[leadIndex]!);
  if (expectedLength > end - leadIndex) return leadIndex;
  return end;
}

/**
 * 检查偏移是否位于完整 UTF-8 字符边界。
 */
function isUtf8Boundary(buffer: Buffer, offset: number): boolean {
  if (offset <= 0 || offset >= buffer.length) return true;
  return !isUtf8Continuation(buffer[offset]!);
}

/**
 * 估算代理活动摘要占用的逻辑预算。
 */
function activityLogicalBytes(activity: SubagentActivity): number {
  return (
    ACTIVITY_OBJECT_LOGICAL_BYTES +
    Buffer.byteLength(activity.threadId, "utf8") +
    Buffer.byteLength(activity.agentPath ?? "", "utf8") +
    Buffer.byteLength(activity.status ?? "", "utf8")
  );
}

/**
 * 选择目标行之前最近的稀疏索引检查点。
 */
function nearestCheckpoint(
  index: RolloutIndex,
  lineNumber: number,
): Checkpoint {
  let low = 0;
  let high = index.checkpoints.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (index.checkpoints[mid]!.lineNumber <= lineNumber) low = mid + 1;
    else high = mid;
  }
  return (
    index.checkpoints[Math.max(0, low - 1)] ?? { lineNumber: 1, byteOffset: 0 }
  );
}

/**
 * 限制索引构建并发和排队数量。
 */
class IndexBuildGate {
  private active = 0;
  private readonly waiters: BuildWaiter[] = [];
  private observedMax = 0;

  /**
   * 读取当前占用的索引构建名额。
   */
  get activeCount(): number {
    return this.active;
  }
  /**
   * 读取等待索引构建的请求数量。
   */
  get queuedCount(): number {
    return this.waiters.length;
  }
  /**
   * 读取已观察到的最大索引构建并发数。
   */
  get maxObserved(): number {
    return this.observedMax;
  }

  /**
   * 在并发与等待预算内执行索引构建。
   */
  async run<T>(
    signal: AbortSignal | undefined,
    work: () => Promise<T>,
  ): Promise<T> {
    await this.acquire(signal);
    try {
      throwIfAborted(signal);
      return await work();
    } finally {
      this.release();
    }
  }

  /**
   * 申请受限构建名额，支持取消排队。
   */
  private acquire(signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    if (this.active < MAX_BUILD_CONCURRENCY) {
      this.active += 1;
      this.observedMax = Math.max(this.observedMax, this.active);
      return Promise.resolve();
    }
    if (this.waiters.length >= MAX_BUILD_WAITERS) {
      throw new RolloutReaderError(
        503,
        "index_busy",
        "会话索引正在繁忙，请稍后重试。",
      );
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: BuildWaiter = { resolve, reject, signal };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.waiters.indexOf(waiter);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(abortError());
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.waiters.push(waiter);
    });
  }

  /**
   * 释放当前构建名额并唤醒合法等待者。
   */
  private release(): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()!;
      if (waiter.onAbort)
        waiter.signal?.removeEventListener("abort", waiter.onAbort);
      if (waiter.signal?.aborted) {
        waiter.reject(abortError());
        continue;
      }
      waiter.resolve();
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }
}

/**
 * 建立保留来源版本与初始物理位置的扫描结果。
 */
function createScanResult(
  index: RolloutIndex,
  firstLine: number,
): RolloutScanResult {
  return {
    rollout: {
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
    },
    scanned: 0,
    nextLine: firstLine <= index.totalLines ? firstLine : null,
    scanLimited: false,
  };
}

/**
 * 管理只读 rollout 索引、缓存及有界读取。
 */
export class RolloutReaderStore {
  private readonly home: string;
  private readonly cache = new Map<string, RolloutIndex>();
  private readonly buildGate = new IndexBuildGate();
  private cacheLogicalBytes = 0;
  private buildCount = 0;
  private evictionCount = 0;

  /**
   * 保存允许来源根及索引缓存预算。
   */
  constructor(home: string) {
    this.home = path.resolve(home);
  }

  /**
   * 读取索引缓存和构建并发的有限诊断计数。
   */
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

  /**
   * 读取行数、版本和有界代理活动概览。
   */
  async readOverview(
    filePath: string,
    signal?: AbortSignal,
  ): Promise<{ rollout: RolloutMetadata; activities: SubagentActivity[] }> {
    return this.withIndex(
      filePath,
      undefined,
      signal,
      async (_opened, index) => ({
        rollout: {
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
        },
        activities: [...index.activities.values()],
      }),
    );
  }

  /**
   * 在指定版本中扫描物理窗口并委托调用方选择记录。 Scan a finite physical-line range while retaining only one 32-line block. */
  async scanWindow(
    request: RolloutScanRequest,
    visit: RolloutScanVisitor,
  ): Promise<RolloutScanResult> {
    return this.withIndex(
      request.filePath,
      request.revision,
      request.signal,
      (opened, index) =>
        this.scanIndexedWindow(
          {
            opened,
            index,
            request,
            result: createScanResult(index, request.window.firstLine),
          },
          visit,
        ),
    );
  }

  /**
   * 按固定页读取扫描窗口并报告上限状态。
   */
  private async scanIndexedWindow(
    context: RolloutScanContext,
    visit: RolloutScanVisitor,
  ): Promise<RolloutScanResult> {
    const { opened, index, request, result } = context;
    const end = Math.min(
      index.totalLines,
      request.window.firstLine + request.window.limit - 1,
    );
    for (
      let start = request.window.firstLine;
      start <= end;
      start += ROLLOUT_PAGE_SIZE
    ) {
      const lines = await this.readLines(
        opened,
        index,
        start,
        Math.min(end, start + ROLLOUT_PAGE_SIZE - 1),
        request.signal,
      );
      if (!(await this.visitScanLines(context, lines, visit))) break;
    }
    result.scanLimited =
      result.scanned >= request.window.limit && result.nextLine !== null;
    return result;
  }

  /**
   * 按访问者决定提交进度，defer 时保留当前行。
   */
  private async visitScanLines(
    context: RolloutScanContext,
    lines: RolloutLineRecord[],
    visit: RolloutScanVisitor,
  ): Promise<boolean> {
    const { index, result } = context;
    for (const line of lines) {
      const matches = await this.scanLineMatches(context, line);
      const action = visit({
        line,
        matches,
        metadata: result.rollout,
        scanned: result.scanned + 1,
      });
      // defer 表示调用方预算不足，当前物理行留给下一次请求重试。
      if (action !== "defer") {
        result.scanned += 1;
        result.nextLine =
          line.lineNumber < index.totalLines ? line.lineNumber + 1 : null;
      }
      if (action !== "continue") return false;
    }
    return true;
  }

  /**
   * 在当前物理行内执行有界字面匹配。
   */
  private async scanLineMatches(
    context: RolloutScanContext,
    line: RolloutLineRecord,
  ): Promise<boolean> {
    const { opened, index, request } = context;
    if (request.query === undefined) return true;
    if (typeof line.raw === "string") return line.raw.includes(request.query);
    // 超大行不装入内存；搜索上界必须停在该物理行，不能借用后续行的命中。
    return (
      (await this.searchBytes(
        opened,
        index,
        Buffer.from(request.query),
        line.lineNumber - 1,
        request.signal,
        line.lineNumber,
      )) !== null
    );
  }

  /**
   * 读取目标窗口并附带当前来源元数据。
   */
  async readWindow(
    filePath: string,
    line = 1,
    signal?: AbortSignal,
  ): Promise<RolloutPageData & { activities: SubagentActivity[] }> {
    return this.withIndex(
      filePath,
      undefined,
      signal,
      async (opened, index) => ({
        ...(await this.readPageForIndex(opened, index, line, signal)),
        activities: [...index.activities.values()],
      }),
    );
  }

  /**
   * 在既有版本边界内读取物理行页。
   */
  async readPage(
    filePath: string,
    revision: string,
    line: number,
    signal?: AbortSignal,
  ): Promise<RolloutPageData> {
    return this.withIndex(filePath, revision, signal, async (opened, index) =>
      this.readPageForIndex(opened, index, line, signal),
    );
  }

  /**
   * 按行内字节偏移读取完整 UTF-8 原文片段。
   */
  async readRawChunk(
    filePath: string,
    revision: string,
    lineNumber: number,
    offset: number,
    signal?: AbortSignal,
  ): Promise<RolloutRawChunk> {
    return this.withIndex(filePath, revision, signal, async (opened, index) => {
      const span = await this.lineSpan(opened, index, lineNumber, signal);
      if (!span)
        throw new RolloutReaderError(
          404,
          "line_not_found",
          "指定的轨迹行不存在。",
        );
      if (offset > span.byteLength)
        throw new RolloutReaderError(
          416,
          "offset_out_of_range",
          "原文偏移超出该行范围。",
        );
      if (offset > 0 && offset < span.byteLength) {
        const prefixStart = Math.max(0, offset - 3);
        const prefixLength = Math.min(4, span.byteLength - prefixStart);
        const prefix = await this.readBuffer(
          opened.handle,
          span.startOffset + prefixStart,
          prefixLength,
          signal,
        );
        if (!isUtf8Boundary(prefix, offset - prefixStart)) {
          throw new RolloutReaderError(
            416,
            "offset_not_utf8_boundary",
            "原文偏移必须落在 UTF-8 字符边界上。",
          );
        }
      }
      const maximum = Math.min(
        ROLLOUT_MAX_RAW_CHUNK_BYTES,
        span.byteLength - offset,
      );
      if (maximum === 0) {
        return {
          revision: index.revision,
          lineNumber,
          byteLength: span.byteLength,
          offset,
          nextOffset: offset,
          done: true,
          raw: "",
        };
      }
      const readLength = Math.min(
        span.byteLength - offset,
        ROLLOUT_MAX_RAW_CHUNK_BYTES + 3,
      );
      const bytes = await this.readBuffer(
        opened.handle,
        span.startOffset + offset,
        readLength,
        signal,
      );
      const safeLength = safeUtf8PrefixLength(bytes, maximum);
      const length =
        safeLength > 0 ? safeLength : Math.min(bytes.length, maximum);
      const nextOffset = offset + length;
      return {
        revision: index.revision,
        lineNumber,
        byteLength: span.byteLength,
        offset,
        nextOffset,
        done: nextOffset >= span.byteLength,
        raw: bytes.subarray(0, length).toString("utf8"),
      };
    });
  }

  /**
   * 按当前来源版本搜索下一匹配位置。
   */
  async search(
    filePath: string,
    revision: string,
    query: string,
    afterLine: number,
    signal?: AbortSignal,
  ): Promise<{ revision: string; lineNumber: number | null }> {
    return this.withIndex(filePath, revision, signal, async (opened, index) => {
      const match = await this.searchBytes(
        opened,
        index,
        Buffer.from(query, "utf8"),
        afterLine,
        signal,
      );
      return { revision: index.revision, lineNumber: match };
    });
  }

  /**
   * 流式输出单行原文并在分块间校验版本。
   */
  async *streamLine(
    filePath: string,
    revision: string,
    lineNumber: number,
    signal?: AbortSignal,
  ): AsyncGenerator<Buffer> {
    const opened = await this.openFile(filePath);
    try {
      applyRevision(opened, revision);
      const index = await this.getIndex(opened, signal);
      if (index.revision !== revision) throw staleRevision();
      const span = await this.lineSpan(opened, index, lineNumber, signal);
      if (!span)
        throw new RolloutReaderError(
          404,
          "line_not_found",
          "指定的轨迹行不存在。",
        );
      await this.assertStable(opened, signal);
      let position = span.startOffset;
      let remaining = span.byteLength;
      while (remaining > 0) {
        throwIfAborted(signal);
        const length = Math.min(READ_CHUNK_BYTES, remaining);
        const buffer = await this.readBuffer(
          opened.handle,
          position,
          length,
          signal,
        );
        if (buffer.length === 0) throw staleRevision();
        position += buffer.length;
        remaining -= buffer.length;
        yield buffer;
      }
      await this.assertStable(opened, signal);
    } catch (error) {
      throw asReadError(error);
    } finally {
      await opened.handle.close().catch(() => {});
    }
  }

  /**
   * 安全打开来源并在索引上下文中执行读取。
   */
  private async withIndex<T>(
    filePath: string,
    expectedRevision: string | undefined,
    signal: AbortSignal | undefined,
    work: (opened: OpenedFile, index: RolloutIndex) => Promise<T>,
  ): Promise<T> {
    let opened: OpenedFile | undefined;
    try {
      throwIfAborted(signal);
      opened = await this.openFile(filePath);
      if (expectedRevision) applyRevision(opened, expectedRevision);
      const index = await this.getIndex(opened, signal);
      if (expectedRevision && index.revision !== expectedRevision)
        throw staleRevision();
      const value = await work(opened, index);
      await this.assertStable(opened, signal);
      return value;
    } catch (error) {
      throw asReadError(error);
    } finally {
      await opened?.handle.close().catch(() => {});
    }
  }

  /**
   * 只读打开已允许的来源且拒绝不安全文件身份。
   */
  private async openFile(filePath: string): Promise<OpenedFile> {
    let handle: FileHandle | undefined;
    try {
      const rootPath = await realpath(this.home);
      const canonical = await realpath(filePath);
      if (!isWithinRoot(rootPath, canonical)) throw notFound();
      const pathInfo = await stat(canonical, { bigint: true });
      if (!pathInfo.isFile()) throw notFound();
      handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW);
      const fdInfo = await handle.stat({ bigint: true });
      if (!fdInfo.isFile()) throw notFound();
      const identity = statIdentity(fdInfo);
      if (fdInfo.dev !== pathInfo.dev || fdInfo.ino !== pathInfo.ino)
        throw staleRevision();
      const size = Number(fdInfo.size);
      if (!Number.isSafeInteger(size) || fdInfo.size > MAX_FILE_SIZE) {
        throw new RolloutReaderError(
          413,
          "file_too_large",
          "会话轨迹超过安全读取范围。",
        );
      }
      const opened: OpenedFile = {
        handle,
        filePath: canonical,
        rootPath,
        revision: "",
        size,
        identity,
      };
      return opened;
    } catch (error) {
      await handle?.close().catch(() => {});
      throw asReadError(error);
    }
  }

  /**
   * 校验读取期间的文件身份和原始范围未被改写。
   */
  private async assertStable(
    opened: OpenedFile,
    signal?: AbortSignal,
  ): Promise<void> {
    try {
      throwIfAborted(signal);
      const rootNow = await realpath(this.home);
      const resolvedNow = await realpath(opened.filePath);
      if (rootNow !== opened.rootPath || !isWithinRoot(rootNow, resolvedNow))
        throw staleRevision();
      const [fdInfo, pathInfo] = await Promise.all([
        opened.handle.stat({ bigint: true }),
        stat(resolvedNow, { bigint: true }),
      ]);
      const fdIdentity = statIdentity(fdInfo);
      const pathIdentity = statIdentity(pathInfo);
      const [dev, ino] = opened.identity.split(":");
      /**
       * 比较文件身份，避免路径替换后沿用旧句柄。
       */
      const sameFile = (info: typeof fdInfo) =>
        info.isFile() &&
        String(info.dev) === dev &&
        String(info.ino) === ino &&
        info.size >= BigInt(opened.size);
      if (!sameFile(fdInfo) || !sameFile(pathInfo)) throw staleRevision();
      if (
        sameStatIdentity(fdIdentity, opened.identity) &&
        sameStatIdentity(pathIdentity, opened.identity)
      )
        return;
      // Appends may continue during validation. Only the original prefix is
      // hashed and consumed; a completed partial last line remains a snapshot.
      if (!opened.digest) throw staleRevision();
      const hash = createHash("sha256");
      const block = Buffer.allocUnsafe(READ_CHUNK_BYTES);
      let offset = 0;
      while (offset < opened.size) {
        throwIfAborted(signal);
        const { bytesRead } = await opened.handle.read(
          block,
          0,
          Math.min(block.length, opened.size - offset),
          offset,
        );
        if (!bytesRead) throw staleRevision();
        hash.update(block.subarray(0, bytesRead));
        offset += bytesRead;
      }
      if (hash.digest("hex") !== opened.digest) throw staleRevision();
      const [fdAfter, pathAfter] = await Promise.all([
        opened.handle.stat({ bigint: true }),
        stat(resolvedNow, { bigint: true }),
      ]);
      if (!sameFile(fdAfter) || !sameFile(pathAfter)) throw staleRevision();
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      if (error instanceof RolloutReaderError) throw error;
      throw staleRevision();
    }
  }

  /**
   * 复用有效索引或在构建预算内创建索引。
   */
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
      await this.assertStable(opened, signal);
      // Validation yields to other requests, which may have cached a newer
      // window. Touch LRU order only while this entry is still the owner.
      if (this.cache.get(opened.filePath) === cached) {
        this.cache.delete(opened.filePath);
        this.cache.set(opened.filePath, cached);
      }
      return cached;
    }
    if (cached) this.removeCacheEntry(opened.filePath, cached);

    const index = await this.buildGate.run(signal, async () => {
      this.buildCount += 1;
      return this.buildIndex(opened, signal);
    });
    await this.assertStable(opened, signal);
    this.insertCacheEntry(opened.filePath, index);
    return index;
  }

  /**
   * 扫描原始字节建立有界稀疏行索引与摘要。
   */
  private async buildIndex(
    opened: OpenedFile,
    signal?: AbortSignal,
  ): Promise<RolloutIndex> {
    const index: RolloutIndex = {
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

    let lineNumber = 1;
    let lineStart = 0;
    let lineLength = 0;
    let lineChunks: Buffer[] = [];
    let lineTooLong = false;
    let position = 0;
    const block = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    const hash = createHash("sha256");

    /**
     * 按当前行预览预算累计读取到的字节片段。
     */
    const append = (chunk: Buffer) => {
      if (!chunk.length) return;
      const nextLength = lineLength + chunk.length;
      if (nextLength > ROLLOUT_MAX_LINE_BYTES) {
        lineTooLong = true;
        lineChunks = [];
      } else if (!lineTooLong) {
        lineChunks.push(Buffer.from(chunk));
      }
      lineLength = nextLength;
    };

    /**
     * 登记行检查点和有界代理活动摘要，并推进索引扫描位置。
     */
    const finishLine = (hasLineFeed: boolean) => {
      if ((lineNumber - 1) % index.stride === 0) {
        index.checkpoints.push({ lineNumber, byteOffset: lineStart });
        this.compactCheckpoints(index);
      }
      if (lineTooLong) index.summaryComplete = false;
      else if (lineChunks.length)
        this.addLineActivities(
          index,
          Buffer.concat(lineChunks, lineLength).toString("utf8"),
        );
      this.cacheLineSpan(index, lineNumber, {
        startOffset: lineStart,
        byteLength: lineLength,
      });
      index.totalLines = lineNumber;
      lineNumber += 1;
      lineStart += lineLength + (hasLineFeed ? 1 : 0);
      lineLength = 0;
      lineChunks = [];
      lineTooLong = false;
    };

    while (position < opened.size) {
      throwIfAborted(signal);
      const requested = Math.min(block.length, opened.size - position);
      const { bytesRead } = await opened.handle.read(
        block,
        0,
        requested,
        position,
      );
      if (bytesRead === 0) throw staleRevision();
      hash.update(block.subarray(0, bytesRead));
      let cursor = 0;
      while (cursor < bytesRead) {
        const newline = block.indexOf(0x0a, cursor);
        if (newline < 0 || newline >= bytesRead) {
          append(block.subarray(cursor, bytesRead));
          break;
        }
        append(block.subarray(cursor, newline));
        finishLine(true);
        cursor = newline + 1;
      }
      position += bytesRead;
    }

    if (lineLength > 0) finishLine(false);
    index.digest = hash.digest("hex");
    if (opened.digest && opened.digest !== index.digest) throw staleRevision();
    opened.digest = index.digest;
    index.revision = opened.revision = makeRevision(
      opened.identity,
      index.digest,
    );
    index.logicalBytes = this.indexLogicalBytes(index);
    await this.assertStable(opened, signal);
    return index;
  }

  /**
   * 稀疏化检查点，保持索引规模受限。
   */
  private compactCheckpoints(index: RolloutIndex): void {
    while (index.checkpoints.length > MAX_CHECKPOINTS_PER_FILE) {
      index.stride *= 2;
      index.checkpoints = index.checkpoints.filter(
        (checkpoint) =>
          checkpoint.lineNumber === 1 ||
          (checkpoint.lineNumber - 1) % index.stride === 0,
      );
    }
  }

  /**
   * 只保留预算内可识别的子代理活动证据。
   */
  private addLineActivities(index: RolloutIndex, line: string): void {
    for (const activity of subagentActivityFromRollout(line)) {
      const existing = index.activities.get(activity.threadId);
      const merged = {
        ...activity,
        agentPath: activity.agentPath ?? existing?.agentPath ?? null,
        status: activity.status ?? existing?.status ?? null,
      };
      const previousCost = existing ? activityLogicalBytes(existing) : 0;
      const nextCost = activityLogicalBytes(merged);
      const nextBytes = index.activityBytes - previousCost + nextCost;
      if (
        (!existing && index.activities.size >= MAX_ACTIVITY_COUNT) ||
        nextBytes > MAX_ACTIVITY_LOGICAL_BYTES
      ) {
        if (existing) index.activities.delete(activity.threadId);
        index.activityBytes -= previousCost;
        index.summaryComplete = false;
        continue;
      }
      index.activities.set(activity.threadId, merged);
      index.activityBytes = nextBytes;
    }
  }

  /**
   * 估算索引和缓存的逻辑占用。
   */
  private indexLogicalBytes(index: RolloutIndex): number {
    return (
      Buffer.byteLength(index.identity) +
      Buffer.byteLength(index.revision) +
      Buffer.byteLength(index.digest) +
      index.checkpoints.length * CHECKPOINT_LOGICAL_BYTES +
      index.spans.size * LINE_SPAN_LOGICAL_BYTES +
      index.activityBytes
    );
  }

  /**
   * 缓存有界行定位并更新占用计数。
   */
  private cacheLineSpan(
    index: RolloutIndex,
    lineNumber: number,
    span: LineSpan,
  ): void {
    const existing = index.spans.get(lineNumber);
    if (existing) index.spans.delete(lineNumber);
    index.spans.set(lineNumber, span);
    while (index.spans.size > MAX_CACHED_LINE_SPANS) {
      const oldest = index.spans.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      index.spans.delete(oldest);
    }
    this.updateCachedLogicalBytes(index);
  }

  /**
   * 同步行跨度缓存的逻辑字节统计。
   */
  private updateCachedLogicalBytes(index: RolloutIndex): void {
    const old = index.logicalBytes;
    index.logicalBytes = this.indexLogicalBytes(index);
    if (this.cache.get(index.filePath) !== index) return;
    this.cacheLogicalBytes += index.logicalBytes - old;
    this.enforceCacheBudget();
  }

  /**
   * 登记索引并更新缓存预算。
   */
  private insertCacheEntry(filePath: string, index: RolloutIndex): void {
    const previous = this.cache.get(filePath);
    if (previous) this.removeCacheEntry(filePath, previous);
    if (index.logicalBytes > ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES) return;
    this.cache.set(filePath, index);
    this.cacheLogicalBytes += index.logicalBytes;
    this.enforceCacheBudget();
  }

  /**
   * 移除缓存索引并回收逻辑占用。
   */
  private removeCacheEntry(filePath: string, index: RolloutIndex): void {
    if (this.cache.get(filePath) !== index) return;
    this.cache.delete(filePath);
    this.cacheLogicalBytes = Math.max(
      0,
      this.cacheLogicalBytes - index.logicalBytes,
    );
  }

  /**
   * 逐出旧索引直到满足文件数与字节预算。
   */
  private enforceCacheBudget(): void {
    while (
      this.cache.size > ROLLOUT_INDEX_CACHE_MAX_FILES ||
      this.cacheLogicalBytes > ROLLOUT_INDEX_CACHE_MAX_LOGICAL_BYTES
    ) {
      const oldestPath = this.cache.keys().next().value as string | undefined;
      if (oldestPath === undefined) break;
      const oldest = this.cache.get(oldestPath);
      if (oldest) this.removeCacheEntry(oldestPath, oldest);
      this.evictionCount += 1;
    }
  }

  /**
   * 按索引定位读取固定物理行窗口。
   */
  private async readPageForIndex(
    opened: OpenedFile,
    index: RolloutIndex,
    requestedLine: number,
    signal?: AbortSignal,
  ): Promise<RolloutPageData> {
    const normalizedLine =
      index.totalLines === 0
        ? 0
        : Math.min(Math.max(1, requestedLine), index.totalLines);
    const startLine =
      normalizedLine === 0
        ? 0
        : Math.floor((normalizedLine - 1) / ROLLOUT_PAGE_SIZE) *
            ROLLOUT_PAGE_SIZE +
          1;
    const endLine =
      startLine === 0
        ? 0
        : Math.min(index.totalLines, startLine + ROLLOUT_PAGE_SIZE - 1);
    const lines =
      startLine === 0
        ? []
        : await this.readLines(opened, index, startLine, endLine, signal);
    return {
      rollout: {
        revision: index.revision,
        totalLines: index.totalLines,
        startLine,
        endLine: lines.at(-1)?.lineNumber ?? 0,
        pageSize: ROLLOUT_PAGE_SIZE,
        totalBytes: index.totalBytes,
        indexStride: index.stride,
        indexBytes: index.logicalBytes,
        summaryComplete: index.summaryComplete,
        summaryWarning: index.summaryComplete
          ? null
          : "子代理状态摘要不完整：存在超长轨迹行或超出摘要缓存上限的活动记录。",
      },
      lines,
    };
  }

  /**
   * 读取指定物理行范围并为超长行保留定位。
   */
  private async readLines(
    opened: OpenedFile,
    index: RolloutIndex,
    firstLine: number,
    lastLine: number,
    signal?: AbortSignal,
  ): Promise<RolloutLineRecord[]> {
    const checkpoint = nearestCheckpoint(index, firstLine);
    let lineNumber = checkpoint.lineNumber;
    let lineStart = checkpoint.byteOffset;
    let lineLength = 0;
    let lineChunks: Buffer[] = [];
    let lineTooLong = false;
    let position = checkpoint.byteOffset;
    const block = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    const lines: RolloutLineRecord[] = [];

    /**
     * 按当前行预览预算累计读取到的字节片段。
     */
    const append = (chunk: Buffer) => {
      if (!chunk.length) return;
      const nextLength = lineLength + chunk.length;
      if (nextLength > ROLLOUT_MAX_LINE_BYTES) {
        lineTooLong = true;
        lineChunks = [];
      } else if (!lineTooLong && lineNumber >= firstLine) {
        lineChunks.push(Buffer.from(chunk));
      }
      lineLength = nextLength;
    };

    /**
     * 提交当前物理行的原文、字节边界与受限标记，并推进下一行位置。
     */
    const finishLine = (hasLineFeed: boolean) => {
      if (lineNumber >= firstLine && lineNumber <= lastLine) {
        const record: RolloutLineRecord = {
          lineNumber,
          byteLength: lineLength,
          oversized: lineTooLong,
        };
        if (!lineTooLong)
          record.raw = lineChunks.length
            ? Buffer.concat(lineChunks, lineLength).toString("utf8")
            : "";
        lines.push(record);
      }
      this.cacheLineSpan(index, lineNumber, {
        startOffset: lineStart,
        byteLength: lineLength,
      });
      lineNumber += 1;
      lineStart += lineLength + (hasLineFeed ? 1 : 0);
      lineLength = 0;
      lineChunks = [];
      lineTooLong = false;
    };

    while (position < opened.size && lineNumber <= lastLine) {
      throwIfAborted(signal);
      const requested = Math.min(block.length, opened.size - position);
      const { bytesRead } = await opened.handle.read(
        block,
        0,
        requested,
        position,
      );
      if (bytesRead === 0) throw staleRevision();
      let cursor = 0;
      while (cursor < bytesRead && lineNumber <= lastLine) {
        const newline = block.indexOf(0x0a, cursor);
        if (newline < 0 || newline >= bytesRead) {
          append(block.subarray(cursor, bytesRead));
          break;
        }
        append(block.subarray(cursor, newline));
        finishLine(true);
        cursor = newline + 1;
      }
      position += bytesRead;
    }
    if (lineNumber <= lastLine && lineLength > 0) finishLine(false);
    return lines;
  }

  /**
   * 从检查点解析目标物理行的精确字节跨度。
   */
  private async lineSpan(
    opened: OpenedFile,
    index: RolloutIndex,
    lineNumber: number,
    signal?: AbortSignal,
  ): Promise<LineSpan | null> {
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
    const checkpoint = nearestCheckpoint(index, lineNumber);
    let currentLine = checkpoint.lineNumber;
    let lineStart = checkpoint.byteOffset;
    let lineLength = 0;
    let position = checkpoint.byteOffset;
    const block = Buffer.allocUnsafe(READ_CHUNK_BYTES);
    while (position < opened.size) {
      throwIfAborted(signal);
      const requested = Math.min(block.length, opened.size - position);
      const { bytesRead } = await opened.handle.read(
        block,
        0,
        requested,
        position,
      );
      if (bytesRead === 0) throw staleRevision();
      let cursor = 0;
      while (cursor < bytesRead) {
        const newline = block.indexOf(0x0a, cursor);
        if (newline < 0 || newline >= bytesRead) {
          lineLength += bytesRead - cursor;
          break;
        }
        lineLength += newline - cursor;
        if (currentLine === lineNumber) {
          const span = { startOffset: lineStart, byteLength: lineLength };
          this.cacheLineSpan(index, currentLine, span);
          return span;
        }
        currentLine += 1;
        lineStart = position + newline + 1;
        lineLength = 0;
        cursor = newline + 1;
      }
      position += bytesRead;
    }
    if (lineLength > 0 && currentLine === lineNumber) {
      const span = { startOffset: lineStart, byteLength: lineLength };
      this.cacheLineSpan(index, currentLine, span);
      return span;
    }
    return null;
  }

  /**
   * 流式搜索原始字节，匹配不跨物理行。
   */
  private async searchBytes(
    opened: OpenedFile,
    index: RolloutIndex,
    query: Buffer,
    afterLine: number,
    signal?: AbortSignal,
    throughLine = index.totalLines,
  ): Promise<number | null> {
    if (afterLine >= index.totalLines) return null;
    const firstLine = Math.max(1, afterLine + 1);
    const checkpoint = nearestCheckpoint(index, firstLine);
    let lineNumber = checkpoint.lineNumber;
    let position = checkpoint.byteOffset;
    let overlap = Buffer.alloc(0);
    const block = Buffer.allocUnsafe(READ_CHUNK_BYTES);

    /**
     * 判断当前字节匹配是否满足字面搜索条件。
     */
    const matches = (segment: Buffer): boolean => {
      if (lineNumber <= afterLine) return false;
      if (segment.length === 0) return false;
      const combined = overlap.length
        ? Buffer.concat([overlap, segment])
        : segment;
      const found = combined.indexOf(query) >= 0;
      const keep = Math.min(Math.max(query.length - 1, 0), combined.length);
      overlap = keep
        ? Buffer.from(combined.subarray(combined.length - keep))
        : Buffer.alloc(0);
      return found;
    };

    while (position < opened.size) {
      throwIfAborted(signal);
      const requested = Math.min(block.length, opened.size - position);
      const { bytesRead } = await opened.handle.read(
        block,
        0,
        requested,
        position,
      );
      if (bytesRead === 0) throw staleRevision();
      let cursor = 0;
      while (cursor < bytesRead) {
        if (lineNumber > throughLine) return null;
        const newline = block.indexOf(0x0a, cursor);
        if (newline < 0 || newline >= bytesRead) {
          if (matches(block.subarray(cursor, bytesRead))) return lineNumber;
          break;
        }
        if (matches(block.subarray(cursor, newline))) return lineNumber;
        overlap = Buffer.alloc(0);
        lineNumber += 1;
        cursor = newline + 1;
      }
      position += bytesRead;
    }
    return null;
  }

  /**
   * 有界读取文件片段并响应取消信号。
   */
  private async readBuffer(
    handle: FileHandle,
    position: number,
    length: number,
    signal?: AbortSignal,
  ): Promise<Buffer> {
    throwIfAborted(signal);
    const buffer = Buffer.allocUnsafe(length);
    let bytesRead = 0;
    while (bytesRead < length) {
      throwIfAborted(signal);
      const result = await handle.read(
        buffer,
        bytesRead,
        length - bytesRead,
        position + bytesRead,
      );
      if (result.bytesRead === 0) break;
      bytesRead += result.bytesRead;
    }
    return buffer.subarray(0, bytesRead);
  }
}

/** 日志读取公共入口：组合发现、快照校验、扫描和签名版本，不写入来源。 */
import type { FileHandle } from "node:fs/promises";
import type { LogFile, LogPage } from "./types.js";
import { findCurrentDescriptor, toPublic } from "./log-reader/discovery.js";
import { LogReadError, throwIfAborted } from "./log-reader/errors.js";
import type {
  LogReadContext,
  PageSelection,
  Filters,
} from "./log-reader/model.js";
import { parseFilters, parsePageSelection } from "./log-reader/query.js";
import {
  hashRange,
  signRevision,
  validatePriorRevision,
} from "./log-reader/revision.js";
import { scanFile } from "./log-reader/scan.js";
import { openVerifiedFile, verifyStillCurrent } from "./log-reader/snapshot.js";

export { LogReadError } from "./log-reader/errors.js";
export { discoverLogs } from "./log-reader/discovery.js";

interface PageRequest {
  id: string;
  revision?: string;
  filters: Filters;
  selection: PageSelection;
  signal?: AbortSignal;
}

async function pageForSnapshot(
  context: LogReadContext,
  request: PageRequest,
): Promise<LogPage> {
  const { file, opened } = context;
  const prior = await validatePriorRevision(opened, request, request.signal);
  const size = prior?.size ?? opened.size;
  const scanned = await scanFile({
    handle: opened.handle,
    size,
    prefixSize: size,
    filters: request.filters,
    selection: request.selection,
    signal: request.signal,
  });
  // 允许纯追加，拒绝组装页面期间对已展示前缀的原地改写。
  if (
    (await hashRange(opened.handle, size, request.signal)) !== scanned.wholeHash
  )
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being read.",
    );
  throwIfAborted(request.signal);
  await verifyStillCurrent(context, size);
  const revision = signRevision({
    version: 1,
    id: request.id,
    dev: opened.dev,
    ino: opened.ino,
    size,
    prefixHash: scanned.wholeHash,
  });
  return {
    file: { ...toPublic(file), size, modifiedAt: opened.mtime },
    revision,
    totalLines: scanned.totalLines,
    matchedLines: scanned.matchedLines,
    entries: scanned.entries,
    hasMore: scanned.hasMore,
    nextAfterLine: scanned.nextAfterLine,
  };
}

/** 保留既有位置参数契约，内部统一通过快照上下文读取。 */
export async function readLogPage(
  logRoot: string,
  id: string,
  params: URLSearchParams,
  signal?: AbortSignal,
): Promise<LogPage> {
  throwIfAborted(signal);
  const filters = parseFilters(params);
  const selection = parsePageSelection(params);
  const revision = params.get("revision") ?? undefined;
  const { root, file } = await findCurrentDescriptor(logRoot, id);
  const opened = await openVerifiedFile(root, file);
  try {
    return await pageForSnapshot(
      { root, file, opened },
      { id, filters, selection, revision, signal },
    );
  } finally {
    await opened.handle.close().catch(() => undefined);
  }
}

export async function openLogDownload(
  logRoot: string,
  id: string,
  revision: string,
  signal?: AbortSignal,
): Promise<{ file: LogFile; handle: FileHandle; size: number }> {
  throwIfAborted(signal);
  const { root, file } = await findCurrentDescriptor(logRoot, id);
  const opened = await openVerifiedFile(root, file);
  try {
    const prior = await validatePriorRevision(opened, { id, revision }, signal);
    const size = prior?.size ?? opened.size;
    const hash = await hashRange(opened.handle, size, signal);
    if ((await hashRange(opened.handle, size, signal)) !== hash)
      throw new LogReadError(
        409,
        "stale_revision",
        "The log file changed while it was being opened for download.",
      );
    throwIfAborted(signal);
    await verifyStillCurrent({ root, file, opened }, size);
    return {
      file: { ...toPublic(file), size, modifiedAt: opened.mtime },
      handle: opened.handle,
      size,
    };
  } catch (error) {
    await opened.handle.close().catch(() => undefined);
    throw error;
  }
}

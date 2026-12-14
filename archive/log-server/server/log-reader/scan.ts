import { createHash } from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import type { LogEntry } from "../types.js";
import { LogReadError, throwIfAborted } from "./errors.js";
import { MAX_LINE_BYTES, READ_CHUNK_BYTES } from "./limits.js";
import type {
  Filters,
  PageSelection,
  ScannedFile,
  SearchState,
} from "./model.js";
import { lineMatches, recordForLine, searchSegment } from "./records.js";

export interface ScanRequest {
  handle: FileHandle;
  size: number;
  prefixSize: number;
  filters: Filters;
  selection: PageSelection;
  signal?: AbortSignal;
}
interface Digests {
  wholeHash: string;
  prefixHash: string;
}

class SnapshotHashes {
  private readonly whole = createHash("sha256");
  private readonly prefix = createHash("sha256");
  constructor(private readonly prefixSize: number) {}

  consume(bytes: Buffer, position: number): void {
    this.whole.update(bytes);
    if (position < this.prefixSize)
      this.prefix.update(
        bytes.subarray(0, Math.min(bytes.length, this.prefixSize - position)),
      );
  }

  finish(): Digests {
    return {
      wholeHash: this.whole.digest("hex"),
      prefixHash: this.prefix.digest("hex"),
    };
  }
}

/** 正文预览和筛选页各自受预算限制；搜索仍可遍历超长行的全部字节。 */
class LogPageScanner {
  private readonly row = Buffer.allocUnsafe(MAX_LINE_BYTES);
  private readonly stored: LogEntry[] = [];
  private readonly search: SearchState;
  private rowLength = 0;
  private rowTruncated = false;
  private totalLines = 0;
  private matchedLines = 0;
  private hasMore = false;

  constructor(
    private readonly filters: Filters,
    private readonly selection: PageSelection,
  ) {
    const needle =
      filters.q === undefined || filters.q.length === 0
        ? null
        : Buffer.from(filters.q, "utf8");
    this.search = { needle, tail: Buffer.alloc(0), matched: needle === null };
  }

  private append(segment: Buffer): void {
    if (!segment.length) return;
    searchSegment(this.search, segment);
    const copyLength = Math.min(
      segment.length,
      MAX_LINE_BYTES - this.rowLength,
    );
    if (copyLength > 0) {
      segment.copy(this.row, this.rowLength, 0, copyLength);
      this.rowLength += copyLength;
    }
    if (copyLength < segment.length) this.rowTruncated = true;
  }

  private keep(entry: LogEntry): void {
    this.matchedLines += 1;
    if (this.selection.lastPage) {
      this.stored.push(entry);
      if (this.stored.length > this.selection.limit) this.stored.shift();
      return;
    }
    if (entry.line <= this.selection.afterLine) return;
    if (this.stored.length < this.selection.limit) this.stored.push(entry);
    else this.hasMore = true;
  }

  private consumeRow(): void {
    this.totalLines += 1;
    const parsed = recordForLine(this.row, this.rowLength, this.rowTruncated);
    const entry = {
      line: this.totalLines,
      ...parsed,
      truncated: this.rowTruncated,
    };
    if (lineMatches(entry, this.filters, this.search.matched)) this.keep(entry);
    this.rowLength = 0;
    this.rowTruncated = false;
    this.search.tail = Buffer.alloc(0);
    this.search.matched = this.search.needle === null;
  }

  consume(bytes: Buffer, signal?: AbortSignal): void {
    let start = 0;
    while (start < bytes.length) {
      throwIfAborted(signal);
      const newline = bytes.indexOf(0x0a, start);
      if (newline < 0) {
        this.append(bytes.subarray(start));
        break;
      }
      this.append(bytes.subarray(start, newline));
      this.consumeRow();
      start = newline + 1;
    }
  }

  finish(hashes: Digests): ScannedFile {
    // LF 结束上一条记录，不额外生成一个空尾行。
    if (this.rowLength > 0 || this.rowTruncated) this.consumeRow();
    return {
      totalLines: this.totalLines,
      ...hashes,
      matchedLines: this.matchedLines,
      entries: this.stored,
      hasMore: this.selection.lastPage ? false : this.hasMore,
      nextAfterLine:
        this.stored.length > 0
          ? this.stored[this.stored.length - 1].line
          : this.selection.afterLine,
    };
  }
}

async function readChunk(
  request: ScanRequest,
  buffer: Buffer,
  position: number,
): Promise<Buffer> {
  throwIfAborted(request.signal);
  const length = Math.min(buffer.length, request.size - position);
  const { bytesRead } = await request.handle.read(buffer, 0, length, position);
  if (bytesRead === 0)
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed while it was being read.",
    );
  return buffer.subarray(0, bytesRead);
}

export async function scanFile(request: ScanRequest): Promise<ScannedFile> {
  const hashes = new SnapshotHashes(request.prefixSize);
  const rows = new LogPageScanner(request.filters, request.selection);
  const buffer = Buffer.allocUnsafe(READ_CHUNK_BYTES);
  let position = 0;
  while (position < request.size) {
    const bytes = await readChunk(request, buffer, position);
    hashes.consume(bytes, position);
    rows.consume(bytes, request.signal);
    position += bytes.length;
  }
  throwIfAborted(request.signal);
  return rows.finish(hashes.finish());
}

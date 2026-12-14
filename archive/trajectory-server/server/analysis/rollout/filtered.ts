/**
 * 在有界物理行扫描中组合类型筛选与字面搜索。
 */
import type {
  RolloutLineRecord,
  RolloutMetadata,
  RolloutReaderStore,
} from "../../rollout-reader.js";
import { jsonlFilterType, type TypeFilters } from "../conversation/index.js";
import { budgetError, jsonBytes } from "../protocol.js";

export const JSONL_SCAN_LIMIT = 256;
interface RolloutScope {
  reader: RolloutReaderStore;
  filePath: string;
  sessionId: string;
  revision: string;
  signal?: AbortSignal;
}
interface ScanProgress {
  scanned: number;
  nextLine: number | null;
  scanLimited: boolean;
}
interface PageOptions {
  line: number;
  limit: number;
  maxBytes: number;
  filters: TypeFilters;
}
/**
 * 维护筛选行窗口的预算和原始继续位置。
 */
class FilteredPage {
  private readonly lines: Array<RolloutLineRecord & { filterType: string }> =
    [];
  /**
   * 绑定本次筛选窗口的版本、预算与继续位置。
   */
  constructor(
    private readonly scope: RolloutScope,
    private readonly options: PageOptions,
  ) {}
  /**
   * 组装当前累计内容和继续位置的响应。
   */
  body(metadata: RolloutMetadata, scan: ScanProgress) {
    return {
      rollout: {
        ...metadata,
        startLine: this.lines[0]?.lineNumber ?? 0,
        endLine: this.lines.at(-1)?.lineNumber ?? 0,
        pageSize: this.options.limit,
      },
      lines: this.lines,
      nextLine: scan.nextLine,
      done: scan.nextLine === null,
      filters: this.options.filters.metadata,
      scan: {
        scanned: scan.scanned,
        scanLimit: JSONL_SCAN_LIMIT,
        scanLimited: scan.scanLimited,
      },
    };
  }
  /**
   * 接收当前行或字段，并按预算决定是否提交进度。
   */
  consume(
    record: RolloutLineRecord,
    metadata: RolloutMetadata,
    scanned: number,
  ) {
    const filterType = jsonlFilterType(record, this.scope);
    if (!this.options.filters.effective.has(filterType))
      return "continue" as const;
    this.lines.push({ ...record, filterType });
    const nextLine =
      record.lineNumber < metadata.totalLines ? record.lineNumber + 1 : null;
    const progress = { scanned, nextLine, scanLimited: false };
    if (jsonBytes(this.body(metadata, progress)) > this.options.maxBytes)
      this.lines[this.lines.length - 1] = {
        lineNumber: record.lineNumber,
        byteLength: record.byteLength,
        oversized: true,
        filterType,
      };
    if (jsonBytes(this.body(metadata, progress)) > this.options.maxBytes) {
      this.lines.pop();
      if (!this.lines.length) throw budgetError();
      return "defer" as const;
    }
    return this.lines.length >= this.options.limit
      ? ("stop" as const)
      : ("continue" as const);
  }
}

/**
 * 在扫描上限内收集有效类型行并保留下一物理位置。
 */
export async function readFilteredRollout(
  scope: RolloutScope,
  options: PageOptions,
) {
  const page = new FilteredPage(scope, options);
  const scan = await scope.reader.scanWindow(
    {
      filePath: scope.filePath,
      revision: scope.revision,
      window: { firstLine: options.line, limit: JSONL_SCAN_LIMIT },
      signal: scope.signal,
    },
    ({ line, metadata, scanned }) => page.consume(line, metadata, scanned),
  );
  return page.body(scan.rollout, scan);
}

/**
 * 在类型筛选范围内查找下一字面匹配并报告恢复位置。
 */
export async function searchFilteredRollout(
  scope: RolloutScope,
  options: { query: string; afterLine: number; filters: TypeFilters },
) {
  let lineNumber: number | null = null;
  let filterType: string | undefined;
  const scan = await scope.reader.scanWindow(
    {
      filePath: scope.filePath,
      revision: scope.revision,
      window: { firstLine: options.afterLine + 1, limit: JSONL_SCAN_LIMIT },
      signal: scope.signal,
      query: options.query,
    },
    ({ line, matches }) => {
      const type = jsonlFilterType(line, scope);
      if (matches && options.filters.effective.has(type)) {
        lineNumber = line.lineNumber;
        filterType = type;
        return "stop";
      }
      return "continue";
    },
  );
  return {
    revision: scope.revision,
    lineNumber,
    ...(filterType ? { filterType } : {}),
    done: scan.nextLine === null,
    nextAfterLine:
      scan.nextLine === null ? scan.rollout.totalLines : scan.nextLine - 1,
    filters: options.filters.metadata,
    scan: {
      scanned: scan.scanned,
      scanLimit: JSONL_SCAN_LIMIT,
      scanLimited: scan.scanLimited,
    },
  };
}

import type {
  RolloutLineRecord,
  RolloutMetadata,
  RolloutReaderStore,
} from "./rollout-reader.js";
import { jsonlFilterType, type TypeFilters } from "./analysis-filters.js";
import { budgetError, jsonBytes } from "./analysis-utils.js";

export const JSONL_SCAN_LIMIT = 256;
export async function readFilteredRollout(
  reader: RolloutReaderStore,
  filePath: string,
  sessionId: string,
  revision: string,
  line: number,
  limit: number,
  maxBytes: number,
  filters: TypeFilters,
  signal?: AbortSignal,
) {
  const lines: Array<RolloutLineRecord & { filterType: string }> = [];
  const body = (
    metadata: RolloutMetadata,
    scanned: number,
    nextLine: number | null,
    scanLimited: boolean,
  ) => ({
    rollout: {
      ...metadata,
      startLine: lines[0]?.lineNumber ?? 0,
      endLine: lines.at(-1)?.lineNumber ?? 0,
      pageSize: limit,
    },
    lines,
    nextLine,
    done: nextLine === null,
    filters: filters.metadata,
    scan: { scanned, scanLimit: JSONL_SCAN_LIMIT, scanLimited },
  });
  const scan = await reader.scanWindow(
    filePath,
    revision,
    line,
    JSONL_SCAN_LIMIT,
    (record, _matches, metadata, scanned) => {
      const filterType = jsonlFilterType(record, { revision, sessionId });
      if (!filters.effective.has(filterType)) return "continue";
      lines.push({ ...record, filterType });
      const nextLine =
        record.lineNumber < metadata.totalLines ? record.lineNumber + 1 : null;
      if (jsonBytes(body(metadata, scanned, nextLine, false)) > maxBytes)
        lines[lines.length - 1] = {
          lineNumber: record.lineNumber,
          byteLength: record.byteLength,
          oversized: true,
          filterType,
        };
      if (jsonBytes(body(metadata, scanned, nextLine, false)) > maxBytes) {
        lines.pop();
        if (!lines.length) throw budgetError();
        return "defer";
      }
      return lines.length >= limit ? "stop" : "continue";
    },
    signal,
  );
  return body(scan.rollout, scan.scanned, scan.nextLine, scan.scanLimited);
}

export async function searchFilteredRollout(
  reader: RolloutReaderStore,
  filePath: string,
  sessionId: string,
  revision: string,
  query: string,
  afterLine: number,
  filters: TypeFilters,
  signal?: AbortSignal,
) {
  let lineNumber: number | null = null;
  let filterType: string | undefined;
  const scan = await reader.scanWindow(
    filePath,
    revision,
    afterLine + 1,
    JSONL_SCAN_LIMIT,
    (record, matches) => {
      const type = jsonlFilterType(record, { revision, sessionId });
      if (matches && filters.effective.has(type)) {
        lineNumber = record.lineNumber;
        filterType = type;
        return "stop";
      }
      return "continue";
    },
    signal,
    query,
  );
  return {
    revision,
    lineNumber,
    ...(filterType ? { filterType } : {}),
    done: scan.nextLine === null,
    nextAfterLine:
      scan.nextLine === null ? scan.rollout.totalLines : scan.nextLine - 1,
    filters: filters.metadata,
    scan: {
      scanned: scan.scanned,
      scanLimit: JSONL_SCAN_LIMIT,
      scanLimited: scan.scanLimited,
    },
  };
}

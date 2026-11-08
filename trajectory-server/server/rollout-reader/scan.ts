import { overviewMetadata, readLines } from "./lines.js";
import { ROLLOUT_PAGE_SIZE } from "./limits.js";
import type {
  IndexedRead,
  RolloutLineRecord,
  RolloutScanRequest,
  RolloutScanResult,
  RolloutScanVisitor,
} from "./model.js";
import { searchBytes } from "./search.js";

interface ScanContext {
  read: IndexedRead;
  request: RolloutScanRequest;
  result: RolloutScanResult;
}

async function lineMatches(
  context: ScanContext,
  line: RolloutLineRecord,
): Promise<boolean> {
  const query = context.request.query;
  if (query === undefined) return true;
  if (typeof line.raw === "string") return line.raw.includes(query);
  // 超大行只扫描当前物理行，后续行的匹配不能改变当前访问结果。
  return (
    (await searchBytes(context.read, Buffer.from(query), {
      afterLine: line.lineNumber - 1,
      throughLine: line.lineNumber,
    })) !== null
  );
}

async function visitLines(
  context: ScanContext,
  lines: RolloutLineRecord[],
  visit: RolloutScanVisitor,
): Promise<boolean> {
  const { read, result } = context;
  for (const line of lines) {
    const matches = await lineMatches(context, line);
    const action = visit({
      line,
      matches,
      metadata: result.rollout,
      scanned: result.scanned + 1,
    });
    // defer 保留当前行给下一请求；stop 则先提交当前行再停止。
    if (action !== "defer") {
      result.scanned += 1;
      result.nextLine =
        line.lineNumber < read.index.totalLines ? line.lineNumber + 1 : null;
    }
    if (action !== "continue") return false;
  }
  return true;
}

export async function scanWindow(
  read: IndexedRead,
  request: RolloutScanRequest,
  visit: RolloutScanVisitor,
): Promise<RolloutScanResult> {
  const result: RolloutScanResult = {
    rollout: overviewMetadata(read.index),
    scanned: 0,
    nextLine:
      request.window.firstLine <= read.index.totalLines
        ? request.window.firstLine
        : null,
    scanLimited: false,
  };
  const context = { read, request, result };
  const end = Math.min(
    read.index.totalLines,
    request.window.firstLine + request.window.limit - 1,
  );
  for (
    let start = request.window.firstLine;
    start <= end;
    start += ROLLOUT_PAGE_SIZE
  ) {
    const lines = await readLines(
      read,
      start,
      Math.min(end, start + ROLLOUT_PAGE_SIZE - 1),
    );
    if (!(await visitLines(context, lines, visit))) break;
  }
  result.scanLimited =
    result.scanned >= request.window.limit && result.nextLine !== null;
  return result;
}

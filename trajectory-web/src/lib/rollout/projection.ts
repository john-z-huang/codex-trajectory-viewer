import { property } from "../json-fields.ts";
import { jsonlRecordFilterType } from "../conversation-types.ts";
import type {
  PagedRolloutEntry,
  ProjectionContext,
  RolloutLocator,
} from "../../types/timeline.ts";
import { classify } from "./classification.ts";
import { rolloutFacts } from "../trajectory/facts.ts";
import type { NormalizedRecordView } from "./model.ts";
import { normalizeProjectionView } from "./normalization.ts";
import {
  byteLengthOf,
  normalizedLineNumber,
  timestampFor,
  locatorFor,
  treeExceedsProjectionLimits,
  MAX_PROJECTION_BYTES,
} from "./limits.ts";
const MAX_ROLLOUT_PAGE_LINES = 32;

function limitedProjection(
  originalLocator: RolloutLocator,
  reason: string,
  {
    timestamp = null,
    oversized = false,
  }: { timestamp?: string | number | null; oversized?: boolean } = {},
): PagedRolloutEntry {
  return {
    lineNumber: originalLocator.lineNumber,
    timestamp,
    kind: "oversized",
    title: oversized ? "记录超过预览上限" : "记录预览受限",
    text: reason,
    ...(oversized ? { oversized: true } : { projectionLimited: true }),
    originalLocator,
  };
}

function invalidProjection(
  lineNumber: number,
  originalLocator: RolloutLocator,
  message: unknown,
): PagedRolloutEntry {
  return {
    lineNumber,
    timestamp: null,
    kind: "invalid",
    title: "无法解析的记录",
    text: String(message || "无法识别该记录").slice(0, 240),
    originalLocator,
  };
}

function lineExceedsLimit(line: unknown, raw: unknown): boolean {
  const byteLength = property(line, "byteLength");
  const reportedByteLength =
    typeof byteLength === "number" &&
    Number.isSafeInteger(byteLength) &&
    byteLength >= 0
      ? byteLength
      : null;

  return Boolean(
    property(line, "oversized") ||
    (reportedByteLength !== null &&
      reportedByteLength > MAX_PROJECTION_BYTES) ||
    (typeof raw === "string" && byteLengthOf(raw) > MAX_PROJECTION_BYTES),
  );
}

function projectRolloutLine(
  line: unknown,
  index: number,
  context: ProjectionContext,
): PagedRolloutEntry {
  const lineNumber = normalizedLineNumber(line, index);
  const originalLocator = locatorFor(context, lineNumber);
  const raw = property(line, "raw");
  if (lineExceedsLimit(line, raw)) {
    return limitedProjection(
      originalLocator,
      "此行超过轻量预览上限；可通过原文入口读取完整内容。",
      { oversized: true },
    );
  }
  if (typeof raw !== "string") {
    return invalidProjection(
      lineNumber,
      originalLocator,
      "当前页未提供原始行内容；可通过原文入口重新读取。",
    );
  }
  if (raw === "") {
    return {
      lineNumber,
      timestamp: null,
      kind: "empty",
      title: "空行",
      text: "（空物理行）",
      originalLocator,
    };
  }

  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    return invalidProjection(
      lineNumber,
      originalLocator,
      property(error, "message") ?? "无效 JSON",
    );
  }

  return projectRecord(record, originalLocator);
}

// exec_command_end 的可读正文已包含命令输出。只保存精确匹配的字符串区间，
// 构建证据时按原文切片，不解析展示标签，也不重复占用 64 KiB 预算。
function outputSlices(facts: ReturnType<typeof rolloutFacts>, text: string) {
  const slices: ["output" | "stderr", number, number][] = [];
  for (const key of ["output", "stderr"] as const) {
    const value = facts[key];
    if (!value) continue;
    const start = text.indexOf(value);
    if (start < 0) continue;
    slices.push([key, start, start + value.length]);
    delete facts[key];
  }
  return slices;
}

function traceFor(record: unknown, view: NormalizedRecordView) {
  const facts = rolloutFacts(record);
  if (facts.type === "exec_command_end" && view.text) {
    const textSlices = outputSlices(facts, view.text);
    if (textSlices.length) return { ...facts, textSlices };
  }
  if (view.kind === "tool-call" && facts.arguments === view.text)
    delete facts.arguments;
  if (
    view.kind === "tool-result" &&
    view.contentParts?.length === 1 &&
    facts.output === view.contentParts[0].text
  )
    delete facts.output;
  return facts;
}

function projectRecord(
  record: unknown,
  originalLocator: RolloutLocator,
): PagedRolloutEntry {
  const lineNumber = originalLocator.lineNumber;
  if (treeExceedsProjectionLimits(record)) {
    return limitedProjection(
      originalLocator,
      "此行的 JSON 深度或节点数超过轻量预览上限；可通过原文入口读取完整内容。",
    );
  }

  try {
    const rawView = classify(record);
    const view = normalizeProjectionView(rawView);
    if (!view) {
      return limitedProjection(
        originalLocator,
        "此行包含无法安全显示的结构字段；可通过原文入口读取完整内容。",
      );
    }
    const projected = {
      lineNumber,
      trace: traceFor(record, view),
      timestamp: timestampFor(record),
      ...view,
      filterType: jsonlRecordFilterType(record, view.kind),
      originalLocator,
    };
    const serialized = JSON.stringify(projected);
    if (byteLengthOf(serialized) > MAX_PROJECTION_BYTES) {
      return limitedProjection(
        originalLocator,
        "此行的展示投影超过 64 KiB；可通过原文入口读取完整内容。",
        { timestamp: projected.timestamp },
      );
    }
    return projected;
  } catch (error) {
    return invalidProjection(
      lineNumber,
      originalLocator,
      `无法生成记录预览：${property(error, "message") ?? "未知错误"}`,
    );
  }
}

/**
 * Build a bounded page view without retaining source rows or parsed records.
 * The server owns the physical-line page size; this helper defensively accepts
 * at most 32 rows, matching the page API contract.
 */
export function projectRolloutLines(
  lines: unknown,
  { revision, sessionId }: ProjectionContext = {},
): PagedRolloutEntry[] {
  if (!Array.isArray(lines)) return [];
  return lines
    .slice(0, MAX_ROLLOUT_PAGE_LINES)
    .map((line, index) =>
      projectRolloutLine(line, index, { revision, sessionId }),
    );
}

/**
 * 按物理行生成保留原文定位的有界 JSONL 投影。
 */
// 与 Web 受限投影保持分类一致；合成 parity 测试覆盖原文和投影的固定大小上限。
import type { RolloutLineRecord } from "../../rollout-reader.js";
import {
  property,
  type ProjectionContext,
  type RolloutLocator,
  type PagedRolloutEntry,
} from "./model.js";
import { classify } from "./record-view.js";
import { jsonlRecordFilterType } from "./record-filter.js";
import {
  MAX_PROJECTION_BYTES,
  MAX_LOCATOR_FIELD_LENGTH,
  byteLengthOf,
  treeExceedsProjectionLimits,
  normalizeProjectionView,
} from "./projection-limits.js";

/**
 * 保留有效物理行号，缺失时使用当前页位置。
 */
export function normalizedLineNumber(line: unknown, index: number): number {
  const lineNumber = property(line, "lineNumber");
  return Number.isSafeInteger(lineNumber) && (lineNumber as number) > 0
    ? (lineNumber as number)
    : index + 1;
}

/**
 * 仅保留可识别且长度受限的记录时间。
 */
export function timestampFor(record: unknown): string | number | null {
  if (!record || typeof record !== "object") return null;
  const timestamp = property(record, "timestamp");
  if (typeof timestamp === "string")
    return timestamp.length <= MAX_LOCATOR_FIELD_LENGTH ? timestamp : null;
  if (typeof timestamp === "number" && Number.isFinite(timestamp))
    return timestamp;
  return null;
}

/**
 * 为预览建立原文续读所需的来源定位。
 */
export function locatorFor(
  { revision, sessionId }: ProjectionContext,
  lineNumber: number,
): RolloutLocator {
  const locator: RolloutLocator = { lineNumber };
  if (
    (typeof revision === "string" || typeof revision === "number") &&
    String(revision).length <= MAX_LOCATOR_FIELD_LENGTH
  ) {
    locator.revision = revision;
  }
  if (
    typeof sessionId === "string" &&
    sessionId.length <= MAX_LOCATOR_FIELD_LENGTH
  ) {
    locator.sessionId = sessionId;
  }
  return locator;
}

interface ProjectionLocation {
  lineNumber: number;
  originalLocator: RolloutLocator;
}
/**
 * 返回受限预览说明并保留原文定位。
 */
function limitedProjection(
  location: ProjectionLocation,
  reason: string,
  {
    timestamp = null,
    oversized = false,
  }: { timestamp?: string | number | null; oversized?: boolean } = {},
): PagedRolloutEntry {
  return {
    lineNumber: location.lineNumber,
    timestamp,
    kind: "oversized",
    title: oversized ? "记录超过预览上限" : "记录预览受限",
    text: reason,
    ...(oversized ? { oversized: true } : { projectionLimited: true }),
    originalLocator: location.originalLocator,
  };
}
/**
 * 返回损坏记录告警而不中断整份轨迹。
 */
function invalidProjection(
  location: ProjectionLocation,
  message: unknown,
): PagedRolloutEntry {
  return {
    lineNumber: location.lineNumber,
    timestamp: null,
    kind: "invalid",
    title: "无法解析的记录",
    text: String(message || "无法识别该记录").slice(0, 240),
    originalLocator: location.originalLocator,
  };
}
/**
 * 检查原始行是否超过轻量投影预算。
 */
function lineTooLarge(line: unknown): boolean {
  const raw = property(line, "raw"),
    length = property(line, "byteLength");
  const reported =
    typeof length === "number" && Number.isSafeInteger(length) && length >= 0
      ? length
      : null;
  if (property(line, "oversized")) return true;
  if (reported !== null && reported > MAX_PROJECTION_BYTES) return true;
  return typeof raw === "string" && byteLengthOf(raw) > MAX_PROJECTION_BYTES;
}
/**
 * 分类已解析记录并在展示限制下生成投影。
 */
function projectRecord(
  record: unknown,
  location: ProjectionLocation,
): PagedRolloutEntry {
  if (treeExceedsProjectionLimits(record))
    return limitedProjection(
      location,
      "此行的 JSON 深度或节点数超过轻量预览上限；可通过原文入口读取完整内容。",
    );
  const view = normalizeProjectionView(classify(record));
  if (!view)
    return limitedProjection(
      location,
      "此行包含无法安全显示的结构字段；可通过原文入口读取完整内容。",
    );
  const projected = {
    lineNumber: location.lineNumber,
    timestamp: timestampFor(record),
    ...view,
    filterType: jsonlRecordFilterType(record, view.kind),
    originalLocator: location.originalLocator,
  };
  if (byteLengthOf(JSON.stringify(projected)) > MAX_PROJECTION_BYTES)
    return limitedProjection(
      location,
      "此行的展示投影超过 64 KiB；可通过原文入口读取完整内容。",
      { timestamp: projected.timestamp },
    );
  return projected;
}
/**
 * 逐行处理空行、损坏 JSON 与受限结构。
 */
export function projectRolloutLine(
  line: unknown,
  index: number,
  context: ProjectionContext,
): PagedRolloutEntry {
  const lineNumber = normalizedLineNumber(line, index);
  const location = {
    lineNumber,
    originalLocator: locatorFor(context, lineNumber),
  };
  const raw = property(line, "raw");
  if (lineTooLarge(line))
    return limitedProjection(
      location,
      "此行超过轻量预览上限；可通过原文入口读取完整内容。",
      { oversized: true },
    );
  if (typeof raw !== "string")
    return invalidProjection(
      location,
      "当前页未提供原始行内容；可通过原文入口重新读取。",
    );
  if (raw === "")
    return {
      lineNumber,
      timestamp: null,
      kind: "empty",
      title: "空行",
      text: "（空物理行）",
      originalLocator: location.originalLocator,
    };
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch (error) {
    return invalidProjection(
      location,
      property(error, "message") ?? "无效 JSON",
    );
  }
  try {
    return projectRecord(record, location);
  } catch (error) {
    return invalidProjection(
      location,
      `无法生成记录预览：${property(error, "message") ?? "未知错误"}`,
    );
  }
}
/**
 * 返回同一物理行的投影与公开筛选类型。
 */
export function classifyJsonlLine(
  line: RolloutLineRecord,
  context: ProjectionContext = {},
): string {
  const view = projectRolloutLine(line, 0, context);
  return view.filterType ?? view.kind;
}

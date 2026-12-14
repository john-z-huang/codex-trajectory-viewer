import { SPECS } from "./event-schema.js";
import type { FieldKind } from "./event-schema.js";
import { ENUMS, safeId, safeTime, safeNumber, safeEnum } from "./values.js";
import type { LogLevel, LogSource, LoggerContext } from "./types.js";

type SafeRecordPayload = {
  level: LogLevel;
  source: LogSource;
  event: string;
  [key: string]: unknown;
};

const STACK_MODULES = [
  "index",
  "logger",
  "session-api",
  "session-discovery",
  "sqlite-reader",
  "rollout-reader",
  "static-files",
  "subagents",
] as const;

type StackModule = (typeof STACK_MODULES)[number];

function isStackModule(value: unknown): value is StackModule {
  return STACK_MODULES.some((module) => module === value);
}

/**
 * 只提取允许的模块与位置，不记录原始堆栈。
 */
function stackFrames(
  error: unknown,
): Array<{ module: StackModule; line: number; column: number }> {
  if (!(error instanceof Error) || typeof error.stack !== "string") return [];
  const result: Array<{ module: StackModule; line: number; column: number }> =
    [];
  for (const line of error.stack.split("\n").slice(1, 24)) {
    const match = line.match(
      /(?:\/|\\)(?:server|server-dist)(?:\/|\\)([a-z-]+)\.(?:ts|js):(\d+):(\d+)/,
    );
    if (!match || !isStackModule(match[1])) continue;
    result.push({
      module: match[1],
      line: Math.min(Number(match[2]), 10_000_000),
      column: Math.min(Number(match[3]), 100_000),
    });
    if (result.length >= 8) break;
  }
  return result;
}

/**
 * 按事件类别选择受限日志级别。
 */
function levelForRecord(
  event: string,
  input: Record<string, unknown>,
  defaultLevel: LogLevel,
): LogLevel {
  const outcome = safeEnum("outcome", input.outcome);
  const action = safeEnum("action", input.action);
  if (event === "browser_error")
    return input.error_code === "recoverable_render_error" ? "warn" : "error";
  if (action === "cancel" || outcome === "aborted" || outcome === "cancelled")
    return "debug";
  if (outcome === "failed" || outcome === "failure" || action === "failure")
    return "error";
  if (outcome === "degraded") return "warn";
  return defaultLevel;
}

/**
 * 只序列化明确允许的安全字段。
 */
export function sanitizeRecord(
  event: string,
  input: Record<string, unknown>,
  context: LoggerContext,
): SafeRecordPayload | null {
  const spec = SPECS[event];
  if (!Object.hasOwn(SPECS, event) || !spec) return null;
  const record: SafeRecordPayload = {
    level: levelForRecord(event, input, spec.level),
    source: spec.source,
    event,
  };
  for (const [key, kind] of Object.entries(spec.fields)) {
    const value = sanitizeField(key, kind, input[key]);
    if (value !== undefined) record[key] = value;
  }
  return { ...record, ...safeContext(input, context ?? {}) };
}

function safeContext(
  input: Record<string, unknown>,
  context: LoggerContext,
): LoggerContext {
  const result: LoggerContext = {};
  for (const name of [
    "operation_id",
    "request_id",
    "client_id",
    "tab_id",
    "event_id",
  ] as const) {
    const value =
      context[name] ?? (name === "operation_id" ? input[name] : undefined);
    if (safeId(value)) result[name] = value;
  }
  const clientTime = context.client_time ?? input.client_time;
  if (safeTime(clientTime)) result.client_time = clientTime;
  const seq = safeNumber(context.client_seq ?? input.client_seq);
  if (seq !== undefined && Number.isSafeInteger(seq)) result.client_seq = seq;
  return result;
}

function sanitizeField(key: string, kind: FieldKind, value: unknown): unknown {
  switch (kind) {
    case "enum":
      return safeEnum(key, value);
    case "number":
      return safeFieldNumber(key, value);
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "id":
      return safeId(value) ? value : undefined;
    case "ui_source":
      return safeEnum("data_source", value) ? value : undefined;
    case "stack":
      return safeStack(value);
  }
}

function safeStack(value: unknown): object[] {
  if (Array.isArray(value)) return value.slice(0, 8).flatMap(safeStackFrame);
  return stackFrames(value);
}

function safeFieldNumber(key: string, value: unknown): number | undefined {
  const normalized = safeNumber(value);
  if (normalized === undefined) return undefined;
  if (key === "status" && (normalized < 100 || normalized > 599))
    return undefined;
  return normalized;
}

function safeStackFrame(frame: unknown): object[] {
  if (!frame || typeof frame !== "object") return [];
  if (!("module" in frame) || !isStackModule(frame.module)) return [];
  if (!("line" in frame) || !Number.isSafeInteger(frame.line)) return [];
  if (!("column" in frame) || !Number.isSafeInteger(frame.column)) return [];
  return [{ module: frame.module, line: frame.line, column: frame.column }];
}

/**
 * 将异常压缩为允许公开的稳定分类。
 */
export function classifySafeError(error: unknown): {
  error_type: string;
  error_code: string;
  stack: Array<{ module: StackModule; line: number; column: number }>;
} {
  let type =
    error instanceof Error && ENUMS.error_type.includes(error.name)
      ? error.name
      : "UnknownError";
  if (error instanceof Error && error.name === "AbortError")
    type = "AbortError";
  return {
    error_type: type,
    error_code: type === "AbortError" ? "aborted" : "internal_error",
    stack: stackFrames(error),
  };
}

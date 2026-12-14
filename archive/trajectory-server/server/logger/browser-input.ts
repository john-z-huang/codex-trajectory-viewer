import { SPECS } from "./event-schema.js";
import type { FieldKind } from "./event-schema.js";
import { isRecord, safeId, safeTime, safeNumber, safeEnum } from "./values.js";

/**
 * 校验浏览器事件字段，避免敏感值进入日志。
 */
export function validBrowserInput(
  input: Record<string, unknown>,
  event: string,
): boolean {
  const spec = SPECS[event];
  if (!spec || spec.source !== "browser") return false;
  const metadata = new Set([
    "event",
    "client_id",
    "tab_id",
    "client_time",
    "client_seq",
    "event_id",
    "operation_id",
    "request_id",
  ]);
  const allowed = new Set([...metadata, ...Object.keys(spec.fields)]);
  if (Object.keys(input).some((key) => !allowed.has(key))) return false;
  if (!validMetadata(input)) return false;
  return Object.entries(input).every(([key, value]) =>
    validField(key, spec.fields[key], value),
  );
}

function validMetadata(input: Record<string, unknown>): boolean {
  const requiredIdsValid = ["client_id", "event_id"].every((key) =>
    safeId(input[key]),
  );
  if (!requiredIdsValid) return false;
  const optionalIdsValid = ["tab_id", "operation_id", "request_id"].every(
    (key) => input[key] === undefined || safeId(input[key]),
  );
  if (!optionalIdsValid) return false;
  if (input.client_time !== undefined && !safeTime(input.client_time))
    return false;
  if (
    input.client_seq !== undefined &&
    (safeNumber(input.client_seq) === undefined ||
      !Number.isSafeInteger(input.client_seq))
  )
    return false;
  return true;
}

function validField(
  key: string,
  kind: FieldKind | undefined,
  value: unknown,
): boolean {
  switch (kind) {
    case "enum":
      return safeEnum(key, value) !== undefined;
    case "number":
      return validNumber(key, value);
    case "boolean":
      return typeof value === "boolean";
    case "id":
      return safeId(value);
    case "ui_source":
      return safeEnum("data_source", value) !== undefined;
    default:
      return true;
  }
}

function validNumber(key: string, value: unknown): boolean {
  if (safeNumber(value) === undefined) return false;
  return (
    key !== "status" ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 100 &&
      value <= 599)
  );
}

/**
 * 验证整批事件的信封、数量和白名单约束。
 */
export function validateBrowserBatch(events: unknown[]): boolean {
  if (!Array.isArray(events) || events.length < 1 || events.length > 50)
    return false;
  return events.every((raw) => {
    return (
      isRecord(raw) &&
      typeof raw.event === "string" &&
      validBrowserInput(raw, raw.event)
    );
  });
}

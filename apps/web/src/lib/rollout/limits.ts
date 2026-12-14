import { property } from "../json-fields.ts";
import type {
  ProjectionContext,
  RolloutLocator,
} from "../../types/timeline.ts";

const MAX_PROJECTION_DEPTH = 32;
const MAX_PROJECTION_NODES = 4096;
export const MAX_PROJECTION_BYTES = 64 * 1024;

const MAX_LOCATOR_FIELD_LENGTH = 512;
const projectionEncoder = new TextEncoder();

export function byteLengthOf(value: string): number {
  return projectionEncoder.encode(value).byteLength;
}

export function normalizedLineNumber(line: unknown, index: number): number {
  const lineNumber = property(line, "lineNumber");
  return typeof lineNumber === "number" &&
    Number.isSafeInteger(lineNumber) &&
    lineNumber > 0
    ? lineNumber
    : index + 1;
}

export function timestampFor(record: unknown): string | number | null {
  if (!record || typeof record !== "object") return null;
  const timestamp = property(record, "timestamp");
  if (typeof timestamp === "string")
    return timestamp.length <= MAX_LOCATOR_FIELD_LENGTH ? timestamp : null;
  if (typeof timestamp === "number" && Number.isFinite(timestamp))
    return timestamp;
  return null;
}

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

export function treeExceedsProjectionLimits(root: unknown): boolean {
  const pending: { value: unknown; depth: number }[] = [
    { value: root, depth: 0 },
  ];
  let nodes = 0;
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    nodes += 1;
    if (nodes > MAX_PROJECTION_NODES || depth > MAX_PROJECTION_DEPTH)
      return true;
    if (value && typeof value === "object") {
      const children = Array.isArray(value) ? value : Object.values(value);
      for (const child of children)
        pending.push({ value: child, depth: depth + 1 });
    }
  }
  return false;
}

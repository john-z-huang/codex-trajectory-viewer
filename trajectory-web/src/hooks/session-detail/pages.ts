import type { RefObject } from "react";
import type {
  RolloutMetadataDto,
  RolloutLineDto,
  SessionMetadataDto,
  SessionWindowDto,
} from "../../types/api.ts";
import type { PagedRolloutEntry } from "../../types/timeline.ts";
import { property } from "../../lib/json-fields.ts";
import { SessionViewError } from "../../lib/session-view-requests.ts";
import { projectRolloutLines } from "../../lib/rollout.ts";
import type { PageCache, RequestToken } from "./model.ts";
export function messageFromError(reason: unknown, fallback: string): string {
  const message = property(reason, "message");
  return typeof message === "string" && message ? message : fallback;
}

export function cancelRequest(ref: RefObject<RequestToken | null>): void {
  const current = ref.current;
  ref.current = null;
  if (!current) return;
  current.controller?.abort();
  current.task?.cancel();
}

export function isStaleRevision(error: unknown): boolean {
  return (
    error instanceof SessionViewError &&
    (error.status === 409 || error.code === "stale_revision")
  );
}

export function boundedLine(
  line: number | undefined,
  totalLines: number,
): number {
  if (totalLines <= 0) return 0;
  return Math.max(
    1,
    Math.min(
      totalLines,
      typeof line === "number" && Number.isSafeInteger(line) ? line : 1,
    ),
  );
}

export function pageStart(
  line: number,
  totalLines: number,
  pageSize: number,
): number {
  if (totalLines <= 0) return 0;
  const safeLine = boundedLine(line, totalLines);
  const size = Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 32;
  return Math.floor((safeLine - 1) / size) * size + 1;
}

export function pageEnd(
  start: number,
  totalLines: number,
  pageSize: number,
): number {
  if (totalLines <= 0) return 0;
  return Math.min(totalLines, start + pageSize - 1);
}

export function validateWindow(
  value: unknown,
): asserts value is SessionWindowDto {
  const rollout = property(value, "rollout");
  if (
    !value ||
    !rollout ||
    !Array.isArray(property(value, "lines")) ||
    typeof property(rollout, "revision") !== "string"
  ) {
    throw new Error("会话窗口响应格式无效");
  }
}

export function metadataFromWindow(
  value: SessionWindowDto,
): SessionMetadataDto {
  const metadata: SessionMetadataDto = { ...value };
  Reflect.deleteProperty(metadata, "lines");
  Reflect.deleteProperty(metadata, "rollout");
  return metadata;
}

export function projectPage(
  cache: PageCache,
  sessionId: string,
  { rollout, lines }: { rollout: RolloutMetadataDto; lines: RolloutLineDto[] },
): { start: number; entries: readonly PagedRolloutEntry[] } {
  const start = Number.isSafeInteger(rollout?.startLine)
    ? rollout.startLine
    : (lines[0]?.lineNumber ?? 0);
  const entries = projectRolloutLines(lines, {
    revision: rollout.revision,
    sessionId,
  });
  if (!cache.set(rollout.revision, start, entries))
    throw new Error("当前记录页超出本地缓存预算");
  const cached = cache.get(rollout.revision, start);
  if (!cached) throw new Error("无法缓存当前记录页");
  return { start, entries: cached };
}

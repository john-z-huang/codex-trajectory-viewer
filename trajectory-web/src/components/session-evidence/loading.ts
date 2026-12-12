import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
  type StaleSessionResponse,
} from "../../lib/session-view-requests.ts";
import type { ScheduledRequest } from "../../lib/detail-request-scheduler.ts";
import type { RolloutPageDto, SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import {
  appendHistoryPage,
  appendRolloutPage,
  type EvidenceData,
} from "./data.ts";

export interface EvidenceLoadContext {
  detail: SessionMetadataDto;
  rollout?: TimelineProps["rollout"];
  tabId?: string;
  signal: AbortSignal;
  isCurrent(): boolean;
  current(): EvidenceData;
  update(transform: (current: EvidenceData) => EvidenceData): void;
}

async function awaitTask<Value>(
  task: ScheduledRequest<Value>,
  signal: AbortSignal,
): Promise<Value> {
  const cancel = () => task.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await task.promise;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function requestOptions(context: EvidenceLoadContext) {
  return {
    signal: context.signal,
    isCurrent: context.isCurrent,
    priority: 1,
    tabId: context.tabId,
  };
}

function rolloutRevision(context: EvidenceLoadContext): string {
  const rollout = context.rollout;
  if (!rollout)
    throw new Error("JSONL 缺少完整分页信息，请刷新会话后继续整合。");
  const revision = rollout.revision;
  if (
    typeof revision !== "string" ||
    !revision ||
    !Number.isSafeInteger(rollout.totalLines) ||
    Number(rollout.totalLines) < 0
  )
    throw new Error("JSONL 缺少完整分页信息，请刷新会话后继续整合。");
  return revision;
}

async function loadRolloutBatch(context: EvidenceLoadContext) {
  if (context.current().rolloutComplete) return;
  const revision = rolloutRevision(context);
  for (let count = 0; count < 8; count += 1) {
    if (!context.isCurrent() || context.current().rolloutComplete) return;
    const line = context.current().loadedLines + 1;
    const task: ScheduledRequest<RolloutPageDto | StaleSessionResponse> =
      enqueueSessionView(
        context.detail.id,
        { view: "page", revision, line },
        requestOptions(context),
      );
    const value = await awaitTask(task, context.signal);
    if (!context.isCurrent() || value === STALE_SESSION_RESPONSE) return;
    if (
      value.rollout.revision !== revision ||
      value.rollout.startLine !== line ||
      value.rollout.endLine < line
    )
      throw new Error("JSONL 分页版本或位置不匹配，请刷新会话。");
    context.update((current) =>
      appendRolloutPage(current, value, context.detail.id),
    );
  }
}

async function loadHistoryBatch(context: EvidenceLoadContext) {
  if (context.current().historyComplete || !context.isCurrent()) return;
  if (!context.detail.supplementRevision)
    throw new Error("SQLite 缺少快照版本，请刷新会话后继续整合。");
  const task = enqueueSessionView(
    context.detail.id,
    {
      view: "history",
      historyPage: context.current().nextHistoryPage,
      supplementRevision: context.detail.supplementRevision,
    },
    requestOptions(context),
  );
  const value = await awaitTask(task, context.signal);
  if (!context.isCurrent() || value === STALE_SESSION_RESPONSE) return;
  context.update((current) => appendHistoryPage(current, value.supplement));
}

function loadError(reason: unknown): string {
  if (reason instanceof SessionViewError && reason.status === 409)
    return "来源数据已变化，请刷新会话；当前已加载内容保持不变。";
  return reason instanceof Error
    ? reason.message
    : "整合数据读取失败，请重试。";
}

export async function loadEvidenceBatch(context: EvidenceLoadContext) {
  const results = await Promise.allSettled([
    loadRolloutBatch(context),
    loadHistoryBatch(context),
  ]);
  if (!context.isCurrent()) return;
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [loadError(result.reason)] : [],
  );
  context.update((current) => ({
    ...current,
    error: errors.length ? errors.join(" ") : null,
  }));
}

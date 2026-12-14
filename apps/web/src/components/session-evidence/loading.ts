import {
  enqueueSessionView,
  SessionViewError,
  STALE_SESSION_RESPONSE,
  type StaleSessionResponse,
} from "../../lib/session-view-requests.ts";
import type { ScheduledRequest } from "../../lib/detail-request-scheduler.ts";
import type { RolloutPageDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import {
  appendHistoryPage,
  appendRolloutPage,
  type EvidenceData,
  type EvidenceDetail,
} from "./data.ts";

export interface EvidenceLoadContext {
  detail: EvidenceDetail;
  agentToken?: string;
  projectOnly?: boolean;
  lineLimit?: number;
  rollout?: TimelineProps["rollout"];
  signal: AbortSignal;
  isCurrent(): boolean;
  current(): EvidenceData;
  update(transform: (current: EvidenceData) => EvidenceData): void;
}

export async function awaitTask<Value>(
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
  const pages = context.projectOnly ? 2 : 8;
  for (let count = 0; count < pages; count += 1) {
    if (!context.isCurrent() || context.current().rolloutComplete) return;
    const current = context.current();
    const line = current.recheckLastLine
      ? current.loadedLines
      : current.loadedLines + 1;
    const task: ScheduledRequest<RolloutPageDto | StaleSessionResponse> =
      enqueueSessionView(
        context.detail.id,
        { view: "page", revision, line, exact: 1 },
        requestOptions(context),
      );
    const value = await awaitTask(task, context.signal);
    if (!context.isCurrent() || value === STALE_SESSION_RESPONSE) return;
    const page = validatedPrefix(value, context, line);
    context.update((current) =>
      appendRolloutPage(
        current,
        page,
        context.projectOnly
          ? { id: context.detail.id, projectOnly: true }
          : context.detail.id,
      ),
    );
  }
}
// The last physical page can straddle a rewind. Validate the original
// revision and page before projecting any line into the inherited branch.
function validatedPrefix(
  page: RolloutPageDto,
  context: EvidenceLoadContext,
  line: number,
) {
  const current = context.current();
  const totalLines = context.rollout?.totalLines ?? current.totalLines;
  validatePage(page, { ...current, totalLines }, line);
  const limit = context.lineLimit;
  if (limit === undefined) return page;
  if (!Number.isSafeInteger(limit) || limit < line || limit > totalLines)
    throw new Error("继承历史范围无效。");
  return {
    rollout: {
      ...page.rollout,
      totalLines: limit,
      endLine: Math.min(page.rollout.endLine, limit),
    },
    lines: page.lines.filter((record) => record.lineNumber <= limit),
  };
}
function validatePage(
  value: RolloutPageDto,
  current: EvidenceData,
  line: number,
) {
  const { rollout, lines } = value;
  if (
    rollout.revision !== current.revision ||
    rollout.totalLines !== current.totalLines ||
    rollout.startLine !== line ||
    rollout.endLine < line ||
    rollout.endLine > current.totalLines ||
    lines.length !== rollout.endLine - line + 1 ||
    lines.length > 32 ||
    lines.some((l, i) => l.lineNumber !== line + i)
  )
    throw new Error("JSONL 分页版本或位置不匹配，请刷新会话。");
}

async function loadHistoryBatch(context: EvidenceLoadContext) {
  if (context.current().historyComplete || !context.isCurrent()) return;
  if (!context.detail.supplementRevision)
    throw new Error("SQLite 缺少快照版本，请刷新会话后继续整合。");
  const task = enqueueSessionView(
    context.detail.id,
    {
      view: "history",
      agentToken: context.agentToken,
      historyPage: context.current().nextHistoryPage,
      supplementRevision: context.detail.supplementRevision,
    },
    requestOptions(context),
  );
  const value = await awaitTask(task, context.signal);
  if (!context.isCurrent() || value === STALE_SESSION_RESPONSE) return;
  if (
    context.agentToken &&
    (value.threadId !== context.current().threadId ||
      value.supplementRevision !== context.current().supplementRevision)
  )
    throw new Error("子代理 SQLite 身份或快照不匹配，请刷新会话。");
  context.update((current) => ({
    ...appendHistoryPage(current, value.supplement),
    agentHistory: value.agentHistory
      ? [...current.agentHistory, ...value.agentHistory]
      : current.agentHistory,
  }));
}

export function loadError(reason: unknown): string {
  if (reason instanceof SessionViewError && reason.code === "agent_conflict")
    return reason.message;
  if (reason instanceof SessionViewError && reason.status === 409)
    return "来源数据已变化，请刷新会话；当前已加载内容保持不变。";
  return reason instanceof Error
    ? reason.message
    : "整合数据读取失败，请重试。";
}

function failure(result: PromiseSettledResult<void>, previous?: string) {
  return result.status === "rejected" ? loadError(result.reason) : previous;
}

export async function loadEvidenceBatch(context: EvidenceLoadContext) {
  const failed = context.projectOnly
    ? context.current().sourceErrors
    : undefined;
  const [jsonl, sqlite] = await Promise.allSettled([
    failed?.jsonl ? undefined : loadRolloutBatch(context),
    failed?.sqlite ? undefined : loadHistoryBatch(context),
  ]);
  if (!context.isCurrent()) return;
  const sourceErrors = {
    jsonl: failure(jsonl, failed?.jsonl),
    sqlite: failure(sqlite, failed?.sqlite),
  };
  const errors = Object.values(sourceErrors).filter(Boolean);
  context.update((current) => ({
    ...current,
    sourceErrors,
    error: errors.join(" ") || null,
  }));
}

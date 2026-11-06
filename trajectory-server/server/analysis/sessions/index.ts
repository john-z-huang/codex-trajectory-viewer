/**
 * 读取有界会话列表、精确身份筛选与来源概览。
 */
import { summary, type Summary } from "./summary.js";
import {
  AnalysisError,
  budgetError,
  digest,
  integerParam,
  jsonBytes,
} from "../protocol.js";
import { readAnalysisThreadSummaries } from "../sqlite/index.js";
import { mergeThreadSummary } from "../../session-discovery.js";
import {
  optional,
  type AnalysisContext,
  type AnalysisSessionContext,
} from "../http.js";
import type { Session, SessionSummary, JsonRecord } from "../../types.js";

/**
 * 校验会话列表的精确身份、cwd 和归档条件。
 */
function listFilters(url: URL) {
  const archived = url.searchParams.get("archived") ?? "all";
  if (!["all", "only", "exclude"].includes(archived))
    throw new AnalysisError(
      400,
      "invalid_input",
      "archived 必须是 all、only 或 exclude。",
    );
  return {
    id: optional(url, "sessionId"),
    query: optional(url, "q", 256),
    cwd: optional(url, "cwd", 65536),
    archived,
  };
}
type ListFilters = ReturnType<typeof listFilters>;
/**
 * 按记录已有元数据匹配会话，避免扫描项目目录。
 */
function matchesSession(
  session: SessionSummary,
  metadata: JsonRecord | undefined,
  filters: ListFilters,
) {
  if (filters.cwd && session.cwd !== filters.cwd) return false;
  if (
    filters.archived !== "all" &&
    session.archived !== (filters.archived === "only")
  )
    return false;
  if (!filters.query || metadata?.__analysis_query_match) return true;
  return [session.title, session.preview, session.sessionId, session.cwd].some(
    (value) => value.includes(filters.query!),
  );
}
/**
 * 校验列表游标与当前筛选结果范围。
 */
function listPosition(context: AnalysisContext, scope: string, total: number) {
  const cursor = optional(context.url, "cursor");
  const position = cursor
    ? context.tokens.read(cursor)
    : { k: "sessions", f: scope, i: 0 };
  if (
    position.k !== "sessions" ||
    position.f !== scope ||
    !Number.isSafeInteger(position.i) ||
    Number(position.i) < 0 ||
    Number(position.i) > total
  )
    throw new AnalysisError(
      400,
      "invalid_cursor",
      "会话分页引用已失效，请重新搜索。",
    );
  return Number(position.i);
}
/**
 * 返回有界会话摘要及绑定范围的继续游标。
 */
function pageSessions(
  context: AnalysisContext,
  sessions: Summary[],
  scope: string,
) {
  const limit = integerParam(context.url, "limit", {
    fallback: 20,
    min: 1,
    max: 50,
  });
  const items: Summary[] = [];
  let index = listPosition(context, scope, sessions.length);
  /**
   * 组装当前累计内容和继续位置的响应。
   */
  const body = () => ({
    sessions: items,
    total: sessions.length,
    nextCursor:
      index < sessions.length
        ? context.tokens.sign({ k: "sessions", f: scope, i: index })
        : null,
  });
  for (const session of sessions.slice(index, index + limit)) {
    items.push(session);
    index += 1;
    if (jsonBytes(body()) <= context.maxBytes) continue;
    items.pop();
    index -= 1;
    if (!items.length) throw budgetError();
    break;
  }
  return body();
}
/**
 * 组合已发现会话与受限 SQLite 元数据后执行分页。
 */
export async function listAnalysisSessions(context: AnalysisContext) {
  // limit 在读取补充元数据前验证，维持原路由的错误优先级。
  integerParam(context.url, "limit", { fallback: 20, min: 1, max: 50 });
  const filters = listFilters(context.url);
  const candidates = filters.id
    ? context.sessions.filter((session) => session.sessionId === filters.id)
    : context.sessions;
  const metadata = await readAnalysisThreadSummaries(
    candidates,
    context.sqliteOptions,
    filters.query,
  );
  const sessions = candidates
    .map((session) =>
      mergeThreadSummary(session, metadata.get(session.sessionId)),
    )
    .filter((session) =>
      matchesSession(session, metadata.get(session.sessionId), filters),
    )
    .map(summary);
  const scope = digest(
    JSON.stringify([
      filters.id,
      filters.query,
      filters.cwd,
      filters.archived,
      sessions,
    ]),
  );
  return pageSessions(context, sessions, scope);
}
/**
 * 仅从已发现会话中选择有明确父子证据的子代理。
 */
function childSessions(
  context: AnalysisSessionContext,
  activities: Array<{ threadId: string }>,
) {
  const ids = new Set(activities.map((activity) => activity.threadId));
  return context.sessions.filter(
    (candidate) =>
      candidate.id !== context.session.id &&
      !candidate._agent?.conflict &&
      (candidate._agent?.parentThreadId === context.session.sessionId ||
        ids.has(candidate.sessionId)),
  );
}
/**
 * 报告无法解析为已发现会话的活动证据。
 */
function subagentWarnings(
  children: Session[],
  activities: Array<{ threadId: string }>,
  warning?: string | null,
) {
  const missing = activities.some(
    (activity) =>
      !children.some((child) => child.sessionId === activity.threadId),
  );
  const warnings = warning ? [warning] : [];
  if (missing) warnings.push("部分子代理活动没有可用的已发现会话。");
  return { missing, warnings };
}
/**
 * 组合会话身份、独立来源版本和有界子代理摘要。
 */
export async function sessionOverview(context: AnalysisSessionContext) {
  const overview = await context.reader.readOverview(
    context.session._path,
    context.signal,
  );
  const children = childSessions(context, overview.activities);
  const metadata = await readAnalysisThreadSummaries(
    [context.session, ...children],
    context.sqliteOptions,
  );
  const childSummaries = children.map((child) =>
    summary(mergeThreadSummary(child, metadata.get(child.sessionId))),
  );
  const { revision, totalLines, totalBytes, summaryComplete, summaryWarning } =
    overview.rollout;
  const { missing, warnings } = subagentWarnings(
    children,
    overview.activities,
    summaryWarning,
  );
  const body = {
    session: summary(
      mergeThreadSummary(
        context.session,
        metadata.get(context.session.sessionId),
      ),
    ),
    rollout: { revision, totalLines, totalBytes, summaryComplete, warnings },
    sqlite: await context.sqlite.overview(context.session),
    subagents: [] as Summary[],
    subagentsTotal: childSummaries.length,
    subagentsComplete: summaryComplete && !missing,
  };
  for (const child of childSummaries) {
    body.subagents.push(child);
    if (jsonBytes(body) > context.maxBytes) {
      body.subagents.pop();
      body.subagentsComplete = false;
      break;
    }
  }
  return body;
}

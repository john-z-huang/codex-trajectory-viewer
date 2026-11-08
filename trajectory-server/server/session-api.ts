/** 已发现会话的路由入口；读取、投影及传输由各业务模块负责。 */
import { handleAnalysisApi } from "./analysis/index.js";
import { discoverSessions } from "./session-discovery.js";
import { routeForRequest } from "./logger.js";
import type { Session } from "./types.js";
import type {
  SessionApiContext,
  SessionApiOptions,
  SessionDetailContext,
} from "./session-api/context.js";
import { sendJson } from "./session-api/http.js";
import { sendSessionList } from "./session-api/projections.js";
import { sendHistory, sendHistorySearch } from "./session-api/history.js";
import { sendLegacyDetail } from "./session-api/detail.js";
import { sendRolloutView } from "./session-api/rollout.js";

const pagedViews = new Set(["window", "page", "raw", "download", "search"]);

function findRequestedSession(sessions: Session[], id: string) {
  let decoded: string;
  try {
    decoded = Buffer.from(id, "base64url").toString();
  } catch {
    decoded = "";
  }
  // 不透明 ID 和发现时的相对路径必须同时匹配，不能直接将请求路径用于文件读取。
  return sessions.find(
    (session) => session.id === id && session._relativePath === decoded,
  );
}

function historyPageFrom(url: URL) {
  const page = Number(url.searchParams.get("historyPage") ?? 1);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

async function dispatchDetail(context: SessionDetailContext) {
  const view = context.url.searchParams.get("view");
  if (view === "history-search") return sendHistorySearch(context);
  if (view === "history") return sendHistory(context);
  if (view === null) return sendLegacyDetail(context);
  if (!pagedViews.has(view)) {
    sendJson(context.response, 400, {
      error: "Unsupported session view",
      code: "invalid_view",
    });
    return;
  }
  await sendRolloutView(context, view);
}

async function handleDiscoveredSession(context: SessionApiContext) {
  const sessions = await discoverSessions(context.home);
  const id = context.url.pathname.slice("/api/sessions/".length);
  const session = findRequestedSession(sessions, id);
  if (!session) {
    sendJson(context.response, 404, { error: "Session not found" });
    return;
  }
  await dispatchDetail({
    ...context,
    session,
    sessions,
    historyPage: historyPageFrom(context.url),
  });
}

export async function handleSessionApi(
  options: SessionApiOptions,
): Promise<boolean> {
  const {
    request,
    response,
    url,
    home,
    reader,
    sqliteHome,
    sqliteSnapshotRoot,
  } = options;
  const sqliteOptions = {
    codexHome: home,
    sqliteHome,
    tempRoot: sqliteSnapshotRoot,
  };
  if (
    await handleAnalysisApi({
      request,
      response,
      url,
      home,
      reader,
      sqliteOptions,
    })
  )
    return true;
  const context = {
    ...options,
    sqliteOptions,
    route: routeForRequest(
      url.pathname,
      url.searchParams.get("view"),
      request.method ?? "GET",
    ),
  };
  if (url.pathname === "/api/sessions") {
    await sendSessionList(context);
    return true;
  }
  if (!url.pathname.startsWith("/api/sessions/")) return false;
  await handleDiscoveredSession(context);
  return true;
}

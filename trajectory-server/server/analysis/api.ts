/**
 * 组合 MCP 会话读取路由、取消信号与安全错误响应。
 */
import {
  AnalysisError,
  AnalysisTokens,
  budgetError,
  integerParam,
  jsonBytes,
  requiredParam,
} from "./protocol.js";
import { AnalysisSQLiteStore } from "./sqlite/index.js";
import { discoverSessions } from "../session-discovery.js";
import {
  RolloutReaderError,
  type RolloutReaderStore,
} from "../rollout-reader.js";
import { send, type AnalysisApiOptions, type AnalysisContext } from "./http.js";
import { listAnalysisSessions, sessionOverview } from "./sessions/index.js";
import { rolloutPage, rolloutRaw, rolloutSearch } from "./rollout/index.js";
import { sqliteView } from "./sqlite-view.js";
export type { AnalysisApiOptions } from "./http.js";

const states = new WeakMap<
  RolloutReaderStore,
  { tokens: AnalysisTokens; sqlite: AnalysisSQLiteStore }
>();
/**
 * 复用当前 Server 的签名与读取状态，避免请求间失去版本关联。
 */
function stateFor(options: AnalysisApiOptions) {
  const known = states.get(options.reader);
  if (known) return known;
  const tokens = new AnalysisTokens();
  const state = {
    tokens,
    sqlite: new AnalysisSQLiteStore(tokens, options.sqliteOptions),
  };
  states.set(options.reader, state);
  return state;
}
/**
 * 将读取错误映射为稳定且不泄露原始内容的协议分类。
 */
function readerErrorCode(status: number) {
  if (status === 409) return "stale_revision";
  if (status === 404) return "not_found";
  if (status >= 500) return "source_unavailable";
  return "invalid_input";
}
/**
 * 输出受限分析错误而不暴露内部异常结构。
 */
function sendFailure(response: AnalysisApiOptions["response"], error: unknown) {
  if (error instanceof AnalysisError) {
    send(response, error.status, { error: error.message, code: error.code });
    return;
  }
  if (error instanceof RolloutReaderError) {
    const status = error.status === 416 ? 400 : error.status;
    send(response, status >= 500 ? 503 : status, {
      error: error.message,
      code: readerErrorCode(status),
    });
    return;
  }
  if (error instanceof Error && error.name === "AbortError") return;
  send(response, 503, {
    error: "本机会话数据源暂时不可用。",
    code: "source_unavailable",
  });
}
/**
 * 仅将已发现会话交给明确支持的详情视图。
 */
async function detailView(context: AnalysisContext) {
  const ref = context.url.pathname.slice("/api/mcp/sessions/".length);
  const session = context.sessions.find((candidate) => candidate.id === ref);
  if (!session)
    throw new AnalysisError(404, "not_found", "未找到已发现的会话引用。");
  const view = requiredParam(context.url, "view", 64);
  const detail = { ...context, session };
  switch (view) {
    case "overview":
      return sessionOverview(detail);
    case "page":
      return rolloutPage(detail);
    case "raw":
      return rolloutRaw(detail);
    case "search":
      return rolloutSearch(detail);
    case "sqlite":
    case "sqlite-value":
    case "history-search":
      return sqliteView(detail, view);
    default:
      throw new AnalysisError(400, "invalid_input", "view 不受支持。");
  }
}
/**
 * 把客户端断开转换为读取取消信号并提供监听清理。
 */
function watchCancellation({ request, response }: AnalysisApiOptions) {
  const controller = new AbortController();
  /**
   * 在连接关闭后取消未完成工作。
   */
  const onClose = () => {
    if (!response.writableEnded) controller.abort();
  };
  request.once("aborted", onClose);
  response.once("close", onClose);
  return {
    signal: controller.signal,
    /**
     * 移除本次请求的取消监听，避免遗留回调。
     */
    dispose() {
      request.off("aborted", onClose);
      response.off("close", onClose);
    },
  };
}
/**
 * 发现允许的会话并分派有界只读查询。
 */
export async function handleAnalysisApi(
  options: AnalysisApiOptions,
): Promise<boolean> {
  const { response, url } = options;
  if (
    url.pathname !== "/api/mcp/sessions" &&
    !url.pathname.startsWith("/api/mcp/sessions/")
  )
    return false;
  const state = stateFor(options);
  const cancellation = watchCancellation(options);
  try {
    const maxBytes = integerParam(url, "maxBytes", {
      fallback: 16384,
      min: 2048,
      max: 65536,
    });
    const context = {
      ...options,
      ...state,
      maxBytes,
      sessions: await discoverSessions(options.home),
      signal: cancellation.signal,
    };
    const result =
      url.pathname === "/api/mcp/sessions"
        ? await listAnalysisSessions(context)
        : await detailView(context);
    if (jsonBytes(result) > maxBytes) throw budgetError();
    send(response, 200, result);
  } catch (error) {
    sendFailure(response, error);
  } finally {
    cancellation.dispose();
  }
  return true;
}

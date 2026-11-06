import type { IncomingMessage, ServerResponse } from "node:http";
import {
  AnalysisError,
  AnalysisTokens,
  boundedText,
  budgetError,
  digest,
  integerParam,
  jsonBytes,
  requiredParam,
  utf8Prefix,
} from "./analysis-utils.js";
import {
  ANALYSIS_TABLES,
  AnalysisSQLiteStore,
  readAnalysisThreadSummaries,
  type AnalysisTable,
} from "./analysis-sqlite.js";
import { discoverSessions, mergeThreadSummary } from "./session-discovery.js";
import {
  RolloutReaderError,
  type RolloutLineRecord,
  type RolloutReaderStore,
} from "./rollout-reader.js";
import type { SQLiteSnapshotOptions } from "./sqlite-snapshot.js";
import type { SessionSummary } from "./types.js";
import { jsonlFilterType, parseTypeFilters } from "./analysis-filters.js";
import {
  readFilteredRollout,
  searchFilteredRollout,
} from "./analysis-filtered-rollout.js";

export interface AnalysisApiOptions {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  home: string;
  reader: RolloutReaderStore;
  sqliteOptions: SQLiteSnapshotOptions;
}
interface Summary {
  sessionRef: string;
  sessionId: string;
  title: string;
  preview: string;
  cwd: string;
  archived: boolean;
  timestamp: string;
  agent: SessionSummary["agent"];
}
const states = new WeakMap<
  RolloutReaderStore,
  { tokens: AnalysisTokens; sqlite: AnalysisSQLiteStore }
>();

function summary(session: SessionSummary): Summary {
  const agent = session.agent;
  return {
    sessionRef: session.id,
    sessionId: session.sessionId,
    title: boundedText(session.title),
    preview: boundedText(session.preview),
    cwd: session.cwd,
    archived: session.archived,
    timestamp: session.timestamp,
    agent: agent
      ? {
          ...agent,
          agentPath: boundedText(agent.agentPath) || null,
          nickname: boundedText(agent.nickname) || null,
          role: boundedText(agent.role) || null,
        }
      : null,
  };
}

function optional(url: URL, name: string, maxLength = 16_384): string | null {
  const value = url.searchParams.get(name);
  if (name === "q" && value === "") return null;
  if (value !== null && (!value || value.length > maxLength))
    throw new AnalysisError(400, "invalid_input", `${name} 长度无效。`);
  return value;
}
function tableParam(url: URL): AnalysisTable {
  const table = requiredParam(url, "table", 64);
  if (!Object.hasOwn(ANALYSIS_TABLES, table))
    throw new AnalysisError(
      400,
      "invalid_input",
      "table 必须是受支持的 SQLite 表。",
    );
  return table as AnalysisTable;
}
function send(response: ServerResponse, status: number, body: unknown) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

export async function handleAnalysisApi({
  request,
  response,
  url,
  home,
  reader,
  sqliteOptions,
}: AnalysisApiOptions): Promise<boolean> {
  if (
    url.pathname !== "/api/mcp/sessions" &&
    !url.pathname.startsWith("/api/mcp/sessions/")
  )
    return false;
  let state = states.get(reader);
  if (!state) {
    const tokens = new AnalysisTokens();
    state = { tokens, sqlite: new AnalysisSQLiteStore(tokens, sqliteOptions) };
    states.set(reader, state);
  }
  const { tokens, sqlite } = state;
  const abort = new AbortController();
  const onClose = () => {
    if (!response.writableEnded) abort.abort();
  };
  request.once("aborted", onClose);
  response.once("close", onClose);
  try {
    const maxBytes = integerParam(url, "maxBytes", 16_384, 2048, 65_536);
    const sessions = await discoverSessions(home);
    let result: unknown;
    if (url.pathname === "/api/mcp/sessions") {
      const limit = integerParam(url, "limit", 20, 1, 50);
      const query = optional(url, "q", 256);
      const id = optional(url, "sessionId");
      const cwd = optional(url, "cwd", 65_536);
      const archived = url.searchParams.get("archived") ?? "all";
      if (!["all", "only", "exclude"].includes(archived))
        throw new AnalysisError(
          400,
          "invalid_input",
          "archived 必须是 all、only 或 exclude。",
        );
      const candidates = id
        ? sessions.filter((session) => session.sessionId === id)
        : sessions;
      const metadata = await readAnalysisThreadSummaries(
        candidates,
        sqliteOptions,
        query,
      );
      const filtered = candidates
        .map((session) =>
          mergeThreadSummary(session, metadata.get(session.sessionId)),
        )
        .filter(
          (session) =>
            (!cwd || session.cwd === cwd) &&
            (archived === "all" ||
              session.archived === (archived === "only")) &&
            (!query ||
              metadata.get(session.sessionId)?.__analysis_query_match ||
              [
                session.title,
                session.preview,
                session.sessionId,
                session.cwd,
              ].some((value) => value.includes(query))),
        )
        .map(summary);
      const scope = digest(
        JSON.stringify([id, query, cwd, archived, filtered]),
      );
      const cursor = optional(url, "cursor");
      const position = cursor
        ? tokens.read(cursor)
        : { k: "sessions", f: scope, i: 0 };
      if (
        position.k !== "sessions" ||
        position.f !== scope ||
        !Number.isSafeInteger(position.i) ||
        Number(position.i) < 0 ||
        Number(position.i) > filtered.length
      )
        throw new AnalysisError(
          400,
          "invalid_cursor",
          "会话分页引用已失效，请重新搜索。",
        );
      const items: Summary[] = [];
      let index = Number(position.i);
      const body = () => ({
        sessions: items,
        total: filtered.length,
        nextCursor:
          index < filtered.length
            ? tokens.sign({ k: "sessions", f: scope, i: index })
            : null,
      });
      for (const session of filtered.slice(index, index + limit)) {
        items.push(session);
        index += 1;
        if (jsonBytes(body()) > maxBytes) {
          items.pop();
          index -= 1;
          if (!items.length) throw budgetError();
          break;
        }
      }
      result = body();
    } else {
      const ref = url.pathname.slice("/api/mcp/sessions/".length);
      const session = sessions.find((candidate) => candidate.id === ref);
      if (!session)
        throw new AnalysisError(404, "not_found", "未找到已发现的会话引用。");
      const view = requiredParam(url, "view", 64);
      if (view === "overview") {
        const overview = await reader.readOverview(session._path, abort.signal);
        const activities = new Set(
          overview.activities.map((activity) => activity.threadId),
        );
        const children = sessions.filter(
          (candidate) =>
            candidate.id !== session.id &&
            !candidate._agent?.conflict &&
            (candidate._agent?.parentThreadId === session.sessionId ||
              activities.has(candidate.sessionId)),
        );
        const metadata = await readAnalysisThreadSummaries(
          [session, ...children],
          sqliteOptions,
        );
        const childSummaries = children.map((child) =>
          summary(mergeThreadSummary(child, metadata.get(child.sessionId))),
        );
        const {
          revision,
          totalLines,
          totalBytes,
          summaryComplete,
          summaryWarning,
        } = overview.rollout;
        const warnings = summaryWarning ? [summaryWarning] : [];
        const missing = overview.activities.some(
          (activity) =>
            !children.some((child) => child.sessionId === activity.threadId),
        );
        if (missing) warnings.push("部分子代理活动没有可用的已发现会话。");
        const body = {
          session: summary(
            mergeThreadSummary(session, metadata.get(session.sessionId)),
          ),
          rollout: {
            revision,
            totalLines,
            totalBytes,
            summaryComplete,
            warnings,
          },
          sqlite: await sqlite.overview(session),
          subagents: [] as Summary[],
          subagentsTotal: childSummaries.length,
          subagentsComplete: summaryComplete && !missing,
        };
        for (const child of childSummaries) {
          body.subagents.push(child);
          if (jsonBytes(body) > maxBytes) {
            body.subagents.pop();
            body.subagentsComplete = false;
            break;
          }
        }
        result = body;
      } else if (view === "page") {
        const revision = requiredParam(url, "revision");
        const line = integerParam(url, "line", 1, 1, Number.MAX_SAFE_INTEGER);
        const limit = integerParam(url, "limit", 32, 1, 32);
        const filters = parseTypeFilters(url, "jsonl");
        if (filters) {
          result = await readFilteredRollout(
            reader,
            session._path,
            session.id,
            revision,
            line,
            limit,
            maxBytes,
            filters,
            abort.signal,
          );
        } else {
          const page = await reader.readPage(
            session._path,
            revision,
            line,
            abort.signal,
          );
          const lines: Array<RolloutLineRecord & { filterType: string }> = [];
          const rollout = {
            ...page.rollout,
            startLine: 0,
            endLine: 0,
            pageSize: limit,
          };
          let nextLine: number | null =
            line <= page.rollout.totalLines ? line : null;
          const body = () => ({ rollout, lines, nextLine });
          for (const source of page.lines
            .filter((record) => record.lineNumber >= line)
            .slice(0, limit)) {
            const record = {
              ...source,
              filterType: jsonlFilterType(source, {
                revision,
                sessionId: session.id,
              }),
            };
            lines.push(record);
            rollout.startLine ||= record.lineNumber;
            rollout.endLine = record.lineNumber;
            nextLine =
              record.lineNumber < rollout.totalLines
                ? record.lineNumber + 1
                : null;
            if (jsonBytes(body()) > maxBytes)
              lines[lines.length - 1] = {
                lineNumber: record.lineNumber,
                byteLength: record.byteLength,
                oversized: true,
                filterType: record.filterType,
              };
            if (jsonBytes(body()) > maxBytes) {
              lines.pop();
              rollout.endLine = lines.at(-1)?.lineNumber ?? 0;
              rollout.startLine = lines[0]?.lineNumber ?? 0;
              nextLine = record.lineNumber;
              if (!lines.length) throw budgetError();
              break;
            }
          }
          result = body();
        }
      } else if (view === "raw") {
        const raw = await reader.readRawChunk(
          session._path,
          requiredParam(url, "revision"),
          integerParam(url, "line", 1, 1, Number.MAX_SAFE_INTEGER),
          integerParam(url, "offset", 0, 0, Number.MAX_SAFE_INTEGER),
          abort.signal,
        );
        const bytes = Buffer.from(raw.raw);
        const body = (length: number) => {
          const prefix = utf8Prefix(bytes, length);
          const nextOffset = raw.offset + prefix.length;
          return {
            ...raw,
            raw: prefix.toString("utf8"),
            nextOffset,
            done: nextOffset >= raw.byteLength,
          };
        };
        let low = 0,
          high = bytes.length;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (jsonBytes(body(middle)) <= maxBytes) low = middle;
          else high = middle - 1;
        }
        const bounded = body(low);
        if (!bounded.done && bounded.nextOffset === bounded.offset)
          throw budgetError();
        result = bounded;
      } else if (view === "search") {
        const revision = requiredParam(url, "revision");
        const query = requiredParam(url, "q", 256);
        const afterLine = integerParam(
          url,
          "afterLine",
          0,
          0,
          Number.MAX_SAFE_INTEGER,
        );
        const filters = parseTypeFilters(url, "jsonl");
        if (filters)
          result = await searchFilteredRollout(
            reader,
            session._path,
            session.id,
            revision,
            query,
            afterLine,
            filters,
            abort.signal,
          );
        else {
          const match = await reader.search(
            session._path,
            revision,
            query,
            afterLine,
            abort.signal,
          );
          let filterType: string | undefined;
          if (match.lineNumber !== null)
            await reader.scanWindow(
              session._path,
              revision,
              match.lineNumber,
              1,
              (record) => {
                filterType = jsonlFilterType(record, {
                  revision,
                  sessionId: session.id,
                });
                return "stop";
              },
              abort.signal,
            );
          result = { ...match, ...(filterType ? { filterType } : {}) };
        }
      } else if (view === "sqlite") {
        const table = tableParam(url);
        if (
          table !== "thread_items" &&
          (url.searchParams.has("includeTypes") ||
            url.searchParams.has("excludeTypes"))
        )
          throw new AnalysisError(
            400,
            "invalid_input",
            "类型筛选仅适用于 thread_items 历史记录。",
          );
        result = await sqlite.page(
          session,
          table,
          requiredParam(url, "revision"),
          optional(url, "cursor"),
          integerParam(url, "limit", 5, 1, 50),
          maxBytes,
          parseTypeFilters(url, "sqlite"),
        );
      } else if (view === "sqlite-value") {
        result = await sqlite.value(
          session,
          tableParam(url),
          requiredParam(url, "revision"),
          requiredParam(url, "rowRef"),
          requiredParam(url, "column", 65_536),
          integerParam(url, "offset", 0, 0, Number.MAX_SAFE_INTEGER),
          maxBytes,
        );
      } else if (view === "history-search") {
        result = await sqlite.search(
          session,
          requiredParam(url, "revision"),
          requiredParam(url, "q", 256),
          integerParam(url, "afterIndex", 0, 0, Number.MAX_SAFE_INTEGER),
          parseTypeFilters(url, "sqlite"),
        );
      } else throw new AnalysisError(400, "invalid_input", "view 不受支持。");
    }
    if (jsonBytes(result) > maxBytes) throw budgetError();
    send(response, 200, result);
  } catch (error) {
    if (error instanceof AnalysisError)
      send(response, error.status, { error: error.message, code: error.code });
    else if (error instanceof RolloutReaderError) {
      const status = error.status === 416 ? 400 : error.status;
      send(response, status >= 500 ? 503 : status, {
        error: error.message,
        code:
          status === 409
            ? "stale_revision"
            : status === 404
              ? "not_found"
              : status >= 500
                ? "source_unavailable"
                : "invalid_input",
      });
    } else if (!(error instanceof Error && error.name === "AbortError"))
      send(response, 503, {
        error: "本机会话数据源暂时不可用。",
        code: "source_unavailable",
      });
  } finally {
    request.off("aborted", onClose);
    response.off("close", onClose);
  }
  return true;
}

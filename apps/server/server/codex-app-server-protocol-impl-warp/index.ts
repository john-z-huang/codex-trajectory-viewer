import { HistoryMerge } from "./history-merge.js";
import type { HistoryCompat } from "../codex-app-server-history-compat/index.js";
import * as Effect from "effect/Effect";
import path from "node:path";
import type {
  Thread,
  ThreadItem,
  ThreadAttachment,
  ThreadTurnsListTurn,
} from "@codex-trajectory/codex-app-server-protocol/v2";
import { HistoryError, type Queries } from "./client.js";
import {
  discoverSessions,
  matchingProjects,
  nextPage,
  type Summary,
  type DiscoveryOptions,
} from "./discovery.js";
import { projectKey } from "./project-scope.js";
import { groupProjects } from "./projects.js";
import { relatedSessions } from "./related-sessions.js";

export { discoverSessions };
export { CodexClient, HistoryError, type Queries } from "./client.js";
export class CodexAppServerProtocolImplWarp {
  private index = new Map<string, Summary>();
  private catalog = groupProjects([]);
  private history: HistoryMerge;
  constructor(
    private client: Queries,
    compat?: HistoryCompat,
  ) {
    this.history = new HistoryMerge(compat);
  }
  async projects(signal: AbortSignal) {
    const rows = await discoverSessions(this.client, {
      signal,
      useStateDbOnly: true,
    });
    signal.throwIfAborted();
    // 只在完整读取后替换目录，选择项目沿用同一批摘要，不重复发现。
    this.catalog = groupProjects(rows);
    return [...this.catalog.values()].map(({ sessions, ...project }) => ({
      ...project,
      sessionCount: sessions.length,
    }));
  }
  projectSessions(id: string) {
    const project = this.catalog.get(id);
    if (!project) throw new HistoryError("项目不存在，请刷新项目列表。", 404);
    return this.register(project.sessions);
  }
  async list(options: DiscoveryOptions = {}) {
    const rows = await discoverSessions(this.client, options);
    options.signal?.throwIfAborted();
    return this.register(rows);
  }
  private register(rows: Summary[]) {
    // 其他搜索结果中的已打开标签仍需按原 ID 读取详情。
    for (const row of rows) this.index.set(row.id, row);
    return rows;
  }
  async search(query: string, pinned: string[], signal: AbortSignal) {
    const projects = path.isAbsolute(query)
      ? [path.resolve(query)]
      : await matchingProjects(this.client, query, signal);
    const excluded = new Set(pinned.map(projectKey));
    return this.list({
      cwd: projects.filter((cwd) => !excluded.has(projectKey(cwd))),
      signal,
    });
  }
  private async readThread(threadId: string) {
    const { thread } = await this.client.request("thread/read", {
      threadId,
      includeTurns: false,
    });
    if (
      thread?.id !== threadId ||
      !["legacy", "paginated"].includes(thread.historyMode)
    )
      throw new HistoryError("线程或历史版本不匹配。");
    return thread;
  }
  async detail(id: string, url: URL, signal: AbortSignal) {
    const cursor = parseCursor(url);
    const summary = this.index.get(id);
    if (!summary) throw new HistoryError("会话不存在，请刷新列表。", 404);
    const threadId = summary.threadId;
    signal.throwIfAborted();
    const thread = await this.readThread(threadId);
    signal.throwIfAborted();
    const { page, turns } = await this.turnPage(thread, cursor, signal);
    signal.throwIfAborted();
    const [goal, attachments] = cursor
      ? []
      : await this.supplements(threadId, signal);
    signal.throwIfAborted();
    const nextCursor = nextPage(
      page.nextCursor,
      new Set(cursor ? [cursor] : []),
    );
    const related = await relatedSessions(this.client, this.index, {
      parent: summary,
      turns,
      signal,
    });
    return {
      summary,
      ...related,
      thread,
      goal,
      attachments,
      ...(await this.history.page({
        thread,
        turns: turns.reverse(),
        cursor,
        nextCursor,
        signal,
      })),
      nextCursor,
      itemsRevision: page.itemsRevision ?? null,
    };
  }
  private async turnPage(
    thread: Thread,
    cursor: string | null,
    signal: AbortSignal,
  ) {
    const threadId = thread.id;
    const paginated = thread.historyMode === "paginated";
    const page = await this.client.request("thread/turns/list", {
      threadId,
      cursor,
      limit: 20,
      sortDirection: "desc",
      itemsView: paginated ? "notLoaded" : "full",
    });
    const turns = await this.hydrate(page.data, {
      threadId,
      paginated,
      signal,
    });
    return { page, turns };
  }
  private supplements(threadId: string, signal: AbortSignal) {
    return Promise.all([
      this.client
        .request("thread/goal/get", { threadId })
        .then(({ goal }) =>
          goal === null || goal?.threadId === threadId ? goal : undefined,
        )
        .catch(() => undefined),
      this.attachments(threadId, signal).catch(() => undefined),
    ]);
  }
  private async attachments(threadId: string, signal: AbortSignal) {
    const rows = new Map<string, ThreadAttachment>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      signal.throwIfAborted();
      const page = await this.client.request("thread/attachment/list", {
        threadId,
        cursor,
        limit: 100,
      });
      for (const attachment of page.data) {
        if (!attachment.id) throw new HistoryError("附件缺少 ID");
        rows.set(attachment.id, attachment);
      }
      cursor = nextPage(page.nextCursor, seen);
    } while (cursor);
    return [...rows.values()];
  }
  private hydrate(
    data: ThreadTurnsListTurn[],
    {
      threadId,
      paginated,
      signal,
    }: { threadId: string; paginated: boolean; signal: AbortSignal },
  ) {
    return Effect.runPromise(
      Effect.forEach(
        data,
        (turn) =>
          Effect.tryPromise({
            try: async (interrupted): Promise<ThreadTurnsListTurn> => {
              const active = AbortSignal.any([signal, interrupted]);
              active.throwIfAborted();
              if (!turn?.id || !Array.isArray(turn.items))
                throw new HistoryError("轮次格式无效");
              if (turn.itemsView === "full") return turn;
              if (!paginated) throw new HistoryError("旧版历史未返回完整条目");
              return {
                ...turn,
                ...(await this.items(threadId, turn.id, active)),
                itemsView: "full",
              };
            },
            catch: (error) => error,
          }),
        { concurrency: 2 },
      ),
      { signal },
    );
  }
  private async items(threadId: string, turnId: string, signal: AbortSignal) {
    const items: ThreadItem[] = [];
    const itemTimes: Record<
      string,
      { startedAtMs: number | null; completedAtMs: number | null }
    > = Object.create(null);
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      signal.throwIfAborted();
      const page = await this.client.request("thread/items/list", {
        threadId,
        turnId,
        cursor,
        sortDirection: "asc",
        limit: 100,
      });
      for (const row of page.data) {
        if (row.turnId !== turnId || !row.item?.id)
          throw new HistoryError("活动与请求的轮次不匹配。");
        if (Object.hasOwn(itemTimes, row.item.id)) continue;
        items.push(row.item);
        itemTimes[row.item.id] = {
          startedAtMs: row.startedAtMs ?? null,
          completedAtMs: row.completedAtMs ?? null,
        };
      }
      cursor = nextPage(page.nextCursor, seen);
    } while (cursor);
    return { items, itemTimes };
  }
}

function parseCursor(url: URL) {
  const params = url.searchParams;
  if (
    [...params.keys()].some((k) => k !== "cursor") ||
    params.getAll("cursor").length > 1
  )
    throw new HistoryError("不支持的会话参数", 400);
  return params.get("cursor");
}

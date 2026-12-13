import {
  buildAgentGraph,
  sessionIndex,
  type Agent,
} from "../../lib/trajectory/aggregate/agent-graph.ts";
import { aggregateTrajectory } from "../../lib/trajectory/aggregate/model.ts";
import { sourceWarnings } from "../../lib/trajectory/warnings.ts";
import { loadError, type EvidenceData } from "../session-evidence/index.ts";
import {
  windowResource,
  identityConflict,
  readAgent,
  readMore,
  type AggregateInput,
  type Resource,
  type Batch,
} from "./resources.ts";

const MAX_RECORDS = 50000;
const MAX_BYTES = 48 * 1024 * 1024;
const encoder = new TextEncoder();

function addedRows(current: EvidenceData, previous?: EvidenceData) {
  const rows: unknown[] = current.entries.slice(previous?.entries.length ?? 0);
  for (const source of current.sources) {
    const old = previous?.sources.find((s) => s.database === source.database);
    for (const table of source.tables) {
      const start =
        old?.tables.find((t) => t.table === table.table)?.rows.length ?? 0;
      rows.push(...table.rows.slice(start));
    }
  }
  return rows;
}
function warnings(source: Resource) {
  const { model, data } = source;
  const incomplete = data.entries.some(
    (e) => e.projectionLimited || e.oversized,
  );
  return [
    ...new Set([
      ...source.warnings,
      ...sourceWarnings(data.sources),
      ...model.warnings,
      ...(incomplete ? ["部分 JSONL 记录超过预览上限，请展开原文核对。"] : []),
    ]),
  ];
}
function progress(agent: Agent, data?: EvidenceData) {
  const finished = !!data && data.rolloutComplete && data.historyComplete;
  const hasHistory = data?.sources.some(
    (s) =>
      s.database === "thread_history_1.sqlite" &&
      s.tables.some((t) => t.rows.length > 0),
  );
  return {
    finished,
    hasHistory,
    done: finished && !!(agent.sessionId || hasHistory),
  };
}
function canContinue(data?: EvidenceData) {
  if (!data?.sourceErrors) return false;
  return (
    (!data.rolloutComplete && !data.sourceErrors.jsonl) ||
    (!data.historyComplete && !data.sourceErrors.sqlite)
  );
}
function canRead(agent: Agent) {
  return !!(agent.sessionId || agent.history);
}

// One store per root window generation. Each thread pins both revisions on
// its first successful window. Pausing keeps the committed resource only.
export class AggregateStore {
  private readonly index;
  private readonly tabId;
  private readonly sources = new Map<string, Resource>();
  private readonly failures = new Map<
    string,
    { message: string; conflict: boolean }
  >();
  private readonly listeners = new Set<() => void>();
  private controller?: AbortController;
  private bytes = 0;
  private records = 0;
  private limit = false;
  private snapshot;
  constructor(input: AggregateInput) {
    this.index = sessionIndex(input.detail, input.sessions ?? []);
    this.tabId = input.tabId;
    this.accept(windowResource(input));
    this.snapshot = this.project();
  }
  private accept(source: Resource) {
    const { data } = source;
    const added = addedRows(data, this.sources.get(data.threadId)?.data);
    const bytes = added.reduce<number>(
      (sum, row) => sum + encoder.encode(JSON.stringify(row)).length,
      0,
    );
    if (
      this.bytes + bytes > MAX_BYTES ||
      this.records + added.length > MAX_RECORDS
    ) {
      this.limit = true;
      return;
    }
    this.bytes += bytes;
    this.records += added.length;
    this.sources.set(data.threadId, source);
  }
  // 先验证父窗口再调度后代。普通读取失败仍可利用已确认的列表关系。
  private canExpand(agent: Agent) {
    return (
      !canRead(agent) ||
      this.sources.has(agent.threadId) ||
      this.failures.get(agent.threadId)?.conflict === false
    );
  }
  private project() {
    const all = [...this.sources];
    const graph = buildAgentGraph(
      this.index,
      new Map(all.map(([id, s]) => [id, s.links])),
      (agent) => this.canExpand(agent),
    );
    const model = aggregateTrajectory(
      graph,
      new Map(all.map(([id, s]) => [id, s.model])),
    );
    const agents = [...graph.agents.values()].map((agent) => {
      const source = this.sources.get(agent.threadId);
      return {
        agent,
        data: source?.data,
        warnings: source ? warnings(source) : [],
        ...progress(agent, source?.data),
        error:
          this.failures.get(agent.threadId)?.message ??
          source?.data.error ??
          undefined,
        continuing:
          !this.failures.has(agent.threadId) && canContinue(source?.data),
      };
    });
    const pending = agents.filter(
      (s) => canRead(s.agent) && !s.finished && (!s.error || s.continuing),
    );
    return { model, agents, pending, limit: this.limit, records: this.records };
  }
  private publish() {
    this.snapshot = this.project();
    for (const notify of this.listeners) notify();
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => {
      this.listeners.delete(notify);
    };
  };
  read = () => this.snapshot;
  stop = () => {
    this.controller?.abort();
    this.controller = undefined;
  };
  retry = (thread: string) => {
    this.failures.delete(thread);
    const source = this.sources.get(thread);
    if (source)
      this.sources.set(thread, {
        ...source,
        data: { ...source.data, sourceErrors: undefined, error: null },
      });
    this.publish();
    this.start();
  };
  start = () => {
    if (this.controller || this.limit || !this.snapshot.pending.length) return;
    const controller = new AbortController();
    this.controller = controller;
    const batch = {
      signal: controller.signal,
      tabId: this.tabId,
      isCurrent: () => !controller.signal.aborted,
    };
    void this.run(batch).finally(() => {
      if (batch.isCurrent()) this.controller = undefined;
    });
  };
  private async run(batch: Batch) {
    const queue: string[] = [];
    while (batch.isCurrent() && !this.limit && this.snapshot.pending.length) {
      const pending = new Map(
        this.snapshot.pending.map((s) => [s.agent.threadId, s.agent]),
      );
      if (!queue.length) queue.push(...pending.keys());
      const jobs = queue.splice(0, 3).flatMap((id) => {
        const agent = pending.get(id);
        return agent ? [this.load(agent, batch)] : [];
      });
      await Promise.all(jobs);
      if (batch.isCurrent()) this.publish();
    }
  }
  private async load(agent: Agent, batch: Batch) {
    const source = this.sources.get(agent.threadId);
    try {
      const next = source
        ? await readMore({ agent, source }, batch)
        : await readAgent(agent, batch);
      if (next && batch.isCurrent()) this.accept(next);
    } catch (error) {
      if (batch.isCurrent())
        this.failures.set(agent.threadId, {
          message: loadError(error),
          conflict: identityConflict(error),
        });
    }
  }
}
export type AggregateSnapshot = ReturnType<AggregateStore["read"]>;
export type AgentStatus = AggregateSnapshot["agents"][number];

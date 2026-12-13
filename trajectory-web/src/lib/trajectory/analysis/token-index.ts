import type {
  AggregateRow,
  AggregatedSessionTrajectory,
} from "../aggregate/model.ts";
import {
  isModelBoundary,
  isSessionMeta,
  type TokenObservation,
  type TokenValues,
} from "../token-fields.ts";
import type { EvidenceEvent } from "../types.ts";

export const fields = [
  "input",
  "cachedInput",
  "output",
  "reasoning",
  "total",
] as const;
export interface TokenSnapshot extends TokenValues {
  rowId: string;
  threadId: string;
  source: "token_count" | "thread_token_usage";
  scope: "thread";
}
export interface Contribution {
  position: number;
  revision?: string | number;
  sample?: TokenValues;
  basis?: string;
  snapshot?: TokenSnapshot;
  duplicate?: boolean;
  warning?: string;
}
export type TokenIndex = ReadonlyMap<string, Contribution>;
interface Point {
  row: AggregateRow;
  event: EvidenceEvent;
  position: number;
}
interface Reading extends Point {
  token: TokenObservation;
}
interface Response {
  items: Contribution[];
  turn: string | undefined;
  rootTurnId?: string;
  usage: TokenValues | undefined;
  conflict?: boolean;
}
interface Thread {
  previous?: Reading;
  inherited: boolean;
  model?: string;
  responses: Map<string, Response>;
  seen: Set<string>;
  hasResponses: boolean;
}
function discontinuity({ entry, facts }: EvidenceEvent) {
  return (
    entry.warning ||
    entry.kind === "invalid" ||
    entry.projectionLimited ||
    entry.oversized ||
    isSessionMeta(facts.type) ||
    isModelBoundary(facts.type) ||
    [
      "compacted",
      "context_compacted",
      "thread_rolled_back",
      "session_configured",
    ].includes(facts.type)
  );
}
function threadEvents(model: AggregatedSessionTrajectory) {
  const threads = new Map<string, Point[]>();
  for (const row of model.rows.values()) {
    for (const event of row.activity?.events ?? []) {
      if (event.source !== "jsonl") continue;
      if (
        !event.facts.token &&
        event.facts.type !== "turn_context" &&
        !discontinuity(event)
      )
        continue;
      const id = row.agent.threadId;
      const points = threads.get(id) ?? [];
      points.push({ row, event, position: event.locator.position });
      threads.set(id, points);
    }
  }
  return threads;
}
function contextChanged(state: Thread, point: Point) {
  const { facts } = point.event;
  // session_meta.id 是线程身份。分叉历史可能在同一文件中再次出现父线程元数据。
  const copied =
    isSessionMeta(facts.type) &&
    facts.itemId &&
    facts.itemId !== point.row.agent.threadId;
  if (facts.inheritedContext || copied) state.inherited = true;
  if (facts.model && state.model !== facts.model) {
    state.model = facts.model;
    return true;
  }
  return discontinuity(point.event);
}
function snapshot(point: Reading): TokenSnapshot | undefined {
  const { token, row, event } = point;
  if (!token.cumulative) return;
  if (event.facts.type === "token_usage_record" && !event.facts.threadId)
    return;
  return {
    ...token.cumulative,
    rowId: row.id,
    threadId: row.agent.threadId,
    source:
      event.facts.type === "token_count" ? "token_count" : "thread_token_usage",
    scope: "thread",
  };
}
function sameResponse(earlier: Response, point: Reading) {
  const { turnId, rootTurnId } = point.event.facts;
  // 第一条可能没有根轮次。记住首个明确的值，后续缺省不覆盖它。
  earlier.rootTurnId ??= rootTurnId;
  return (
    earlier.turn === turnId &&
    (!rootTurnId || earlier.rootTurnId === rootTurnId) &&
    fields.every((key) => earlier.usage?.[key] === point.token.usage?.[key])
  );
}
function response(state: Thread, point: Reading, item: Contribution) {
  const { responseId, usage } = point.token;
  const { turnId, rootTurnId } = point.event.facts;
  if (!responseId || !point.event.facts.threadId) {
    item.warning = "缺少明确的响应或线程 ID，未累计。";
    return;
  }
  const earlier = state.responses.get(responseId);
  if (!earlier) {
    state.responses.set(responseId, {
      items: [item],
      turn: turnId,
      rootTurnId,
      usage,
    });
    if (usage) item.sample = usage;
    else item.warning = "响应 Token 字段缺失、非法或相互矛盾。";
    return;
  }
  if (!earlier.conflict && sameResponse(earlier, point)) {
    item.duplicate = true;
    earlier.items.push(item);
    return;
  }
  rejectResponse(earlier, item);
}
function rejectResponse(earlier: Response, item: Contribution) {
  item.warning = "相同响应 ID 的轮次、根轮次或用量冲突，未累计。";
  if (earlier.conflict) return;
  earlier.conflict = true;
  for (const previous of earlier.items) {
    previous.sample = undefined;
    previous.duplicate = false;
    previous.warning = item.warning;
  }
}
function sameScope(a: Reading, b: Reading) {
  return (
    a.row.turn.isTurn &&
    !!a.row.rootId &&
    a.row.turn.id === b.row.turn.id &&
    a.row.rootId === b.row.rootId &&
    a.row.delegationId === b.row.delegationId &&
    a.token.window === b.token.window
  );
}
function verified(
  previous: TokenValues,
  current: TokenValues,
  last: TokenValues,
) {
  if (!last.total || last.input == null || last.output == null) return false;
  return fields.every((key) => {
    const a = previous[key],
      b = current[key],
      delta = last[key];
    if (a == null && b == null && delta == null) return true;
    return a != null && b != null && delta != null && b - a === delta;
  });
}
function counter(state: Thread, point: Reading, item: Contribution) {
  const { cumulative } = point.token;
  const previous = state.previous;
  state.previous = cumulative ? point : undefined;
  if (!cumulative) {
    item.warning = "累计快照缺失或字段不一致，未计算差值。";
    return;
  }
  if (state.inherited && !point.event.facts.threadId) {
    state.previous = undefined;
    item.warning = "可能继承上下文且未明确线程，仅展示快照。";
    return;
  }
  const key = JSON.stringify(cumulative);
  if (state.seen.has(key)) item.duplicate = true;
  else if (!state.hasResponses) delta(previous, point, item);
  state.seen.add(key);
}
function delta(
  previous: Reading | undefined,
  point: Reading,
  item: Contribution,
) {
  const { cumulative, last } = point.token;
  if (!previous?.token.cumulative || !sameScope(previous, point)) {
    item.warning = "缺少同一执行范围的基线，仅展示快照。";
    return;
  }
  if (
    !cumulative ||
    !last ||
    !verified(previous.token.cumulative, cumulative, last)
  ) {
    item.warning = "计数重置或差值与最近用量不符，仅展示快照。";
    return;
  }
  item.sample = last;
  item.basis = previous.row.id;
}
function observe(state: Thread, point: Reading): Contribution {
  const { event, row, position } = point;
  if (
    event.ambiguousIdentity ||
    event.facts.identityConflict ||
    event.threadId !== row.agent.threadId ||
    (event.facts.threadId && event.facts.threadId !== row.agent.threadId)
  ) {
    state.previous = undefined;
    return { position, warning: "线程标识冲突或复制的 Token 记录，未累计。" };
  }
  const item: Contribution = { position, snapshot: snapshot(point) };
  if (event.facts.type === "token_usage_record") response(state, point, item);
  else counter(state, point, item);
  return item;
}
function indexThread(points: Point[], index: Map<string, Contribution>) {
  const revisions = new Set(points.map((p) => p.event.locator.revision));
  const { agent } = points[0].row;
  const state: Thread = {
    inherited:
      agent.depth > 0 || agent.guardian || !!agent.identity?.parentThreadId,
    responses: new Map(),
    seen: new Set(),
    hasResponses: points.some(
      ({ event, row }) =>
        event.facts.type === "token_usage_record" &&
        event.facts.threadId === row.agent.threadId &&
        !event.facts.identityConflict,
    ),
  };
  for (const point of points.sort((a, b) => a.position - b.position)) {
    if (contextChanged(state, point)) state.previous = undefined;
    const token = point.event.facts.token;
    if (!token) continue;
    const item: Contribution =
      revisions.size > 1
        ? {
            position: point.position,
            warning: "同一线程的来源版本冲突，未累计。",
          }
        : observe(state, { ...point, token });
    // 保留同一对象，后续发现响应冲突时才能撤销此前的样本和重复标记。
    item.revision = point.event.locator.revision;
    index.set(point.row.id, item);
  }
}
/** 全模型先按线程和来源顺序去重并校验，再允许按活动范围筛选。 */
export function buildTokenIndex(
  model: AggregatedSessionTrajectory,
): TokenIndex {
  const index = new Map<string, Contribution>();
  for (const points of threadEvents(model).values()) indexThread(points, index);
  return index;
}

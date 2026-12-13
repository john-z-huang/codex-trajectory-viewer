import { useId } from "react";
import type { OpenSession } from "../../types/session.ts";
import type { Agent } from "../../lib/trajectory/aggregate/agent-graph.ts";
import type {
  AggregateRow,
  AggregateGroup,
  AggregatedSessionTrajectory,
} from "../../lib/trajectory/aggregate/model.ts";
import type { EvidenceEvent as Evidence } from "../../lib/trajectory/index.ts";
import { ActivityBody, LifeDetails, PhaseTime } from "../timeline/index.ts";
import { EvidenceEvent } from "../session-evidence/index.ts";
import { groupLabel, kinds, eventKind } from "./filters.ts";

export interface CardActions {
  active: boolean;
  tabId?: string;
  onOpenSession?: OpenSession;
  jump: (id: string) => void;
  select: (id: string) => void;
  selected: string;
  model: AggregatedSessionTrajectory;
}
function Records({
  events,
  agent,
  actions,
}: {
  events: Evidence[];
  agent: Agent;
  actions: CardActions;
}) {
  const scope = useId();
  const id = agent.sessionId;
  const ids = new Set(events.map((e) => e.id));
  return (
    <div className="aggregate-evidence">
      {events.map((event) => (
        <div key={JSON.stringify([event.id, event.locator.revision])}>
          <EvidenceEvent
            folded
            scope={scope}
            event={{
              ...event,
              relations: event.relations.filter((r) => ids.has(r.targetId)),
            }}
            active={actions.active}
            revision={event.locator.revision}
            sessionId={id ?? event.sessionId}
            tabId={actions.tabId}
          />
          {id && actions.onOpenSession && (
            <button
              type="button"
              onClick={() =>
                actions.onOpenSession?.(id, {
                  source: event.source,
                  filterType: event.entry.filterType ?? event.entry.kind,
                  ...event.locator,
                })
              }
            >
              定位单会话 ·{" "}
              {event.source === "jsonl" ? "JSONL" : event.locator.table} #
              {event.locator.position}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
export function GroupCard({
  item,
  collapsed,
  actions,
  toggle,
}: {
  item: { header: AggregateGroup; count: number };
  collapsed: boolean;
  actions: CardActions;
  toggle: () => void;
}) {
  const { header, count } = item;
  const { root } = header;
  const open = actions.selected === header.id;
  return (
    <section className="aggregate-group" data-root-turn={root?.turnId ?? ""}>
      <button type="button" aria-expanded={!collapsed} onClick={toggle}>
        {collapsed ? "▸" : "▾"} {groupLabel(header)} · {count} 个活动
      </button>
      {root && <LifeDetails life={root} />}
      {!!root?.boundaries.length && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => actions.select(header.id)}
        >
          轮次证据 · {root.boundaries.length}
        </button>
      )}
      {root && open && (
        <Records
          agent={header.agent}
          events={root.boundaries}
          actions={actions}
        />
      )}
    </section>
  );
}

function preview(row: AggregateRow) {
  if (!row.activity) return "子轮次 · " + row.turn.title;
  const entry = row.activity.display;
  const delegation = entry.subagentActivity;
  if (delegation)
    return (
      delegation.label +
      " · " +
      (delegation.agentPath ?? delegation.agentThreadId)
    );
  const body =
    typeof entry.text === "string" ? entry.text : entry.contentParts?.[0]?.text;
  const title =
    entry.title === kinds[eventKind(row.activity)] ? "" : String(entry.title);
  return (
    [title, body?.slice(0, 160)].filter(Boolean).join(" · ") ||
    String(entry.title)
  );
}
function Cause({ row, actions }: { row: AggregateRow; actions: CardActions }) {
  const cause = row.activity?.relations.find((r) => r.kind === "cause");
  if (!cause) return null;
  const target = actions.model.evidence.get(cause.targetId);
  if (!target || target === row) return null;
  return (
    <button
      type="button"
      className="aggregate-link"
      onClick={() => actions.jump(target.id)}
    >
      ↖ {cause.label}
    </button>
  );
}
function Connection({
  row,
  actions,
}: {
  row: AggregateRow;
  actions: CardActions;
}) {
  const parent = actions.model.rows.get(row.delegationId ?? "");
  if (!parent)
    return row.turn.parentTurnId ? (
      <span>父轮次 {row.turn.parentTurnId}</span>
    ) : null;
  const delegation = parent.activity?.events[0].facts.delegation;
  return (
    <button
      type="button"
      className="aggregate-link"
      onClick={() => actions.jump(parent.id)}
    >
      ↖ {shortLabel(parent.agent)} · {delegation?.label}{" "}
      {delegation?.id ?? parent.turn.turnId}
    </button>
  );
}
function Execution({
  row,
  actions,
}: {
  row: AggregateRow;
  actions: CardActions;
}) {
  const execution = actions.model.executions.get(row.id);
  if (!execution) return null;
  return (
    <button
      type="button"
      className="aggregate-link aggregate-execution"
      onClick={() => actions.jump(execution.id)}
    >
      ↘ 查看执行片段 · {shortLabel(execution.agent)}
    </button>
  );
}
function shortLabel(agent: Agent) {
  if (agent.guardian) return agent.label;
  if (agent.depth === 0) return agent.identity?.agentPath ?? "根代理";
  return agent.label;
}
function Timing({ row }: { row: AggregateRow }) {
  const end = row.activity?.endedAt;
  return (
    <>
      {row.time ? <PhaseTime value={row.time} /> : <span>时间未知</span>}
      {end && end !== row.time && (
        <span>
          结束 <PhaseTime value={end} />
        </span>
      )}
    </>
  );
}
function RowHeading({ row }: { row: AggregateRow }) {
  const { activity, turn, agent } = row;
  const events = activity?.events ?? turn.boundaries;
  const sources = new Set(
    events.map((e) => (e.source === "jsonl" ? "JSONL" : "SQLite")),
  );
  return (
    <>
      <span className="aggregate-meta">
        <strong className="aggregate-badge" title={agent.threadId}>
          {shortLabel(agent)}
        </strong>
        <span>
          {activity ? kinds[eventKind(activity)] : "轮次"} ·{" "}
          {turn.turnId ?? turn.title}
        </span>
        <span>
          {[...sources].join(" + ")} · {events.length} 条证据
        </span>
        <Timing row={row} />
        {activity &&
          (activity.status !== "状态未记录" ||
            ["tool", "delegation", "hook"].includes(activity.kind)) && (
            <span>{activity.status}</span>
          )}
      </span>
      <span className="aggregate-preview">{preview(row)}</span>
    </>
  );
}
function Commands({
  row,
  actions,
}: {
  row: AggregateRow;
  actions: CardActions;
}) {
  return actions.model.commands.get(row.id)?.map((target) => (
    <button
      type="button"
      className="aggregate-link"
      key={target.id}
      onClick={() => actions.jump(target.id)}
    >
      ↘ 协作记录 · {preview(target)}
    </button>
  ));
}
export function AggregateCard({
  row,
  actions,
}: {
  row: AggregateRow;
  actions: CardActions;
}) {
  const { agent, activity, turn } = row;
  const open = actions.selected === row.id;
  return (
    <article
      className="aggregate-card"
      data-agent={agent.threadId}
      data-depth={agent.depth}
      data-kind={activity?.kind ?? "turn"}
      data-turn={turn.turnId}
    >
      <button
        className="aggregate-open"
        type="button"
        aria-expanded={open}
        onClick={() => actions.select(row.id)}
      >
        <RowHeading row={row} />
      </button>
      {!activity && <LifeDetails life={turn} />}
      {row.warning && <span className="warning">{row.warning}</span>}
      {row.timeConflict && (
        <span className="warning">时间与来源或委派顺序冲突</span>
      )}
      <Connection row={row} actions={actions} />
      <Cause row={row} actions={actions} />
      <Commands row={row} actions={actions} />
      <Execution row={row} actions={actions} />
      {open && (
        <>
          {activity && <ActivityBody activity={activity} />}
          <Records
            agent={agent}
            events={activity?.events ?? turn.boundaries}
            actions={actions}
          />
        </>
      )}
    </article>
  );
}

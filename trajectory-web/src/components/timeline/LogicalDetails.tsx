import type { BodyCursor } from "../../types/timeline.ts";
import { useState } from "react";
import type {
  EvidenceEvent,
  LogicalActivity,
  LogicalTurn,
  Lifecycle,
} from "../../lib/trajectory/index.ts";
import { RawContent } from "./raw/RawContent.tsx";
import type { TimelineEventCardProps } from "./model.ts";
import { EventContent } from "./EventContent.tsx";
import { contentSummary } from "./content-model.ts";
import { EMPTY_BODY_CURSOR } from "./entries.ts";

export function PhaseTime({ value }: { value: string | null }) {
  if (!value) return <>未记录</>;
  return (
    <time dateTime={value} title={value}>
      {value.replace("T", " ").replace("Z", " UTC")}
    </time>
  );
}
export function LifeDetails({ life }: { life: Lifecycle }) {
  return (
    <div className="logical-life">
      <strong>{life.status}</strong>
      <span>
        开始 <PhaseTime value={life.startedAt} />
      </span>
      <span>
        结束 <PhaseTime value={life.endedAt} />
      </span>
      <span>
        耗时 {life.durationMs == null ? "未记录" : life.durationMs + " ms"}
      </span>
      {life.warnings.map((warning) => (
        <span key={warning} className="warning">
          {warning}
        </span>
      ))}
    </div>
  );
}
function Execution({ activity }: { activity: LogicalActivity }) {
  const tool = activity.kind === "tool" || activity.kind === "file";
  return (
    <>
      <LifeDetails life={activity} />
      {tool && (
        <div className="logical-life">
          <span>
            {activity.executionEnded ? "执行已结束" : "执行结束未记录"}
          </span>
          <span>{activity.returned ? "结果已返回" : "返回未记录"}</span>
          <span>退出码 {activity.exitCode ?? "未记录"}</span>
          {!activity.output.length && <span>输出未记录</span>}
        </div>
      )}
    </>
  );
}
export function ActivityDetails({ activity }: { activity: LogicalActivity }) {
  if (
    ["tool", "file", "hook", "delegation"].includes(activity.kind) ||
    activity.events.length > 1 ||
    activity.warnings.length
  )
    return <Execution activity={activity} />;
  return null;
}
export function ActivityBody({ activity }: { activity: LogicalActivity }) {
  const [cursor, setCursor] = useState<BodyCursor>(EMPTY_BODY_CURSOR);
  return (
    <div className="logical-body">
      <ActivityDetails activity={activity} />
      <EventContent
        entry={activity.display}
        entryId={activity.id}
        summary={contentSummary(activity.display)}
        cursor={cursor}
        onBodyCursorChange={(_, next) => setCursor(next)}
      />
    </div>
  );
}
type Source = Pick<
  TimelineEventCardProps,
  "sessionId" | "tabId" | "active" | "onRevisionStale"
>;
function PhaseOriginal({
  event,
  source,
}: {
  event: EvidenceEvent;
  source: Source;
}) {
  const [open, setOpen] = useState(false);
  const [offsets, setOffsets] = useState([0]);
  const locator = event.locator;
  const entry = {
    ...event.entry,
    originalLocator: {
      revision: locator.revision,
      lineNumber: locator.position,
    },
  };
  return (
    <details
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="logical-phase"
    >
      <summary>
        {event.source === "jsonl"
          ? `第 ${locator.position} 行`
          : `${locator.table} 第 ${locator.position} 条`}{" "}
        · {event.facts.type || String(entry.title)} ·{" "}
        <PhaseTime value={event.timestamp} />
      </summary>
      {open && (
        <RawContent
          sessionId={source.sessionId}
          tabId={source.tabId}
          active={source.active}
          onRevisionStale={source.onRevisionStale}
          dataSource={event.source === "jsonl" ? "jsonl" : "history"}
          entry={entry}
          offset={offsets.at(-1)!}
          offsetHistory={offsets.slice(0, -1)}
          onOffsetChange={({ mode, offset }) =>
            setOffsets((old) =>
              mode === "back" ? old.slice(0, -1) : [...old, offset],
            )
          }
        />
      )}
    </details>
  );
}
export function PhaseRecords({
  events,
  source,
}: {
  events: EvidenceEvent[];
  source: Source;
}) {
  return (
    <div className="logical-phases">
      {events.map((event) => (
        <PhaseOriginal key={event.id} event={event} source={source} />
      ))}
    </div>
  );
}
export function TurnHeading({
  turn,
  source,
}: {
  turn: LogicalTurn;
  source: Source;
}) {
  return (
    <section className="logical-turn" data-turn-id={turn.turnId ?? undefined}>
      <h3>
        {turn.title} {turn.turnId && <small>{turn.turnId}</small>}
      </h3>
      {turn.isTurn && <LifeDetails life={turn} />}
      {!!turn.boundaries.length && (
        <details>
          <summary>轮次证据 · {turn.boundaries.length} 条原始记录</summary>
          <PhaseRecords events={turn.boundaries} source={source} />
        </details>
      )}
    </section>
  );
}

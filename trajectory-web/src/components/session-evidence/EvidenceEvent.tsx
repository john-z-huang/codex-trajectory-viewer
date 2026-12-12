import { useState } from "react";
import {
  EventContent,
  RawContent,
  contentSummary,
  PhaseTime,
} from "../timeline/index.ts";
import type {
  BodyCursor,
  TimelineDisplayFields,
} from "../../types/timeline.ts";
import type { EvidenceEvent as EvidenceEventModel } from "./types.ts";

interface EvidenceEventProps {
  folded?: boolean;
  event: EvidenceEventModel;
  scope: string;
  sessionId: string;
  revision?: string | number;
  active: boolean;
  tabId?: string;
}

function EventOriginal({
  entry,
  props,
}: {
  entry: TimelineDisplayFields;
  props: EvidenceEventProps;
}) {
  const [open, setOpen] = useState(false);
  const [offsets, setOffsets] = useState([0]);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>原始 JSON</summary>
      {open && (
        <RawContent
          entry={entry}
          sessionId={props.sessionId}
          tabId={props.tabId}
          dataSource={props.event.source === "sqlite" ? "history" : "jsonl"}
          active={props.active}
          offset={offsets.at(-1)!}
          offsetHistory={offsets.slice(0, -1)}
          onOffsetChange={(update) =>
            setOffsets((previous) =>
              update.mode === "back"
                ? previous.slice(0, -1)
                : [...previous, update.offset],
            )
          }
        />
      )}
    </details>
  );
}

function EventBody({
  entry,
  props,
}: {
  entry: TimelineDisplayFields;
  props: EvidenceEventProps;
}) {
  const [cursor, setCursor] = useState<BodyCursor>({
    pageIndex: 0,
    partIndex: 0,
    fragmentIndex: 0,
  });
  return (
    <div className="evidence-event-body">
      {entry.warning && <p className="warning">{entry.warning}</p>}
      {!!entry.fields?.length && (
        <dl className="sqlite-history-fields">
          {entry.fields.map((field, index) => (
            <div key={index}>
              <dt>{field.label}</dt>
              <dd>{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <EventContent
        entry={entry}
        entryId={props.event.id}
        summary={contentSummary(entry)}
        cursor={cursor}
        onBodyCursorChange={(_id, next) => setCursor(next)}
      />
      <EventOriginal entry={entry} props={props} />
    </div>
  );
}

function EventHeading({ event }: Pick<EvidenceEventProps, "event">) {
  return (
    <summary>
      <span className={`evidence-source ${event.source}`}>
        {event.source === "jsonl" ? "JSONL" : "SQLite"}
      </span>
      <strong>{String(event.entry.title)}</strong>
      {event.timestamp ? (
        <PhaseTime value={event.timestamp} />
      ) : (
        <time>时间未知</time>
      )}
      <span>
        {event.source === "jsonl"
          ? `第 ${event.entry.lineNumber} 行`
          : `${event.locator?.table ?? ""} 第 ${event.entry.lineNumber} 条`}
      </span>
    </summary>
  );
}

export function EvidenceEvent(props: EvidenceEventProps) {
  const { event, scope } = props;
  const [open, setOpen] = useState(!props.folded);
  const entry =
    event.source === "jsonl"
      ? {
          ...event.entry,
          raw: undefined,
          originalLocator: {
            revision: props.revision,
            lineNumber: event.entry.lineNumber,
          },
        }
      : event.entry;
  return (
    <article
      id={`${scope}-${event.id}`}
      className="evidence-event"
      data-source={event.source}
      tabIndex={-1}
    >
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <EventHeading event={event} />
        {open && <EventBody entry={entry} props={props} />}
      </details>
      {!!event.relations.length && (
        <nav aria-label="事件关联" className="evidence-relations">
          {event.relations.map((relation) => (
            <a
              className="evidence-relation"
              key={`${relation.targetId}-${relation.label}`}
              href={`#${scope}-${encodeURIComponent(relation.targetId)}`}
            >
              {relation.label}
            </a>
          ))}
        </nav>
      )}
    </article>
  );
}

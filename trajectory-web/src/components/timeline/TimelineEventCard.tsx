import { memo } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatDate } from "../../lib/formatters.ts";
import { ConversationControls } from "../conversation/index.ts";
import { EventContent } from "./EventContent.tsx";
import {
  TurnHeading,
  ActivityDetails,
  PhaseRecords,
} from "./LogicalDetails.tsx";
import { RawContent } from "./raw/RawContent.tsx";
import { useCardCopy } from "./useCardCopy.ts";
import { useCardControls } from "./useCardControls.ts";
import type { TimelineEventCardProps } from "./model.ts";

type CardState = {
  controls: ReturnType<typeof useCardControls>;
  copy: ReturnType<typeof useCardCopy>;
};
interface CardViewProps {
  props: TimelineEventCardProps;
  state: CardState;
}

function CardMetadata({ entry }: Pick<TimelineEventCardProps, "entry">) {
  return (
    <div className="event-meta">
      <span
        className="event-title"
        title={
          entry.titleTruncated
            ? "标题预览已省略；完整记录可在原始 JSON 中查看。"
            : undefined
        }
      >
        {entry.title as ReactNode}
      </span>
      <time>{formatDate(entry.timestamp) as ReactNode}</time>
      <span className="line-number">
        第 {entry.lineNumber} {entry.source === "sqlite" ? "条" : "行"}
      </span>
    </div>
  );
}

function CardFields({ entry }: Pick<TimelineEventCardProps, "entry">) {
  return (
    <>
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
      {entry.warning && (
        <p className="warning">{entry.warning}；原始数据仍可查看。</p>
      )}
    </>
  );
}

function CardActions({ props, state }: CardViewProps) {
  const unit = props.entry.source === "sqlite" ? "条" : "行";
  const source = props.entry.source === "sqlite" ? "SQLite" : "JSONL";
  return (
    <ConversationControls
      controlsVisible={props.controlsVisible}
      controlsLabel={`第 ${props.entry.lineNumber} ${unit} ${source} 对象操作`}
      collapsed={props.collapsed}
      collapsedActionLabel={`收起第 ${props.entry.lineNumber} ${unit} ${source} 对象`}
      expandedActionLabel={`展开第 ${props.entry.lineNumber} ${unit} ${source} 对象`}
      onCopy={state.copy.copyEntryContent}
      onCancelCopy={state.copy.cancelCopy}
      copyPending={state.copy.copyPending.current}
      copyStatus={state.copy.copyStatus}
      onToggleCollapse={state.controls.toggleCollapse}
      onNavigateFirst={(event) => props.onScrollToEntry(event, "first")}
      onNavigateLast={(event) => props.onScrollToEntry(event, "last")}
    />
  );
}

function RawDetails({ props, state }: CardViewProps) {
  const events = props.logical?.activity?.events;
  if (events && events.length > 1)
    return (
      <details open={props.rawExpanded} onToggle={state.controls.onRawToggle}>
        <summary>阶段与原始 JSON · {events.length} 条证据</summary>
        {props.rawExpanded && <PhaseRecords events={events} source={props} />}
      </details>
    );
  return (
    <details open={props.rawExpanded} onToggle={state.controls.onRawToggle}>
      <summary>原始 JSON</summary>
      {props.rawExpanded && (
        <RawContent
          entry={props.entry}
          sessionId={props.sessionId}
          tabId={props.tabId}
          dataSource={props.dataSource}
          operationId={state.controls.rawOperationIdRef.current}
          offset={props.rawOffset!}
          offsetHistory={props.rawOffsetHistory!}
          onOffsetChange={(update) => {
            state.controls.rawOperationIdRef.current = update.operationId;
            props.onRawOffsetChange(update.line, update.offset, update.mode);
          }}
          onRevisionStale={props.onRevisionStale}
          active={props.active}
        />
      )}
    </details>
  );
}

function CardContents({ props, state }: CardViewProps) {
  if (props.collapsed) return null;
  return (
    <>
      <EventContent
        entry={props.entry}
        entryId={props.entryId}
        summary={state.controls.summary}
        cursor={state.controls.safeCursor}
        onBodyCursorChange={state.controls.handleBodyCursorChange}
      />
      {props.entry.kind === "invalid" && (
        <p className="warning">该行不是有效 JSON，原文仍保留在下方。</p>
      )}
      <RawDetails props={props} state={state} />
    </>
  );
}

function CopySource({ props, state }: CardViewProps) {
  const { copySourceEntry, copySummary, copySourceRef } = state.copy;
  if (!copySourceEntry || !copySummary || !globalThis.document?.body)
    return null;
  return createPortal(
    <div className="event-copy-source" aria-hidden="true" ref={copySourceRef}>
      <EventContent
        entry={copySourceEntry}
        entryId={props.entryId}
        summary={copySummary}
        cursor={state.controls.safeCursor}
        full
      />
    </div>,
    globalThis.document.body,
    `${props.entryId}:copy-source`,
  );
}

function CardBody({ props, state }: CardViewProps) {
  return (
    <div
      ref={state.controls.bodyRef}
      className={`event-body ${props.collapsed ? "collapsed" : ""} ${state.controls.highlighted ? "collapse-highlight" : ""}`}
    >
      <CardMetadata entry={props.entry} />
      {props.logical?.activity && (
        <ActivityDetails activity={props.logical.activity} />
      )}
      <CardFields entry={props.entry} />
      <CardActions props={props} state={state} />
      <CardContents props={props} state={state} />
      <CopySource props={props} state={state} />
    </div>
  );
}

function CardFrame({ props, state }: CardViewProps) {
  return (
    <article
      ref={state.controls.virtualRef}
      className={`event-card ${props.entry.kind} ${props.isLast ? "is-last" : ""}`}
      role="listitem"
      aria-posinset={props.lineIndex + 1}
      aria-setsize={props.totalEntries}
      tabIndex={-1}
      data-event-key={props.entryId}
      data-virtual-key={props.entryId}
      data-virtual-index={props.entryIndex}
      data-entry-index={props.entryIndex}
      data-line-number={props.entry.lineNumber}
      data-logical-kind={props.logical?.activity?.kind}
    >
      <div className="event-rail">
        <span className="event-marker" />
      </div>
      {props.logical ? (
        <div className="logical-stack">
          {props.logical.turn && (
            <TurnHeading turn={props.logical.turn} source={props} />
          )}
          {props.logical.activity && <CardBody props={props} state={state} />}
        </div>
      ) : (
        <CardBody props={props} state={state} />
      )}
    </article>
  );
}

function defaultCardProps(
  props: TimelineEventCardProps,
): TimelineEventCardProps {
  const {
    dataSource = "jsonl",
    active = true,
    isLast = false,
    rawOffset = 0,
    rawOffsetHistory = [],
  } = props;
  return { ...props, dataSource, active, isLast, rawOffset, rawOffsetHistory };
}

export const TimelineEventCard = memo(function TimelineEventCard(
  input: TimelineEventCardProps,
) {
  const props = defaultCardProps(input);
  const controls = useCardControls(props);
  const copy = useCardCopy(props);
  return <CardFrame props={props} state={{ controls, copy }} />;
});

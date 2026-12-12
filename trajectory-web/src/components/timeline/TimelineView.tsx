import type { TimelineDisplayFields } from "../../types/timeline.ts";
import { TimelineEventCard } from "./TimelineEventCard.tsx";
import { TimelineToolbar } from "./TimelineToolbar.tsx";
import { TimelineMode } from "./TimelineMode.tsx";
import type { TimelineToolbarProps } from "./model.ts";
import type { TimelineController } from "./controller.ts";
import { EMPTY_RAW_OFFSET_HISTORY } from "./entries.ts";

function toolbarProps(context: TimelineController): TimelineToolbarProps {
  const { props, model, find, forms, navigation } = context;
  return {
    totalLines: model.totalLines,
    source: props.source,
    currentPage: model.currentPage,
    totalPages: model.totalPages,
    pageSize: model.pageSize,
    startLine: props.rollout?.startLine ?? 1,
    pageLoading: props.pageLoading!,
    searchLoading: props.searchLoading!,
    jumpValue: find.jumpValue,
    onJumpValueChange: find.setJumpValue,
    findQuery: find.findQuery,
    onFindQueryChange: forms.onFindQueryChange,
    findStatus: find.findStatus,
    onJumpSubmit: forms.jumpToOrdinal,
    onFindSubmit: forms.findNext,
    onNavigateLine: navigation.navigateLine,
    filterProps: {
      options: model.recordTypes,
      hiddenTypes: model.hiddenTypes,
      onChange: model.onFilterChange,
      visibleCount: model.visibleCount,
      totalCount: props.entries.length,
      note: `筛选应用于每页展示；${props.source === "sqlite" ? "序号" : "行号"}、分页和原文查找仍按全部记录。`,
    },
  };
}

function TimelineRow({
  entry,
  index,
  context,
}: {
  entry: TimelineDisplayFields;
  index: number;
  context: TimelineController;
}) {
  const { props, model, reading, viewport, navigation } = context;
  const eventId = model.entryKeys[index];
  const logical = model.rows.get(entry.lineNumber);
  const key = logical?.activity?.events[0].locator.position ?? entry.lineNumber;
  const state = reading.readState(key);
  return (
    <TimelineEventCard
      entry={entry}
      entryId={eventId}
      readingKey={key}
      logical={logical}
      entryIndex={index}
      lineIndex={entry.lineNumber - 1}
      totalEntries={model.totalLines}
      sessionId={props.sessionId}
      tabId={props.tabId}
      dataSource={props.source === "sqlite" ? "history" : "jsonl"}
      active={props.active}
      isLast={entry.lineNumber === model.totalLines}
      collapsed={state.collapsed}
      rawExpanded={state.rawExpanded}
      bodyCursor={state.bodyCursor}
      rawOffset={state.rawOffset}
      rawOffsetHistory={state.rawOffsetHistory ?? EMPTY_RAW_OFFSET_HISTORY}
      controlsVisible={Boolean(
        props.active &&
        (globalThis.IntersectionObserver
          ? viewport.visibleEntryIds.has(eventId)
          : true),
      )}
      registerItem={viewport.virtualWindow.registerItem}
      onToggleCollapse={reading.toggleCollapse}
      onRawExpandedChange={reading.setRawExpanded}
      onBodyCursorChange={reading.setBodyCursor}
      onRawOffsetChange={reading.setRawOffset}
      onScrollToEntry={navigation.scrollToEntry}
      onRevisionStale={props.onRevisionStale}
    />
  );
}

function TimelineList({ context }: { context: TimelineController }) {
  const { props, model, viewport, navigation } = context;
  const range = viewport.virtualWindow.range;
  const start = Math.min(range.start, model.entries.length);
  const end = Math.min(range.end, model.entries.length);
  return (
    <div
      className="timeline virtual-timeline"
      ref={viewport.setTimelineRef}
      role="list"
      aria-label={
        props.source === "sqlite" ? "SQLite 历史对话时间线" : "运行记录时间线"
      }
      aria-setsize={model.totalLines}
      tabIndex={-1}
      onKeyDown={navigation.onTimelineKeyDown}
      onFocusCapture={navigation.onTimelineFocus}
    >
      <div
        className="timeline-virtual-spacer"
        role="presentation"
        aria-hidden="true"
        style={{ height: range.offsetTop }}
      />
      {model.entries.slice(start, end).map((entry, offset) => (
        <TimelineRow
          key={model.entryKeys[start + offset]}
          entry={entry}
          index={start + offset}
          context={context}
        />
      ))}
      <div
        className="timeline-virtual-spacer"
        role="presentation"
        aria-hidden="true"
        style={{ height: range.offsetBottom }}
      />
    </div>
  );
}

export function TimelineView({ context }: { context: TimelineController }) {
  const { props, model } = context;
  const toolbar = toolbarProps(context);
  return (
    <>
      <TimelineToolbar {...toolbar} />
      <TimelineMode context={context} />
      {props.pageLoading && (
        <p className="timeline-load-status" role="status">
          正在读取第 {props.currentLine || 1} {model.unit}所在页…
        </p>
      )}
      {!props.pageLoading &&
        props.entries.length > 0 &&
        !model.entries.length && (
          <p className="source-note" role="status">
            当前页的记录已全部隐藏，请调整显示类型或继续翻页。
          </p>
        )}
      <TimelineList context={context} />
      <TimelineToolbar {...toolbar} />
    </>
  );
}

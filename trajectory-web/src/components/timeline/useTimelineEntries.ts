import { useMemo, useState } from "react";
import { browserLogger, createLogId } from "../../lib/logger.ts";
import {
  JSONL_RECORD_TYPES,
  recordFilterType,
} from "../../lib/conversation-types.ts";
import type { ConversationTypeOption } from "../../types/session.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
import type { TimelineProps } from "./model.ts";
import { entryKey } from "./entries.ts";
import { logicalRows, type LogicalRow } from "./logical-rows.ts";

function filterEntries(
  entries: readonly TimelineDisplayFields[],
  hidden: Set<string>,
  options: readonly ConversationTypeOption[],
) {
  return entries.filter(
    (entry) =>
      !hidden.has(recordFilterType(entry.filterType ?? entry.kind, options)),
  );
}

function pageMetadata(props: TimelineProps) {
  const { rollout, entries } = props;
  const totalLines = safeLineCount(rollout?.totalLines, entries.length);
  const pageSize = safePageSize(rollout?.pageSize);
  const currentPage =
    totalLines > 0
      ? Math.floor(
          ((rollout?.startLine || entries[0]?.lineNumber || 1) - 1) / pageSize,
        ) + 1
      : 0;
  return {
    totalLines,
    pageSize,
    currentPage,
    totalPages: totalLines > 0 ? Math.ceil(totalLines / pageSize) : 0,
  };
}

function safeLineCount(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : fallback;
}

function safePageSize(value: number | undefined): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? value
    : 32;
}

function indexPositions(
  entries: TimelineDisplayFields[],
  rows: Map<number, LogicalRow>,
  visible: TimelineDisplayFields[],
) {
  const lines = new Set(visible.map((entry) => entry.lineNumber));
  const positions = new Map<number, number>();
  entries.forEach((entry, index) => {
    positions.set(entry.lineNumber, index);
    const row = rows.get(entry.lineNumber);
    if (!row) return;
    const records = [
      ...(row.activity?.events ?? []),
      ...(row.turn?.boundaries ?? []),
    ];
    for (const event of records) {
      if (
        event.locator.table !== "thread_turns" &&
        lines.has(event.locator.position)
      )
        positions.set(event.locator.position, index);
    }
  });
  return positions;
}
function useRows(
  props: TimelineProps,
  visible: TimelineDisplayFields[],
  raw: boolean,
) {
  const { entries, rows } = useMemo(
    () =>
      props.trajectory && !raw
        ? logicalRows(props.trajectory, visible)
        : { entries: visible, rows: new Map<number, LogicalRow>() },
    [visible, props.trajectory, raw],
  );
  const entryKeys = useMemo(
    () =>
      entries.map((entry) => {
        const row = rows.get(entry.lineNumber);
        return row
          ? JSON.stringify([
              props.rollout?.revision,
              row.activity?.id ?? row.turn?.id,
            ])
          : entryKey(entry);
      }),
    [entries, rows, props.rollout?.revision],
  );
  const positions = useMemo(
    () => indexPositions(entries, rows, visible),
    [entries, rows, visible],
  );
  return { entries, rows, entryKeys, positions };
}
export function useTimelineEntries(props: TimelineProps) {
  const [raw, setRaw] = useState(false);
  const [hiddenTypes, setHiddenTypes] = useState(() => new Set<string>());
  const recordTypes = props.recordTypes ?? JSONL_RECORD_TYPES;
  const visible = useMemo(
    () => filterEntries(props.entries, hiddenTypes, recordTypes),
    [props.entries, hiddenTypes, recordTypes],
  );
  const { entries, rows, entryKeys, positions } = useRows(props, visible, raw);
  const revision =
    props.rollout?.revision ??
    props.entries[0]?.originalLocator?.revision ??
    "";
  const unit = props.source === "sqlite" ? "条" : "行";
  const onFilterChange = (next: Set<string>) => {
    setHiddenTypes(next);
    const visibleCount = filterEntries(props.entries, next, recordTypes).length;
    const operationId = createLogId();
    browserLogger.log(
      "browser_filter",
      {
        data_source: props.source === "sqlite" ? "history" : "jsonl",
        result_count: visibleCount,
        hidden_count: props.entries.length - visibleCount,
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: props.tabId },
    );
  };
  return {
    ...pageMetadata(props),
    rows,
    raw,
    setRaw,
    visibleCount: visible.length,
    positions,
    entries,
    entryKeys,
    revision,
    unit,
    hiddenTypes,
    recordTypes,
    onFilterChange,
  };
}
export type TimelineEntries = ReturnType<typeof useTimelineEntries>;

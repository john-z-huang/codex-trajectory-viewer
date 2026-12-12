import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { browserLogger, createLogId } from "../../../lib/logger.ts";
import { hasEntryText } from "../entries.ts";
import type { TimelineProps } from "../model.ts";
import type { TimelineEntries } from "../useTimelineEntries.ts";
import type { TimelineNavigation } from "./useTimelineNavigation.ts";

export function useFindState(model: TimelineEntries) {
  const [findQuery, setFindQuery] = useState("");
  const [findStatus, setFindStatus] = useState("");
  const [jumpValue, setJumpValue] = useState("");
  const cursor = useRef(-1);
  const lastQuery = useRef("");
  const request = useRef(0);
  const scope = useRef(model.revision);
  useEffect(() => {
    if (scope.current === model.revision) return;
    scope.current = model.revision;
    request.current += 1;
    cursor.current = -1;
    setFindStatus("");
  }, [model.entryKeys, model.revision]);
  useEffect(
    () => () => {
      request.current += 1;
    },
    [],
  );
  return {
    findQuery,
    setFindQuery,
    findStatus,
    setFindStatus,
    jumpValue,
    setJumpValue,
    cursor,
    lastQuery,
    request,
  };
}
type FindState = ReturnType<typeof useFindState>;
interface SearchContext {
  props: TimelineProps;
  model: TimelineEntries;
  find: FindState;
  navigation: TimelineNavigation;
}

function searchAfterLine(context: SearchContext): number {
  if (context.find.cursor.current >= 0) return context.find.cursor.current;
  const current = context.props.currentLine ?? 1;
  return current > 0 ? current : 0;
}

function logSearch(
  context: SearchContext,
  query: string,
  result: { line: number | null | undefined; operationId: string },
): void {
  const line = result.line;
  browserLogger.log(
    "browser_navigation",
    {
      action: "search",
      data_source: context.props.source === "sqlite" ? "history" : "jsonl",
      query_length: query.length,
      result_count: line == null ? 0 : 1,
      line: Number.isSafeInteger(line) ? line : undefined,
      page: Number.isSafeInteger(line)
        ? Math.floor((line! - 1) / context.model.pageSize) + 1
        : undefined,
      count: context.model.totalLines,
      outcome: line === undefined ? "cancelled" : "success",
      operation_id: result.operationId,
    },
    { operation_id: result.operationId, tab_id: context.props.tabId },
  );
}

function submittedQuery(
  context: SearchContext,
  event?: FormEvent<HTMLFormElement>,
): string | null {
  event?.preventDefault();
  const query =
    event?.currentTarget?.querySelector("input")?.value ??
    context.find.findQuery;
  context.find.setFindQuery(query);
  if (context.find.lastQuery.current !== query) {
    context.find.lastQuery.current = query;
    context.find.cursor.current = -1;
  }
  if (!query) {
    context.find.setFindStatus("请输入要查找的文本");
    return null;
  }
  if (query.length > 256) {
    context.find.setFindStatus("查找文本最多 256 个 UTF-16 代码单元");
    return null;
  }
  return query;
}

async function findNext(
  context: SearchContext,
  event?: FormEvent<HTMLFormElement>,
): Promise<void> {
  const query = submittedQuery(context, event);
  if (query === null) return;
  const request = ++context.find.request.current;
  const afterLine = searchAfterLine(context);
  const operationId = createLogId();
  const line = context.props.onSearch
    ? await context.props.onSearch(query, afterLine, { operationId })
    : (context.props.entries.find((entry) => hasEntryText(entry, query))
        ?.lineNumber ?? null);
  logSearch(context, query, { line, operationId });
  if (request !== context.find.request.current || line === undefined) return;
  if (line == null) context.find.setFindStatus("未找到匹配记录（区分大小写）");
  else {
    context.find.cursor.current = line;
    context.find.setFindStatus(
      `第 ${line} / ${context.model.totalLines} ${context.model.unit}（区分大小写）`,
    );
    context.navigation.locateOriginal(line, { align: "center", operationId });
  }
}

function jumpToOrdinal(
  context: SearchContext,
  event?: FormEvent<HTMLFormElement>,
): void {
  event?.preventDefault();
  const value =
    event?.currentTarget?.querySelector("input")?.value ??
    context.find.jumpValue;
  context.find.setJumpValue(value);
  const line = Number(value);
  if (!Number.isInteger(line) || line < 1 || line > context.model.totalLines) {
    rejectOrdinal(context);
    return;
  }
  context.find.setFindStatus(
    `第 ${line} / ${context.model.totalLines} ${context.model.unit}`,
  );
  context.navigation.locateOriginal(line, { action: "jump" });
}

function rejectOrdinal(context: SearchContext): void {
  const operationId = createLogId();
  browserLogger.log(
    "browser_navigation",
    {
      action: "jump",
      data_source: context.props.source === "sqlite" ? "history" : "jsonl",
      count: context.model.totalLines,
      outcome: "failure",
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: context.props.tabId },
  );
  context.find.setFindStatus(
    `请输入 1 到 ${context.model.totalLines} 之间的${context.props.source === "sqlite" ? "记录序号" : "原始行号"}`,
  );
}

export function searchActions(context: SearchContext) {
  return {
    findNext: (event?: FormEvent<HTMLFormElement>) => findNext(context, event),
    jumpToOrdinal: (event?: FormEvent<HTMLFormElement>) =>
      jumpToOrdinal(context, event),
    onFindQueryChange: (event: ChangeEvent<HTMLInputElement>) => {
      context.find.setFindQuery(event.target.value);
      context.find.setFindStatus("");
      context.find.cursor.current = -1;
      context.find.request.current += 1;
    },
  };
}

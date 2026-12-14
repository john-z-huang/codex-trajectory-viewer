import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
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
  const line = context.props.onSearch
    ? await context.props.onSearch(query, afterLine)
    : (context.props.entries.find((entry) => hasEntryText(entry, query))
        ?.lineNumber ?? null);
  if (request !== context.find.request.current || line === undefined) return;
  if (line == null) context.find.setFindStatus("未找到匹配记录（区分大小写）");
  else {
    context.find.cursor.current = line;
    context.find.setFindStatus(
      `第 ${line} / ${context.model.totalLines} ${context.model.unit}（区分大小写）`,
    );
    context.navigation.locateOriginal(line, { align: "center" });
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
  context.navigation.locateOriginal(line, {});
}

function rejectOrdinal(context: SearchContext): void {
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

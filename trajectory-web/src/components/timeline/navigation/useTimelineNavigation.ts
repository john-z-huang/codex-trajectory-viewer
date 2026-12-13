import { useEffect, useCallback, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent, MouseEvent } from "react";
import { recordFilterType } from "../../../lib/conversation-types.ts";
import { browserLogger, createLogId } from "../../../lib/logger.ts";
import type {
  NavigateLine,
  PendingNavigation,
  NavigationTargetOptions,
} from "../model.ts";
import type { TimelineViewport } from "../useTimelineViewport.ts";
import type {
  NavigationContext,
  NavigationInput,
  NavigationState,
} from "./model.ts";
import { useNavigationEffects } from "./useNavigationEffects.ts";

function useNavigationState(input: NavigationInput): NavigationState {
  const activeRef = useRef(input.props.active !== false);
  const scopeRef = useRef(input.model.revision);
  const focusedEntryRef = useRef<{ lineNumber: number; index: number } | null>(
    null,
  );
  const pendingFocusRef: NavigationState["pendingFocusRef"] = useRef(null);
  const pendingNavigationRef = useRef<PendingNavigation | null>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  activeRef.current = input.props.active !== false;
  return {
    activeRef,
    scopeRef,
    focusedEntryRef,
    pendingFocusRef,
    pendingNavigationRef,
    focusRequest,
    setFocusRequest,
  };
}

function logNavigation(
  context: NavigationContext,
  request: PendingNavigation & { action?: string },
  outcome: string,
): void {
  if (!request.action) return;
  browserLogger.log(
    "browser_navigation",
    {
      action: request.action,
      data_source: context.props.source === "sqlite" ? "history" : "jsonl",
      line: request.lineNumber,
      page: Math.floor((request.lineNumber - 1) / context.model.pageSize) + 1,
      count: context.model.totalLines,
      outcome,
      operation_id: request.operationId,
    },
    { operation_id: request.operationId, tab_id: context.props.tabId },
  );
}

function dispatchNavigation(
  context: NavigationContext,
  request: PendingNavigation,
  index: number,
): void {
  const { state, viewport, props } = context;
  if (!state.activeRef.current) {
    state.pendingNavigationRef.current = request;
    if (request.moveFocus) state.pendingFocusRef.current = request;
    return;
  }
  if (index >= 0) {
    if (request.moveFocus) {
      state.pendingFocusRef.current = request;
      state.setFocusRequest((current) => current + 1);
    }
    viewport.virtualWindow.scrollToIndex(index, request.align);
    return;
  }
  state.pendingNavigationRef.current = { ...request, pageRequested: true };
  if (props.onNavigateLine)
    void props.onNavigateLine(request.lineNumber, {
      operationId: request.operationId,
    });
}

function navigate(
  context: NavigationContext,
  line: number,
  options: NavigationTargetOptions = {},
): void {
  const { model, props, state } = context;
  if (!Number.isSafeInteger(line) || line < 1 || line > model.totalLines)
    return;
  const request = navigationRequest(line, options);
  const index = model.positions.get(line) ?? -1;
  if (index < 0 && props.entries.some((entry) => entry.lineNumber === line)) {
    logNavigation(context, request, "failure");
    state.pendingNavigationRef.current = null;
    state.pendingFocusRef.current = null;
    context.setFindStatus(
      `第 ${line} ${model.unit}已被类型筛选隐藏，请调整显示类型。`,
    );
    return;
  }
  logNavigation(context, request, index < 0 ? "dispatched" : "success");
  dispatchNavigation(
    context,
    index < 0
      ? request
      : { ...request, lineNumber: model.entries[index].lineNumber },
    index,
  );
}

function navigationRequest(line: number, options: NavigationTargetOptions) {
  const operationId =
    options.operationId ?? (options.action ? createLogId() : undefined);
  return {
    lineNumber: line,
    reveal: options.reveal,
    align: options.align ?? "start",
    moveFocus: options.moveFocus ?? false,
    action: options.action,
    operationId,
    pageRequested: false,
  };
}

function keyboardNavigate(
  context: NavigationContext,
  event: KeyboardEvent<HTMLDivElement>,
): void {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, select, a, [contenteditable='true']"))
    return;
  const card = target.closest<HTMLElement>(".event-card");
  if (!card) return;
  event.preventDefault();
  const line = Number(card.dataset.lineNumber);
  const direction = event.key === "ArrowDown" ? 1 : -1;
  const nextLine = keyboardTarget(context, card, direction);
  if (nextLine !== line)
    navigate(context, nextLine, {
      align: "center",
      moveFocus: true,
      action: "jump",
    });
}

function keyboardTarget(
  context: NavigationContext,
  card: HTMLElement,
  direction: number,
): number {
  const line = Number(card.dataset.lineNumber);
  const index = context.model.entries.findIndex(
    (entry) => entry.lineNumber === line,
  );
  const next = context.model.entries[index + direction];
  const boundary =
    direction > 0
      ? context.props.entries.at(-1)?.lineNumber
      : context.props.entries[0]?.lineNumber;
  const nextLine =
    next?.lineNumber ??
    Math.max(
      1,
      Math.min(context.model.totalLines, (boundary ?? line) + direction),
    );
  return nextLine;
}

function rememberFocus(
  context: NavigationContext,
  event: FocusEvent<HTMLDivElement>,
): void {
  const card = (event.target as HTMLElement).closest<HTMLElement>(
    ".event-card",
  );
  if (card)
    context.state.focusedEntryRef.current = {
      lineNumber: Number(card.dataset.lineNumber),
      index: Number(card.dataset.entryIndex),
    };
}

function useOriginalDestination(context: NavigationContext) {
  const { props, model } = context;
  const applied = useRef<TimelineDestination>(undefined);
  useEffect(() => {
    const target = props.destination;
    if (
      !props.active ||
      !target ||
      target === applied.current ||
      target.source !== props.source
    )
      return;
    if (target.source === "sqlite" && target.table !== "thread_items") return;
    if (target.revision !== model.revision) {
      applied.current = target;
      context.setFindStatus("证据版本与当前会话不一致，请刷新后重新定位。");
      return;
    }
    if (!model.raw) return model.setRaw(true);
    const type = recordFilterType(target.filterType, model.recordTypes);
    if (model.hiddenTypes.has(type)) {
      const next = new Set(model.hiddenTypes);
      next.delete(type);
      return model.onFilterChange(next);
    }
    applied.current = target;
    navigate(context, target.position, {
      moveFocus: true,
      align: "center",
      reveal: true,
    });
  }, [props.active, props.destination, model.raw, model.hiddenTypes]);
}
type TimelineDestination = NavigationContext["props"]["destination"];

export function useTimelineNavigation(
  input: NavigationInput,
  viewport: TimelineViewport,
) {
  const state = useNavigationState(input);
  const context = { ...input, state, viewport };
  useNavigationEffects(context);
  useOriginalDestination(context);
  const navigateLine = useCallback<NavigateLine>(
    (line, options) => navigate(context, line, options),
    [
      input.props.active,
      input.model.entries,
      input.model.positions,
      input.props.entries,
      input.props.onNavigateLine,
      input.model.pageSize,
      input.props.source,
      input.props.tabId,
      input.model.totalLines,
      viewport.virtualWindow.scrollToIndex,
      input.model.unit,
    ],
  );
  const scrollToEntry = useCallback(
    (_event: MouseEvent<HTMLButtonElement>, edge: "first" | "last") =>
      navigateLine(edge === "first" ? 1 : input.model.totalLines, {
        align: edge === "first" ? "start" : "end",
        moveFocus: true,
        action: "jump",
      }),
    [navigateLine, input.model.totalLines],
  );
  return {
    navigateLine,
    locateOriginal: (line: number, options: NavigationTargetOptions) => {
      if (!input.props.trajectory || input.model.raw)
        return navigateLine(line, options);
      state.pendingNavigationRef.current = navigationRequest(line, options);
      input.model.setRaw(true);
    },
    scrollToEntry,
    onTimelineKeyDown: (event: KeyboardEvent<HTMLDivElement>) =>
      keyboardNavigate(context, event),
    onTimelineFocus: (event: FocusEvent<HTMLDivElement>) =>
      rememberFocus(context, event),
  };
}
export type TimelineNavigation = ReturnType<typeof useTimelineNavigation>;

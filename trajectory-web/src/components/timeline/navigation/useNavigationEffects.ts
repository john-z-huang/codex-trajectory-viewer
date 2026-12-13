import { useEffect, useLayoutEffect } from "react";
import type { NavigationContext } from "./model.ts";
import type { PendingNavigation } from "../model.ts";

function cards(context: NavigationContext): HTMLElement[] {
  return [
    ...(context.viewport.timelineRef.current?.querySelectorAll<HTMLElement>(
      ".event-card",
    ) ?? []),
  ];
}

function centerCollapsedCard(context: NavigationContext): void {
  const entryId = context.reading.pendingCenterEntryId.current;
  if (!entryId) return;
  context.reading.pendingCenterEntryId.current = null;
  const card = cards(context).find((card) => card.dataset.eventKey === entryId);
  const panel = card?.closest<HTMLElement>(".session-tab-panel");
  if (!card || !panel) return;
  const panelRect = panel.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  const height = panel.clientHeight || panelRect.height;
  const top =
    panel.scrollTop +
    cardRect.top -
    panelRect.top -
    (height - cardRect.height) / 2;
  panel.scrollTo({
    top: Math.max(0, Math.min(top, Math.max(0, panel.scrollHeight - height))),
    behavior: "smooth",
  });
}

function applyPendingTarget(
  context: NavigationContext,
  pending: PendingNavigation,
): void {
  const { model, props, state, viewport } = context;
  const index = model.positions.get(pending.lineNumber) ?? -1;
  if (index >= 0) {
    state.pendingNavigationRef.current = null;
    viewport.virtualWindow.scrollToIndex(index, pending.align);
    if (pending.moveFocus) {
      state.pendingFocusRef.current = {
        lineNumber: model.entries[index].lineNumber,
        reveal: pending.reveal,
      };
      state.setFocusRequest((current) => current + 1);
    }
  } else if (
    props.entries.some((entry) => entry.lineNumber === pending.lineNumber)
  ) {
    state.pendingNavigationRef.current = null;
    state.pendingFocusRef.current = null;
    context.setFindStatus(
      `第 ${pending.lineNumber} ${model.unit}已被类型筛选隐藏，请调整显示类型。`,
    );
  } else if (!pending.pageRequested && props.onNavigateLine) {
    state.pendingNavigationRef.current = { ...pending, pageRequested: true };
    void props.onNavigateLine(pending.lineNumber, {
      operationId: pending.operationId,
    });
  }
}

function applyNavigation(context: NavigationContext): void {
  if (context.props.active === false) return;
  const pending = context.state.pendingNavigationRef.current;
  if (pending) applyPendingTarget(context, pending);
  centerCollapsedCard(context);
}

function restoreFocus(context: NavigationContext): void {
  if (context.props.active === false) return;
  const { state } = context;
  const pending = state.pendingFocusRef.current;
  if (pending) {
    const card = cards(context).find(
      (card) => Number(card.dataset.lineNumber) === pending.lineNumber,
    );
    if (!card) return;
    state.pendingFocusRef.current = null;
    card.focus({ preventScroll: true });
    if (pending.reveal) card.scrollIntoView({ block: "center" });
    return;
  }
  restoreDetachedFocus(context);
}

function restoreDetachedFocus(context: NavigationContext): void {
  const { state, model, viewport } = context;
  if (globalThis.document?.activeElement !== globalThis.document?.body) return;
  const focused = state.focusedEntryRef.current;
  if (!focused) return;
  const focusedIndex = model.entries.findIndex(
    (entry) => entry.lineNumber === focused.lineNumber,
  );
  const { start, end } = viewport.virtualWindow.range;
  if (focusedIndex >= start && focusedIndex < end) return;
  const index = Math.max(start, Math.min(end - 1, focused.index));
  const card = cards(context).find(
    (card) => Number(card.dataset.entryIndex) === index,
  );
  // 恢复键盘焦点不能把用户的滚动位置拉回 overscan 卡片。
  card?.focus({ preventScroll: true });
  if (card)
    state.focusedEntryRef.current = {
      lineNumber: Number(card.dataset.lineNumber),
      index,
    };
}

export function useNavigationEffects(context: NavigationContext): void {
  const { props, model, reading, state, viewport } = context;
  useEffect(() => {
    if (state.scopeRef.current === model.revision) return;
    state.scopeRef.current = model.revision;
    state.pendingNavigationRef.current = null;
  }, [model.entryKeys, model.revision]);
  useLayoutEffect(
    () => applyNavigation(context),
    [
      props.active,
      model.entries,
      props.entries,
      props.onNavigateLine,
      reading.readingRevision,
      viewport.virtualWindow.scrollToIndex,
      model.unit,
    ],
  );
  useLayoutEffect(
    () => restoreFocus(context),
    [
      props.active,
      state.focusRequest,
      model.entries,
      viewport.virtualWindow.range.start,
      viewport.virtualWindow.range.end,
    ],
  );
}

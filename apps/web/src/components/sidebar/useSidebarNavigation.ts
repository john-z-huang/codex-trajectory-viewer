import { useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent, RefObject } from "react";
import type { VirtualWindowResult } from "../../hooks/useVirtualWindow.ts";
import type { SidebarRow } from "../../lib/session-groups.ts";

const BUTTON_SELECTOR = ".session-item, .session-toggle:not(:disabled)";
interface SidebarFocus {
  key: string | undefined;
  index: number;
}
interface NavigationOptions {
  rows: readonly SidebarRow[];
  activeSessionId?: string;
  listRef: RefObject<HTMLDivElement | null>;
  virtualWindow: VirtualWindowResult;
}
export interface SidebarNavigation {
  focusRow(key: string): void;
  onKeyDown(event: KeyboardEvent<HTMLDivElement>): void;
  onFocusCapture(event: FocusEvent<HTMLDivElement>): void;
}

function eventButton(target: EventTarget | null): HTMLButtonElement | null {
  if (!(target instanceof HTMLElement)) return null;
  return target.closest<HTMLButtonElement>(BUTTON_SELECTOR);
}

function focusRecord(button: HTMLButtonElement): SidebarFocus {
  return {
    key: button.dataset.sidebarKey,
    index: Number(button.dataset.sidebarIndex),
  };
}

function nextNavigableRow(
  rows: readonly SidebarRow[],
  start: number,
  direction: number,
) {
  for (
    let index = start;
    index >= 0 && index < rows.length;
    index += direction
  ) {
    if (rows[index].kind !== "project") return index;
  }
  return -1;
}

function keyDirection(key: string) {
  if (key === "ArrowDown") return 1;
  if (key === "ArrowUp") return -1;
  return 0;
}

function navigationTarget(
  rows: readonly SidebarRow[],
  options: {
    key: string;
    button: HTMLButtonElement | null;
    activeSessionId?: string;
  },
): number {
  if (options.key === "Home") return nextNavigableRow(rows, 0, 1);
  if (options.key === "End") return nextNavigableRow(rows, rows.length - 1, -1);
  const direction = keyDirection(options.key);
  if (!direction) return -1;
  if (options.button)
    return nextNavigableRow(
      rows,
      Number(options.button.dataset.sidebarIndex) + direction,
      direction,
    );
  if (options.activeSessionId) {
    const selected = rows.findIndex(
      (row) => row.session?.id === options.activeSessionId,
    );
    return nextNavigableRow(rows, selected + direction, direction);
  }
  return nextNavigableRow(rows, direction > 0 ? 0 : rows.length - 1, direction);
}

function restoreVisibleFocus(
  list: HTMLDivElement,
  lastFocused: RefObject<SidebarFocus | null>,
  view: NavigationOptions,
) {
  if (globalThis.document?.activeElement !== globalThis.document?.body) return;
  const last = lastFocused.current;
  if (!last) return;
  const { start, end } = view.virtualWindow.range;
  const stillVisible =
    view.rows[last.index]?.key === last.key &&
    last.index >= start &&
    last.index < end;
  if (stillVisible) return;
  const button = list.querySelector<HTMLButtonElement>(BUTTON_SELECTOR);
  if (!button) {
    list.focus();
    return;
  }
  button.focus({ preventScroll: true });
  lastFocused.current = focusRecord(button);
}

function navigationHandlers(
  options: NavigationOptions,
  context: {
    focusRow(key: string): void;
    lastFocused: RefObject<SidebarFocus | null>;
  },
) {
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = navigationTarget(options.rows, {
      key: event.key,
      button: eventButton(event.target),
      activeSessionId: options.activeSessionId,
    });
    if (target < 0) return;
    event.preventDefault();
    context.focusRow(options.rows[target].key);
    options.virtualWindow.scrollToIndex(target, "center");
  }
  function onFocusCapture(event: FocusEvent<HTMLDivElement>) {
    const button = eventButton(event.target);
    if (button) context.lastFocused.current = focusRecord(button);
  }
  return { onKeyDown, onFocusCapture };
}

export function useSidebarNavigation(
  options: NavigationOptions,
): SidebarNavigation {
  const pendingKey = useRef<string | null>(null);
  const lastFocused = useRef<SidebarFocus | null>(null);
  const [focusVersion, setFocusVersion] = useState(0);
  function focusRow(key: string) {
    pendingKey.current = key;
    setFocusVersion((current) => current + 1);
  }
  useLayoutEffect(() => {
    const list = options.listRef.current;
    if (!list) return;
    if (pendingKey.current) {
      const button = [
        ...list.querySelectorAll<HTMLButtonElement>(BUTTON_SELECTOR),
      ].find(
        (candidate) => candidate.dataset.sidebarKey === pendingKey.current,
      );
      pendingKey.current = null;
      button?.focus({ preventScroll: true });
      return;
    }
    restoreVisibleFocus(list, lastFocused, options);
  }, [
    focusVersion,
    options.rows,
    options.virtualWindow.range.start,
    options.virtualWindow.range.end,
  ]);
  return {
    focusRow,
    ...navigationHandlers(options, { focusRow, lastFocused }),
  };
}

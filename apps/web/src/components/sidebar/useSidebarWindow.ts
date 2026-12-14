import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import { useVirtualWindow } from "../../hooks/useVirtualWindow.ts";
import type { VirtualWindowResult } from "../../hooks/useVirtualWindow.ts";
import type { SidebarRow } from "../../lib/session-groups.ts";

export interface SidebarWindow {
  listRef: RefObject<HTMLDivElement | null>;
  virtualWindow: VirtualWindowResult;
  setListRef(node: HTMLDivElement | null): void;
  getRowRef(key: string): (node: HTMLDivElement | null) => void;
}

function scrollMetrics(_list: HTMLElement, scrollElement: HTMLElement) {
  return {
    scrollTop: scrollElement.scrollTop,
    viewportHeight: scrollElement.clientHeight,
  };
}

function useMeasuredRows(registerItem: VirtualWindowResult["registerItem"]) {
  const callbacks = useRef(
    new Map<string, (node: HTMLDivElement | null) => void>(),
  );
  return useCallback(
    (key: string) => {
      const existing = callbacks.current.get(key);
      if (existing) return existing;
      const callback = (node: HTMLDivElement | null) => {
        registerItem(key, node);
        if (!node) callbacks.current.delete(key);
      };
      callbacks.current.set(key, callback);
      return callback;
    },
    [registerItem],
  );
}

export function useSidebarWindow(
  rows: readonly SidebarRow[],
  search: string,
): SidebarWindow {
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemKeys = useMemo(() => rows.map((row) => row.key), [rows]);
  const getScrollElement = useCallback(() => listRef.current, []);
  const virtualWindow = useVirtualWindow({
    itemKeys,
    getScrollElement,
    getMetrics: scrollMetrics,
    estimatedHeight: 82,
    overscanPx: 420,
    maxItems: 100,
  });
  const getRowRef = useMeasuredRows(virtualWindow.registerItem);
  const setListRef = useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      virtualWindow.listRef.current = node;
    },
    [virtualWindow.listRef],
  );
  useLayoutEffect(() => virtualWindow.scrollToTop(), [search]);
  return { listRef, virtualWindow, setListRef, getRowRef };
}

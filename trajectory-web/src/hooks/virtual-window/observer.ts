import type { VirtualState } from "./state.ts";
import { measureViewport, type WindowActions } from "./measurement.ts";
interface ObservedElements {
  list: HTMLElement;
  scrollElement: HTMLElement;
}
function requestFrame(callback: () => void): number {
  if (typeof globalThis.requestAnimationFrame === "function")
    return globalThis.requestAnimationFrame(callback);
  return globalThis.setTimeout(callback, 16);
}
function cancelFrame(frame: number): void {
  if (typeof globalThis.cancelAnimationFrame === "function")
    globalThis.cancelAnimationFrame(frame);
  else globalThis.clearTimeout(frame);
}
function sizeObserver(
  state: VirtualState,
  measure: (items?: readonly ResizeObserverEntry[]) => void,
  elements: ObservedElements,
) {
  const Observer = globalThis.ResizeObserver;
  const observer = Observer ? new Observer((items) => measure(items)) : null;
  state.observerRef.current = observer;
  if (!observer) return null;
  observer.observe(elements.list);
  observer.observe(elements.scrollElement);
  for (const node of state.nodesRef.current.values()) observer.observe(node);
  measure();
  return observer;
}
export function watchViewport(
  state: VirtualState,
  actions: WindowActions,
  elements: ObservedElements,
) {
  let frame = 0;
  let disposed = false;
  const measure = (observations: readonly ResizeObserverEntry[] = []) => {
    if (!disposed) measureViewport(state, actions, observations);
  };
  const observer = sizeObserver(state, measure, elements);
  function scheduleRefresh() {
    if (frame) return;
    frame = requestFrame(() => {
      frame = 0;
      if (observer) actions.refreshWindow();
      else measure();
    });
  }
  elements.scrollElement.addEventListener("scroll", scheduleRefresh, {
    passive: true,
  });
  globalThis.addEventListener?.("resize", scheduleRefresh, { passive: true });
  scheduleRefresh();
  return () => {
    disposed = true;
    if (frame) cancelFrame(frame);
    elements.scrollElement.removeEventListener("scroll", scheduleRefresh);
    globalThis.removeEventListener?.("resize", scheduleRefresh);
    observer?.disconnect();
    if (state.observerRef.current === observer)
      state.observerRef.current = null;
  };
}

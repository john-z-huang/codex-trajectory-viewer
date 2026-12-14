import type { VirtualState } from "./state.ts";
import type { VirtualAnchor } from "../../lib/virtual-window.ts";
import type { VirtualMetrics } from "./model.ts";
export interface WindowActions {
  readMetrics(): VirtualMetrics;
  refreshWindow(top?: number, height?: number): void;
  preserveAnchorAfterMeasurements(anchor: VirtualAnchor<string> | null): void;
}

function measureObserved(
  state: VirtualState,
  observations: readonly ResizeObserverEntry[],
): boolean {
  let changed = false;
  for (const observation of observations) {
    const node = observation.target;
    const key = node.getAttribute("data-virtual-key");
    const index = Number(node.getAttribute("data-virtual-index") ?? undefined);
    const height = observedHeight(observation);
    if (key !== null)
      changed = state.currentLayout.measure(key, height, index) || changed;
  }
  return changed;
}

function observedHeight(observation: ResizeObserverEntry): number {
  return (
    observation.borderBoxSize?.[0]?.blockSize ??
    observation.contentRect?.height ??
    observation.target.getBoundingClientRect().height
  );
}
function measureRegistered(state: VirtualState): boolean {
  let changed = false;
  for (const [key, node] of state.nodesRef.current) {
    changed =
      state.currentLayout.measure(
        key,
        node.getBoundingClientRect?.().height,
        Number(node.dataset.virtualIndex),
      ) || changed;
  }
  return changed;
}
function measuredTarget(
  state: VirtualState,
  anchor: VirtualAnchor<string> | null,
  fallback: number,
): number {
  const index = anchor ? state.currentLayout.indexOfKey(anchor.key) : -1;
  return index >= 0 && anchor
    ? state.currentLayout.offsetForIndex(index) + anchor.offsetWithinItem
    : fallback;
}
export function measureViewport(
  state: VirtualState,
  actions: WindowActions,
  observations: readonly ResizeObserverEntry[] = [],
): void {
  const metrics = actions.readMetrics();
  const anchor = state.currentLayout.anchorAt(metrics.scrollTop);
  const changed = observations.length
    ? measureObserved(state, observations)
    : measureRegistered(state);
  if (!changed) {
    actions.refreshWindow(metrics.scrollTop, metrics.viewportHeight);
    return;
  }
  const pending = state.pendingMeasurementRef.current ?? { anchor };
  state.pendingMeasurementRef.current = pending;
  actions.refreshWindow(
    measuredTarget(state, pending.anchor, metrics.scrollTop),
    metrics.viewportHeight,
  );
}
export function repositionAnchor(
  state: VirtualState,
  actions: WindowActions,
  scrollTop: number,
): number {
  const anchor = state.anchorRef.current;
  if (!anchor) return scrollTop;
  const index = state.currentLayout.indexOfKey(anchor.key);
  if (index < 0) {
    state.anchorRef.current = null;
    return scrollTop;
  }
  const next =
    state.currentLayout.offsetForIndex(index) + anchor.offsetWithinItem;
  state.anchorRef.current = { ...anchor, index };
  const element = state.enabled ? state.getScrollElement?.() : null;
  if (element) element.scrollTop += next - actions.readMetrics().scrollTop;
  return next;
}

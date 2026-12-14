/** 组合虚拟布局、测量与滚动生命周期。 */
import { useVirtualState } from "./virtual-window/state.ts";
import { useWindowMetrics } from "./virtual-window/metrics.ts";
import {
  useWindowRefresh,
  useItemRegistration,
  useAnchorPreservation,
  useIndexScroll,
  useTopScroll,
} from "./virtual-window/actions.ts";
import {
  useMeasuredAnchor,
  useItemKeys,
  useViewportObserver,
} from "./virtual-window/effects.ts";
import type {
  VirtualWindowOptions,
  VirtualWindowResult,
} from "./virtual-window/model.ts";
export type {
  VirtualMetrics,
  VirtualWindowOptions,
  VirtualWindowResult,
  VirtualScrollAlignment,
} from "./virtual-window/model.ts";
export function useVirtualWindow(
  options: VirtualWindowOptions,
): VirtualWindowResult {
  const state = useVirtualState(options);
  const readMetrics = useWindowMetrics(state);
  const refreshWindow = useWindowRefresh(state, readMetrics);
  const registerItem = useItemRegistration(state);
  const preserveAnchorAfterMeasurements = useAnchorPreservation(
    state,
    readMetrics,
  );
  const actions = {
    readMetrics,
    refreshWindow,
    preserveAnchorAfterMeasurements,
  };
  useMeasuredAnchor(state, actions);
  useItemKeys(state, actions);
  useViewportObserver(state, actions);
  const scrollToIndex = useIndexScroll(state, readMetrics, refreshWindow);
  const scrollToTop = useTopScroll(state, readMetrics, refreshWindow);
  return {
    listRef: state.listRef,
    range: state.range,
    layout: state.currentLayout,
    registerItem,
    refreshWindow,
    scrollToIndex,
    scrollToTop,
  };
}

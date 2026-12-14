import {
  finitePositive,
  DEFAULT_VIRTUAL_WINDOW_ITEMS,
  type VirtualLayout,
  type VirtualRangeOptions,
  type VirtualRange,
} from "./model.ts";
export function calculateVirtualRange(
  layout:
    | Pick<
        VirtualLayout<unknown>,
        "count" | "totalHeight" | "findIndexAt" | "offsetForIndex"
      >
    | null
    | undefined,
  options: VirtualRangeOptions = {},
): VirtualRange {
  const count = layout?.count ?? 0;
  if (!count || !layout)
    return { start: 0, end: 0, offsetTop: 0, offsetBottom: 0, totalHeight: 0 };

  const { start, end } = rangeBounds(layout, normalizedRangeOptions(options));
  const offsetTop = layout.offsetForIndex(start);
  const offsetBottom = Math.max(
    0,
    layout.totalHeight - layout.offsetForIndex(end),
  );
  return {
    start,
    end,
    offsetTop,
    offsetBottom,
    totalHeight: layout.totalHeight,
  };
}

type RangeLayout = Pick<
  VirtualLayout<unknown>,
  "count" | "findIndexAt" | "offsetForIndex" | "totalHeight"
>;
function rangeBounds(
  layout: RangeLayout,
  {
    top,
    viewport,
    overscan,
    limit,
  }: { top: number; viewport: number; overscan: number; limit: number },
) {
  const count = layout.count;
  const visibleStart = layout.findIndexAt(top);
  const visibleEnd = Math.min(count, layout.findIndexAt(top + viewport) + 1);

  let start = layout.findIndexAt(Math.max(0, top - overscan));
  let end = Math.min(count, layout.findIndexAt(top + viewport + overscan) + 1);
  if (end - start > limit) {
    const visibleCount = visibleEnd - visibleStart;
    if (visibleCount >= limit) {
      start = visibleStart;
      end = Math.min(count, start + limit);
    } else {
      const spare = limit - visibleCount;
      start = Math.max(0, visibleStart - Math.floor(spare / 2));
      end = Math.min(count, start + limit);
      start = Math.max(0, end - limit);
    }
  }

  return { start, end };
}

function normalizedRangeOptions({
  scrollTop = 0,
  viewportHeight = 720,
  overscanPx = 360,
  maxItems = DEFAULT_VIRTUAL_WINDOW_ITEMS,
}: VirtualRangeOptions) {
  const top = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0);
  const viewport = finitePositive(viewportHeight, 720);
  const overscan = Math.max(0, Number.isFinite(overscanPx) ? overscanPx : 360);
  const limit = Math.max(
    1,
    Math.trunc(maxItems) || DEFAULT_VIRTUAL_WINDOW_ITEMS,
  );

  return { top, viewport, overscan, limit };
}

import { useLayoutEffect, useRef, useState } from "react";
import {
  locateRelatedGroup,
  type LocatedGroup,
} from "../../lib/group-location.ts";
import type { RelatedTurnDestination } from "../../types/session.ts";
import type { TurnFilterProps, useTurnFilters } from "./useTurnFilters.ts";

// 聚焦组标题而非组内节点。先展开外层活动树，按当前工具栏实际高度留出空间。
function revealGroup(root: HTMLDivElement) {
  const heading = root.querySelector<HTMLElement>(
    '.activity-group[data-located="true"] > summary',
  );
  if (!heading) return;
  let parent = heading.closest("details");
  while (parent) {
    parent.open = true;
    parent = parent.parentElement?.closest("details") ?? null;
  }
  const height =
    root.querySelector<HTMLElement>(".history-tools")?.offsetHeight ?? 0;
  heading.style.scrollMarginTop = `${height + 8}px`;
  heading.focus({ preventScroll: true });
  heading.scrollIntoView({ block: "start", inline: "nearest" });
}

type Filters = ReturnType<typeof useTurnFilters>;

export function useGroupNavigation(
  props: TurnFilterProps,
  filters: Filters,
  tree: boolean,
) {
  const root = useRef<HTMLDivElement>(null);
  const { active, linkedTurn, detail } = props;
  const { choices, restored, sections } = filters;
  const handled = useRef<RelatedTurnDestination | undefined>(undefined);
  const [selection, select] = useState<LocatedGroup>();
  const located = sections.some(({ turn }) => turn.id === selection?.turnId)
    ? selection
    : undefined;
  function locate(group?: LocatedGroup) {
    handled.current = linkedTurn;
    select(group);
  }
  useLayoutEffect(() => {
    if (!active || handled.current === linkedTurn) return;
    if (linkedTurn && !restored && detail.nextCursor) {
      select(undefined);
      return;
    }
    handled.current = linkedTurn;
    select(linkedTurn && locateRelatedGroup(choices, linkedTurn));
  }, [active, linkedTurn, restored, detail.nextCursor, choices]);
  useLayoutEffect(() => {
    if (located && root.current) revealGroup(root.current);
  }, [located, root, tree]);
  return { root, located, locate };
}

import { useLayoutEffect, useRef, useState } from "react";
import type { GroupLocation } from "../../types/session.ts";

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

export function useGroupNavigation(tree: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const [located, select] = useState<GroupLocation>();
  function locate(group?: GroupLocation) {
    select(group);
  }
  useLayoutEffect(() => {
    if (located && root.current) revealGroup(root.current);
  }, [located, root, tree]);
  return { root, located, locate };
}

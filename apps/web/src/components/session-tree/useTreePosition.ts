import { useLayoutEffect, useRef } from "react";

// 参考 T3 Code ed917ee4b86d 的 ReadOnlyThreadTimeline，仅在已读到末尾时跟随追加。
export function useTreePosition(active: boolean, snapshot: object) {
  const tree = useRef<HTMLElement>(null);
  const atEnd = useRef(false);
  useLayoutEffect(() => {
    const panel = tree.current?.closest<HTMLElement>(".session-tab-panel");
    if (!active || !panel) return;
    const remember = () => {
      atEnd.current =
        panel.scrollTop > 0 &&
        panel.scrollHeight - panel.clientHeight - panel.scrollTop <= 4;
    };
    remember();
    panel.addEventListener("scroll", remember);
    return () => panel.removeEventListener("scroll", remember);
  }, [active]);

  useLayoutEffect(() => {
    const element = tree.current;
    const panel = element?.closest<HTMLElement>(".session-tab-panel");
    if (
      !active ||
      !atEnd.current ||
      !panel ||
      !element ||
      typeof ResizeObserver === "undefined"
    )
      return;
    let height = panel.scrollHeight;
    const observer = new ResizeObserver(() => {
      height = panel.scrollHeight;
      panel.scrollTop = height;
    });
    const controller = new AbortController();
    const { signal } = controller;
    const stop = () => {
      observer.disconnect();
      controller.abort();
    };
    // 进度条消失时浏览器也会调整滚动位置，等本次高度更新后再判断是否离开末尾。
    const onScroll = () => {
      if (panel.scrollHeight === height && !atEnd.current) stop();
    };
    observer.observe(element);
    panel.addEventListener("scroll", onScroll, { signal });
    for (const event of ["wheel", "pointerdown", "click", "change", "keydown"])
      panel.addEventListener(event, stop, { signal, passive: true });
    return stop;
  }, [active, snapshot]);
  return tree;
}

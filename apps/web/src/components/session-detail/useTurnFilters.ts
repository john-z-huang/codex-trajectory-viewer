import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OlderPageOptions } from "../../hooks/useSessionDetail.ts";
import { filtered, label } from "../../lib/history.ts";
import { turnSummaries } from "../../lib/turn-summary.ts";
import type { HistoryPage } from "../../types/api.ts";
import type { RelatedTurnDestination } from "../../types/session.ts";

export interface TurnFilterProps {
  detail: HistoryPage;
  active: boolean;
  linkedTurn?: RelatedTurnDestination;
  clearLink(): void;
  loadMore(options?: OlderPageOptions): Promise<void>;
  cancel(): void;
}

function useTurnScope({ detail, linkedTurn }: TurnFilterProps) {
  const { turns, nextCursor } = detail;
  const choices = useMemo(
    () => turnSummaries(turns, !!nextCursor, linkedTurn?.rootTurnId),
    [turns, nextCursor, linkedTurn?.rootTurnId],
  );
  const summaries = useMemo(
    () => new Map(choices.map((s) => [s.turn.id, s])),
    [choices],
  );
  const scope = useMemo(() => choices.map((s) => s.turn), [choices]);
  const types = useMemo(
    () =>
      new Map(
        scope.flatMap((t) => t.items.map((i) => [i.type, label(i)] as const)),
      ),
    [scope],
  );
  return { choices, summaries, scope, types };
}

export function useTurnFilters(props: TurnFilterProps) {
  const { linkedTurn, active, cancel, loadMore, clearLink } = props;
  const { scope, ...options } = useTurnScope(props);
  const [picked, setPicked] = useState("");
  const turnId = linkedTurn && scope.length === 1 ? scope[0].id : picked;
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const start = useRef<HTMLDivElement>(null);
  const applied = useRef<RelatedTurnDestination | undefined>(undefined);
  const visible = useMemo(() => {
    const selected = turnId
      ? scope.filter((turn) => turn.id === turnId)
      : scope;
    return filtered(selected, query, kind);
  }, [scope, query, kind, turnId]);

  function choose(id: string) {
    cancel();
    setPicked(id);
    start.current?.scrollIntoView({ block: "nearest" });
  }
  function reset() {
    choose("");
    setQuery("");
    setKind("");
    clearLink();
  }
  useLayoutEffect(() => {
    // 每次树节点点击都有独立目标。普通切换标签、分页和取消不应重新触发跳转。
    if (!active || !linkedTurn || applied.current === linkedTurn) return;
    applied.current = linkedTurn;
    cancel();
    setPicked("");
    setQuery("");
    setKind("");
    start.current?.scrollIntoView({ block: "start" });
    void loadMore({ allPages: true });
  }, [active, linkedTurn, cancel, loadMore]);
  return {
    start,
    ...options,
    turnId,
    choose,
    reset,
    query,
    setQuery,
    kind,
    setKind,
    visible,
  };
}

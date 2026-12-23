import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OlderPageOptions } from "../../hooks/useSessionDetail.ts";
import { visibleGroups } from "../../lib/activity-groups.ts";
import { filtered, label } from "../../lib/history.ts";
import { pairedTurn } from "../../lib/local-pairs.ts";
import { turnSummaries } from "../../lib/turn-summary.ts";
import { rootTurnId } from "../../lib/related-turns.ts";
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
  const { turns } = detail;
  const restored =
    linkedTurn?.returnTo &&
    turns.some(
      (t) =>
        t.id === linkedTurn.returnTo?.turnId &&
        rootTurnId(t) === linkedTurn.rootTurnId,
    )
      ? linkedTurn.returnTo
      : undefined;
  const scopeLink = restored ? undefined : linkedTurn;
  const choices = useMemo(
    () => turnSummaries(turns.map(pairedTurn), scopeLink),
    [turns, scopeLink],
  );
  const summaries = useMemo(
    () => new Map(choices.map((s) => [s.turn.id, s])),
    [choices],
  );
  const scope = useMemo(() => choices.map((s) => s.turn), [choices]);
  const types = useMemo(
    () =>
      new Map(
        scope.flatMap((t) =>
          t.items.map(
            (i) =>
              [
                i.type,
                i.type === "localHistory" ? "本地补充" : label(i),
              ] as const,
          ),
        ),
      ),
    [scope],
  );
  return { choices, summaries, scope, types, restored, scopeLink };
}

function useFilterState(props: TurnFilterProps) {
  const { cancel, clearLink } = props;
  const [picked, setPicked] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const start = useRef<HTMLDivElement>(null);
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
  return {
    picked,
    setPicked,
    start,
    choose,
    reset,
    query,
    setQuery,
    kind,
    setKind,
  };
}

export function useTurnFilters(props: TurnFilterProps) {
  const { linkedTurn, active, cancel, loadMore } = props;
  const { scope, ...options } = useTurnScope(props);
  const { restored, scopeLink, summaries } = options;
  const { picked, setPicked, ...state } = useFilterState(props);
  const { query, kind, start, setQuery, setKind } = state;
  const turnId = scopeLink && scope.length === 1 ? scope[0].id : picked;
  const applied = useRef<RelatedTurnDestination | undefined>(undefined);
  const sections = useMemo(() => {
    const selected = turnId
      ? scope.filter((turn) => turn.id === turnId)
      : scope;
    // 工具栏与正文共用同一份可见分组，保留整轮的组号和锚点。
    return filtered(selected, query, kind).map((turn) => {
      const summary = summaries.get(turn.id)!;
      return { turn, summary, groups: visibleGroups(summary.groups, turn) };
    });
  }, [scope, summaries, query, kind, turnId]);
  useLayoutEffect(() => {
    // 每次树节点点击都有独立目标。普通切换标签、分页和取消不应重新触发跳转。
    if (!active || !linkedTurn || applied.current === linkedTurn) return;
    applied.current = linkedTurn;
    cancel();
    setPicked((id) => (id && restored ? restored.turnId : ""));
    setQuery("");
    setKind("");
    start.current?.scrollIntoView({ block: "start" });
    if (!restored) void loadMore({ allPages: true });
  }, [
    active,
    linkedTurn,
    cancel,
    loadMore,
    restored,
    start,
    setPicked,
    setQuery,
    setKind,
  ]);
  return { ...state, ...options, turnId, sections };
}

export type VisibleTurn = ReturnType<typeof useTurnFilters>["sections"][number];

import { useId, useState, useRef, useMemo } from "react";
import { SessionHeader, Relations } from "./SessionHeader.tsx";
import { SessionTree } from "../session-tree/index.ts";
import { ActivityGroups } from "../ActivityGroups.tsx";
import { ActivityCard } from "./ActivityCard.tsx";
import { TurnOverview } from "./TurnOverview.tsx";
import { TurnPicker } from "./TurnPicker.tsx";
import { turnSummaries } from "../../lib/turn-summary.ts";
import { visibleGroups } from "../../lib/activity-groups.ts";
import { filtered, label, pretty, withTimes } from "../../lib/history.ts";
import type {
  HistoryPage,
  HistoryTurn,
  SessionListItem,
  Activity,
} from "../../types/api.ts";
import type { OpenSession } from "../../types/session.ts";

interface Props {
  detail: HistoryPage;
  sessions: readonly SessionListItem[];
  active: boolean;
  onOpenSession: OpenSession;
  loadMore: (q?: string, kind?: string) => Promise<void>;
  loading: boolean;
  cancel: () => void;
}
function useFilters({ detail, cancel }: Props) {
  const { turns } = detail;
  const [turnId, setTurnId] = useState("");
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const start = useRef<HTMLDivElement>(null);
  const choices = useMemo(
    () => turnSummaries(turns, !!detail.nextCursor),
    [turns, detail.nextCursor],
  );
  const summaries = useMemo(
    () => new Map(choices.map((s) => [s.turn.id, s])),
    [choices],
  );
  const visible = useMemo(() => {
    const scope = turnId ? turns.filter((turn) => turn.id === turnId) : turns;
    return filtered(scope, query, kind);
  }, [turns, query, kind, turnId]);
  const types = useMemo(
    () =>
      new Map(
        turns.flatMap((t) => t.items.map((i) => [i.type, label(i)] as const)),
      ),
    [turns],
  );
  function choose(id: string) {
    cancel();
    setTurnId(id);
    start.current?.scrollIntoView({ block: "nearest" });
  }
  function reset() {
    choose("");
    setQuery("");
    setKind("");
  }
  return {
    start,
    choices,
    summaries,
    turnId,
    choose,
    reset,
    query,
    setQuery,
    kind,
    setKind,
    types,
    visible,
  };
}
function useView(props: Props) {
  const filters = useFilters(props);
  const [tree, setTree] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [selected, select] = useState("");
  function jump(turnId: string, item: Activity) {
    const key = JSON.stringify([turnId, item.id]);
    select(key);
    setTree(!tree);
    requestAnimationFrame(() => {
      const target = Array.from(
        root.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [],
      ).find((e) => e.dataset.key === key);
      let section = target?.closest("details");
      while (section) {
        section.open = true;
        section = section.parentElement?.closest("details");
      }
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    });
  }
  return {
    ...filters,
    id,
    root,
    tree,
    setTree,
    selected,
    jump,
  };
}
interface ViewProps {
  view: ReturnType<typeof useView>;
  props: Props;
}
function Tabs({ view }: { view: ViewProps["view"] }) {
  const { id, tree, setTree } = view;
  return (
    <div role="tablist" aria-label="会话视图">
      {["会话轨迹", "会话树"].map((name, index) => (
        <button
          key={name}
          role="tab"
          id={id + index}
          aria-selected={tree === !!index}
          tabIndex={tree === !!index ? 0 : -1}
          aria-controls={id + "content"}
          onClick={() => setTree(!!index)}
          onKeyDown={(e) => {
            if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              setTree(!tree);
              document.getElementById(id + Number(!tree))?.focus();
            }
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
function Toolbar({ view, props: { cancel } }: ViewProps) {
  const { query, kind, types, setQuery, setKind } = view;
  return (
    <div className="history-tools">
      <Tabs view={view} />
      <TurnPicker
        choices={view.choices}
        turnId={view.turnId}
        choose={view.choose}
      />
      <input
        aria-label="查找活动"
        type="search"
        placeholder="查找正文、命令、ID…"
        value={query}
        onChange={(e) => {
          cancel();
          setQuery(e.target.value);
        }}
      />
      <select
        aria-label="活动类型"
        value={kind}
        onChange={(e) => {
          cancel();
          setKind(e.target.value);
        }}
      >
        <option value="">全部类型</option>
        {Array.from(types, ([type, name]) => (
          <option key={type} value={type}>
            {name}
          </option>
        ))}
      </select>
    </div>
  );
}
function PageActions({
  view,
  props: { detail, loading, cancel, loadMore },
}: ViewProps) {
  const { query, kind, turnId } = view;
  const searching = turnId ? "" : query.trim();
  const narrowed = turnId || query.trim() || kind;
  return (
    <div className="history-page-actions">
      {loading ? (
        <button onClick={cancel}>取消读取</button>
      ) : (
        detail.nextCursor && (
          <button onClick={() => void loadMore(searching, kind)}>
            {searching ? "在更早的轮次中查找" : "加载更早的轮次"}
          </button>
        )
      )}
      {narrowed && <button onClick={view.reset}>清除筛选</button>}
    </div>
  );
}
function Paging({ view, props }: ViewProps) {
  const { visible, turnId } = view;
  const { turns, nextCursor } = props.detail;
  const empty = turnId ? "本轮没有匹配的活动" : "已加载范围内没有匹配记录";
  return (
    <>
      <div className="history-page">
        <span aria-live="polite">
          显示 {visible.length} / {turns.length} 轮 ·{" "}
          {visible.reduce((n, t) => n + t.items.length, 0)} 项活动 ·{" "}
          {nextCursor ? "仅统计已加载部分" : "已读完"}
        </span>
        <PageActions view={view} props={props} />
      </div>
      {!visible.length && (
        <p role="status">{turns.length ? empty : "暂无历史轮次"}</p>
      )}
    </>
  );
}
function TurnSection({ view, props, turn }: ViewProps & { turn: HistoryTurn }) {
  const { tree, jump, selected } = view;
  const {
    sessions,
    detail: { thread },
    onOpenSession,
  } = props;
  const summary = view.summaries.get(turn.id)!;
  const groups = useMemo(
    () => visibleGroups(summary.groups, turn),
    [summary.groups, turn],
  );
  const anchor = (item: Activity) => JSON.stringify([turn.id, item.id]);
  return (
    <section className="history-turn" data-turn-id={turn.id}>
      <TurnOverview summary={summary} shown={turn.items.length} />
      {turn.error != null && <pre role="alert">{pretty(turn.error)}</pre>}
      {tree ? (
        <details open>
          <summary>活动树 · {turn.items.length} 项活动</summary>
          <SessionTree
            turn={turn}
            groups={groups}
            sessions={sessions}
            threadId={thread.id}
            open={onOpenSession}
            jump={(i) => jump(turn.id, i)}
          />
        </details>
      ) : (
        <ActivityGroups groups={groups}>
          {(i) => (
            <div
              key={i.id}
              tabIndex={-1}
              data-key={anchor(i)}
              data-selected={selected === anchor(i)}
            >
              <ActivityCard
                timed={withTimes(turn, i)}
                item={i}
                jump={() => jump(turn.id, i)}
              />
            </div>
          )}
        </ActivityGroups>
      )}
    </section>
  );
}
export function SessionDetail(props: Props) {
  const view = useView(props);
  const { id, tree, root, visible } = view;
  return (
    <div className="history" ref={root}>
      <SessionHeader {...props} />
      <Relations {...props} />
      <div ref={view.start} />
      <Toolbar view={view} props={props} />
      <div
        role="tabpanel"
        id={id + "content"}
        aria-labelledby={id + Number(tree)}
      >
        <Paging view={view} props={props} />
        {visible.map((turn) => (
          <TurnSection key={turn.id} turn={turn} props={props} view={view} />
        ))}
      </div>
    </div>
  );
}

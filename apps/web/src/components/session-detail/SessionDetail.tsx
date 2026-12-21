import { useId, useState, useRef, useMemo } from "react";
import { SessionHeader, Relations } from "./SessionHeader.tsx";
import { SessionTree } from "../session-tree/index.ts";
import { ActivityCard } from "./ActivityCard.tsx";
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
function useView({ detail }: Props) {
  const { turns } = detail;
  const [tree, setTree] = useState(false);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [selected, select] = useState("");
  const visible = useMemo(
    () => filtered(turns, query, kind),
    [turns, query, kind],
  );
  const types = useMemo(
    () =>
      new Map(
        turns.flatMap((t) => t.items.map((i) => [i.type, label(i)] as const)),
      ),
    [turns],
  );
  function jump(turnId: string, item: Activity) {
    const key = JSON.stringify([turnId, item.id]);
    select(key);
    setTree(!tree);
    requestAnimationFrame(() => {
      const target = Array.from(
        root.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [],
      ).find((e) => e.dataset.key === key);
      const section = target?.closest("details");
      if (section) section.open = true;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    });
  }
  return {
    id,
    root,
    tree,
    setTree,
    query,
    setQuery,
    kind,
    setKind,
    selected,
    jump,
    visible,
    types,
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
function Paging({
  view,
  props: { detail, loading, cancel, loadMore },
}: ViewProps) {
  const { visible, query, kind } = view;
  const { turns } = detail;
  return (
    <>
      {" "}
      <div className="history-page">
        <span>
          {visible.reduce((n, t) => n + t.items.length, 0)} 项活动 ·{" "}
          {detail.nextCursor ? "仅统计已加载部分" : "已读完"}
          {(query || kind) && " · 已筛选"}
        </span>
        {loading ? (
          <button onClick={cancel}>取消读取</button>
        ) : (
          detail.nextCursor && (
            <button onClick={() => void loadMore(query.trim(), kind)}>
              {query.trim() ? "在更早的轮次中查找" : "加载更早的轮次"}
            </button>
          )
        )}
      </div>
      {!visible.length && (
        <p role="status">
          {turns.length ? "已加载范围内没有匹配记录" : "暂无历史轮次"}
        </p>
      )}
    </>
  );
}
function TurnHeader({ turn }: { turn: HistoryTurn }) {
  return (
    <>
      <b>
        {turn.startedAt != null
          ? new Date(turn.startedAt * 1000).toLocaleString()
          : "时间未知"}
      </b>{" "}
      · {turn.status} ·{" "}
      {turn.durationMs == null ? "耗时未知" : turn.durationMs + " ms"} ·{" "}
      {turn.items.length} 项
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
  const header = <TurnHeader turn={turn} />;
  const anchor = (item: Activity) => JSON.stringify([turn.id, item.id]);
  return (
    <section className="history-turn" key={turn.id}>
      {turn.error != null && <pre role="alert">{pretty(turn.error)}</pre>}
      {tree ? (
        <details open>
          <summary>{header}</summary>
          <code>{turn.id}</code>
          <SessionTree
            turn={turn}
            sessions={sessions}
            threadId={thread.id}
            open={onOpenSession}
            jump={(i) => jump(turn.id, i)}
          />
        </details>
      ) : (
        <>
          <details>
            <summary>{header}</summary>
            <pre>{pretty({ ...turn, items: undefined })}</pre>
          </details>
          {turn.items.map((i) => (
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
          ))}
        </>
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

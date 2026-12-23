import { LoadTurns } from "./LoadTurns.tsx";
import { LocalSearch } from "./LocalFields.tsx";
import { absent } from "./ProtocolFields.tsx";
import { DialogueTypes } from "./DialogueTypes.tsx";
import { useId, useState } from "react";
import { SessionHeader, Relations } from "./SessionHeader.tsx";
import { SessionTree } from "../session-tree/index.ts";
import { ActivityGroups } from "../ActivityGroups.tsx";
import { ActivityCard } from "./ActivityCard.tsx";
import { TurnOverview } from "./TurnOverview.tsx";
import { TurnNavigation } from "./TurnPicker.tsx";
import { useGroupNavigation } from "./useGroupNavigation.ts";
import {
  useTurnFilters,
  type TurnFilterProps,
  type VisibleTurn,
} from "./useTurnFilters.ts";
import { turnSource } from "../../lib/related-turns.ts";
import { pretty, withTimes } from "../../lib/history.ts";
import type { SessionListItem, Activity } from "../../types/api.ts";
import type { OpenSession } from "../../types/session.ts";

interface Props extends TurnFilterProps {
  sessions: readonly SessionListItem[];
  onOpenSession: OpenSession;
  loading: boolean;
  pageError?: string;
  cancelled?: boolean;
}
function useView(props: Props) {
  const filters = useTurnFilters(props);
  const [tree, setTree] = useState(false);
  const id = useId();
  const [selected, select] = useState("");
  const navigation = useGroupNavigation(props, filters, tree);
  function jump(turnId: string, item: Activity) {
    navigation.locate();
    const key = JSON.stringify([turnId, item.id]);
    select(key);
    setTree(!tree);
    requestAnimationFrame(() => {
      const target = Array.from(
        navigation.root.current?.querySelectorAll<HTMLElement>("[data-key]") ??
          [],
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
    ...navigation,
    id,
    tree,
    setTree,
    selected,
    jump,
  };
}
export interface ViewProps {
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
      <TurnNavigation filters={view} locate={view.locate} />
      <input
        aria-label="查找活动"
        type="search"
        placeholder="查找正文、命令、ID…"
        value={query}
        onChange={(e) => {
          view.locate();
          cancel();
          setQuery(e.target.value);
        }}
      />
      <select
        aria-label="活动类型"
        value={kind}
        onChange={(e) => {
          view.locate();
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
function PageActions({ view, props }: ViewProps) {
  const { query, kind, turnId, scopeLink } = view;
  const narrowed = scopeLink || turnId || query.trim() || kind;
  return (
    <div className="history-page-actions">
      <LoadTurns view={view} props={props} />
      {narrowed && (
        <button
          onClick={() => {
            view.locate();
            view.reset();
          }}
        >
          清除筛选
        </button>
      )}
    </div>
  );
}
function LinkedTurns({ view, props }: ViewProps) {
  if (!view.scopeLink) return null;
  const count = view.choices.length;
  const searching = !!props.detail.nextCursor;
  return (
    <div className="linked-turns" role="status">
      <span>
        关联根轮次 <code>{view.scopeLink.rootTurnId}</code>
      </span>
      <strong>匹配 {count} 轮</strong>
      {searching && (
        <span>{props.loading ? "正在查找更早的关联轮次…" : "尚未查完"}</span>
      )}
      {!count && !searching && (
        <span>
          未找到对应轮次，旧历史可能缺少关联 ID。清除筛选可查看全部轮次。
        </span>
      )}
      {count > 0 &&
        !searching &&
        !view.choices.some((s) => s.groups.length) && (
          <span>匹配轮次没有可定位的活动组</span>
        )}
    </div>
  );
}
function Paging({ view, props }: ViewProps) {
  const { sections, turnId } = view;
  const { nextCursor } = props.detail;
  const total = view.choices.length;
  const noTurns = nextCursor ? "尚未加载全部轮次" : absent;
  const empty = turnId ? "本轮没有匹配的活动" : "已加载范围内没有匹配记录";
  return (
    <>
      <LinkedTurns view={view} props={props} />
      <div className="history-page">
        <span aria-live="polite">
          显示 {sections.length} / {total} 轮 ·{" "}
          {sections.reduce((n, { turn }) => n + turn.items.length, 0)} 项活动 ·{" "}
          {nextCursor ? "仅统计已加载部分" : "已读完"}
        </span>
        <PageActions view={view} props={props} />
      </div>
      {!sections.length && !(view.scopeLink && !total) && (
        <p role="status">{total ? empty : noTurns}</p>
      )}
    </>
  );
}
function TurnSection(section: ViewProps & VisibleTurn) {
  const { view, props, turn, summary, groups } = section;
  const { tree, jump, selected } = view;
  const { sessions, detail, onOpenSession } = props;
  const located = view.located?.turnId === turn.id ? view.located : undefined;
  const anchor = (item: Activity) => JSON.stringify([turn.id, item.id]);
  return (
    <section className="history-turn" data-turn-id={turn.id}>
      <TurnOverview summary={summary} shown={turn.items.length} />
      {!summary.turn.items.length && <p>轮次活动 · {absent}</p>}
      {turn.error != null && <pre role="alert">{pretty(turn.error)}</pre>}
      {tree ? (
        <details open>
          <summary>活动树 · {turn.items.length} 项活动</summary>
          <SessionTree
            turn={turn}
            groups={groups}
            located={located}
            sessions={sessions}
            source={turnSource(detail, summary.turn, props.linkedTurn)}
            open={onOpenSession}
            jump={(i) => jump(turn.id, i)}
          />
        </details>
      ) : (
        <ActivityGroups groups={groups} located={located}>
          {(i) => (
            <div
              key={i.id}
              tabIndex={-1}
              data-key={anchor(i)}
              data-selected={!view.located && selected === anchor(i)}
            >
              <ActivityCard
                matched={turn.matchedRecords?.[i.id]}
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
  const { id, tree, root, sections } = view;
  return (
    <div className="history" ref={root}>
      <SessionHeader {...props} />
      <Relations
        {...props}
        sourceTurn={
          tree
            ? view.summaries.get(view.located?.turnId ?? view.turnId)?.turn
            : undefined
        }
        groupId={tree ? view.located?.groupId : undefined}
      />
      <DialogueTypes {...props} />
      <div ref={view.start} />
      <Toolbar view={view} props={props} />
      <div
        role="tabpanel"
        id={id + "content"}
        aria-labelledby={id + Number(tree)}
      >
        <Paging view={view} props={props} />
        <LocalSearch.Provider value={view.query.trim().toLowerCase()}>
          {sections.map((section) => (
            <TurnSection
              key={section.turn.id}
              {...section}
              props={props}
              view={view}
            />
          ))}
        </LocalSearch.Provider>
      </div>
    </div>
  );
}

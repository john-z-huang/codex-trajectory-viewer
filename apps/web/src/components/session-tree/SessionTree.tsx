import { localSummary } from "../../lib/local-presentation.ts";
import type {
  HistoryTurn,
  SessionListItem,
  Activity,
} from "../../types/api.ts";
import {
  label,
  duration,
  timing,
  text,
  pretty,
  withTimes,
} from "../../lib/history.ts";
import type { OpenSession } from "../../types/session.ts";
import type { LocatedGroup } from "../../lib/group-location.ts";
import type { ActivityGroup } from "../../lib/activity-groups.ts";
import { ActivityGroups } from "../ActivityGroups.tsx";
import { AgentActivity } from "../AgentActivity.tsx";
import {
  relatedTurnDestination,
  type TurnSource,
} from "../../lib/related-turns.ts";

function summary(i: Activity) {
  if (i.type === "localHistory") return localSummary(i);
  if (i.type === "hookPrompt" && Array.isArray(i.fragments))
    return i.fragments.map((p) => text(p?.text)).join(" ");
  if (i.type === "functionCallOutput")
    return (
      [text(i.namespace), text(i.name)].filter(Boolean).join(" / ") || i.id
    );
  return (
    description(i) ||
    text(i.review) ||
    text(i.path) ||
    text(i.revisedPrompt) ||
    i.id
  );
}
function description(i: Activity) {
  const body =
    text(i.text) ||
    text(i.command) ||
    text(i.tool) ||
    text(i.prompt) ||
    text(i.agentPath) ||
    text(i.query) ||
    (Array.isArray(i.changes)
      ? i.changes.map((c) => text(c?.path)).join(", ")
      : "");
  if (body) return body;
  if (Array.isArray(i.content))
    return i.content
      .map((p) => text(p?.text) || text(p?.name) || text(p?.type) || text(p))
      .join(" ");
  return "";
}
function related(i: Activity) {
  const ids = [
    i.senderThreadId,
    i.agentThreadId,
    ...(Array.isArray(i.receiverThreadIds) ? i.receiverThreadIds : []),
  ];
  return [...new Set(ids.map(text).filter(Boolean))];
}
interface Props {
  turn: HistoryTurn;
  groups: ActivityGroup[];
  sessions: readonly SessionListItem[];
  source: TurnSource;
  located?: LocatedGroup;
  open: OpenSession;
  jump: (item: Activity) => void;
}

function NodeLink({
  turn,
  item,
  jump,
}: Pick<Props, "turn" | "jump"> & { item: Activity }) {
  const ms = duration(withTimes(turn, item));
  const agent = item.type === "subAgentActivity";
  return (
    <button className="history-link" onClick={() => jump(item)}>
      <b>{label(item)}</b>
      {agent ? (
        <AgentActivity item={item} />
      ) : (
        <span className="history-summary">{summary(item)}</span>
      )}
      <small>
        {!agent && (text(item.status) || text(item.kind))}{" "}
        {ms != null && `${ms} ms`} ↗
      </small>
    </button>
  );
}

function RelatedSessions({
  item,
  groupId,
  tree,
}: {
  item: Activity;
  groupId: string;
  tree: Props;
}) {
  const { source, sessions, open } = tree;
  return related(item)
    .filter((id) => id !== source.threadId)
    .map((id) => {
      const target = sessions.find((s) => (s.threadId ?? s.sessionId) === id);
      if (!target || target.agent?.conflict)
        return <small key={id}>无法定位 {id}</small>;
      return (
        <button
          key={id}
          onClick={() =>
            open(
              target.id,
              relatedTurnDestination(target, { ...source, groupId, item }),
            )
          }
        >
          查看关联会话 · {target.title}
        </button>
      );
    });
}

export function SessionTree(props: Props) {
  const { turn, groups, jump } = props;
  return (
    <div className="history-tree">
      <Stats turn={turn} />
      <ActivityGroups groups={groups} located={props.located}>
        {(item, group) => (
          <div
            className="history-node"
            tabIndex={-1}
            data-key={JSON.stringify([turn.id, item.id])}
            key={item.id}
          >
            <NodeLink turn={turn} item={item} jump={jump} />
            <RelatedSessions item={item} groupId={group.id} tree={props} />
            {item.type === "collabAgentToolCall" && (
              <pre>{pretty(item.agentsStates)}</pre>
            )}
          </div>
        )}
      </ActivityGroups>
    </div>
  );
}

function Stats({ turn }: { turn: HistoryTurn }) {
  const metrics = timing(turn.items.map((item) => withTimes(turn, item)));
  return (
    <div className="history-stats">
      <span>工具 {metrics.count} 次</span>
      <span>
        工具累计 {metrics.total === null ? "未知" : metrics.total + " ms"}
        {metrics.known < metrics.count ? "（部分记录）" : ""}
      </span>
      <span>
        并行时长 {metrics.parallel === null ? "未知" : metrics.parallel + " ms"}
      </span>

      {metrics.busy !== null && <span>工具占用 {metrics.busy} ms</span>}
      {metrics.peak !== null && <span>并发峰值 {metrics.peak}</span>}
      {metrics.ranges.length > 0 && (
        <details>
          <summary>已知并行区间</summary>
          {metrics.ranges.map((r) => (
            <p key={r.start}>
              {new Date(r.start).toISOString()} —{" "}
              {new Date(r.end).toISOString()} · {r.end - r.start} ms
            </p>
          ))}
        </details>
      )}
      {turn.rootTurnId && <span>根轮次 {turn.rootTurnId}</span>}
    </div>
  );
}

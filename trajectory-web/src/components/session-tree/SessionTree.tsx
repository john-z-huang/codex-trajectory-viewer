import { useCallback, useEffect, useId, useState } from "react";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { EvidenceEvent } from "../session-evidence/index.ts";
import { ActivityBody, ActivityDetails } from "../timeline/index.ts";
import { SourceBadges } from "./TreeNodes.tsx";
import { TreeSession } from "./TreeSession.tsx";
import type { TreeSelection } from "./types.ts";
import { ChildWindowsProvider } from "./useChildWindow.ts";
import type { OpenSession } from "../../types/session.ts";
import { NativeEvidence } from "./ExecutionDetails.tsx";

interface SessionTreeProps {
  onOpenSession?: OpenSession;
  detail: SessionMetadataDto;
  rollout: TimelineProps["rollout"];
  active: boolean;
  tabId?: string;
}

function EmptyPanel() {
  return (
    <aside className="task-tree-inspector">
      <h3>节点详情</h3>
      <p>选择左侧节点，查看正文、来源与原始记录。</p>
    </aside>
  );
}
function EvidencePanel({
  selection,
  scope,
  active,
  tabId,
}: {
  selection: TreeSelection | null;
  scope: string;
  active: boolean;
  tabId?: string;
}) {
  const [limit, setLimit] = useState(12);
  if (!selection) return <EmptyPanel />;
  const events = selection.node.events.slice(0, limit);
  const ids = new Set(events.map((event) => event.id));
  return (
    <aside className="task-tree-inspector" aria-label="节点证据">
      <EvidenceHeading selection={selection} />
      {selection.node.activity &&
        (events.length > 1 ? (
          <ActivityBody activity={selection.node.activity} />
        ) : (
          <ActivityDetails activity={selection.node.activity} />
        ))}
      {events.map((event) => (
        <EvidenceEvent
          key={`${event.id}-${events.length > 1}`}
          folded={events.length > 1 && !!selection.node.activity}
          event={{
            ...event,
            relations: event.relations.filter((relation) =>
              ids.has(relation.targetId),
            ),
          }}
          scope={scope}
          sessionId={selection.sessionId}
          revision={selection.revision}
          active={active}
          tabId={tabId}
        />
      ))}
      {limit < selection.node.events.length && (
        <button type="button" onClick={() => setLimit((value) => value + 12)}>
          显示更多证据
        </button>
      )}
    </aside>
  );
}

function EvidenceHeading({ selection }: { selection: TreeSelection }) {
  return (
    <header>
      <nav className="task-tree-selection-path" aria-label="当前任务路径">
        <ol>
          {selection.path.map((label, index) => (
            <li key={index}>{label}</li>
          ))}
        </ol>
      </nav>
      <span>{selection.sessionTitle}</span>
      <h3>{selection.node.title}</h3>
      <SourceBadges node={selection.node} />
      <NativeEvidence node={selection.node} />
      <p>{selection.node.events.length} 条来源记录 · 保留各来源独立证据</p>
    </header>
  );
}

function TreeHeading({
  expandAll,
  onToggle,
}: {
  expandAll: boolean;
  onToggle(): void;
}) {
  return (
    <header className="session-tree-heading">
      <span>任务结构</span>
      <h2>会话树</h2>
      <p>按任务、尝试和轮次查看请求、执行结果与子代理的委派片段。</p>
      <p className="task-tree-note">
        选择节点可查看原生标识和来源记录。没有明确任务标识时按轮次展示。
      </p>
      <button
        type="button"
        className="task-tree-expand"
        aria-pressed={expandAll}
        onClick={onToggle}
      >
        {expandAll ? "停止自动补全" : "展开并读取整棵树"}
      </button>
    </header>
  );
}

function SessionTreePage(props: SessionTreeProps) {
  const [selection, setSelection] = useState<TreeSelection | null>(null);
  const [expandAll, setExpandAll] = useState(false);
  const scope = `task-evidence-${useId()}`;
  const onSelect = useCallback(
    (next: TreeSelection | null) => setSelection(next),
    [],
  );
  return (
    <ChildWindowsProvider active={props.active} snapshot={props.detail}>
      <section className="session-tree" aria-label="会话树">
        <TreeHeading
          expandAll={expandAll}
          onToggle={() => setExpandAll((value) => !value)}
        />
        <div className="session-tree-layout">
          <nav aria-label="任务推进结构">
            <TreeSession
              {...props}
              ancestors={[props.detail.sessionId]}
              instanceId={props.detail.id}
              path={[
                props.detail.title || props.detail.preview || "未命名会话",
              ]}
              selection={selection}
              onSelect={onSelect}
              expandAll={expandAll}
            />
          </nav>
          <EvidencePanel
            key={`${selection?.instanceId}:${selection?.node.id}`}
            selection={selection}
            scope={scope}
            active={props.active}
            tabId={props.tabId}
          />
        </div>
      </section>
    </ChildWindowsProvider>
  );
}

export function SessionTree(props: SessionTreeProps) {
  const [entered, setEntered] = useState(props.active);
  useEffect(() => {
    if (props.active) setEntered(true);
  }, [props.active]);
  if (!entered && !props.active) return null;
  return <SessionTreePage {...props} />;
}

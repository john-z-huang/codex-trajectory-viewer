import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { SessionMetadataDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import { EvidenceEvent } from "../session-evidence/index.ts";
import { ActivityBody, ActivityDetails } from "../timeline/index.ts";
import { SourceBadges } from "./TreeNodes.tsx";
import { TreeSession } from "./TreeSession.tsx";
import type { TreeSelection } from "./types.ts";
import { ChildWindowsProvider } from "./useChildWindow.ts";
import { useTreePosition } from "./useTreePosition.ts";
import type { OpenSession } from "../../types/session.ts";
import { NativeEvidence } from "./ExecutionDetails.tsx";

interface SessionTreeProps {
  onOpenSession?: OpenSession;
  detail: SessionMetadataDto;
  rollout: TimelineProps["rollout"];
  active: boolean;
}

function InspectorBar({ onClose }: { onClose(): void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="tree-inspector-bar">
      <strong>来源证据</strong>
      <button
        ref={close}
        type="button"
        onClick={onClose}
        aria-label="关闭证据面板"
        title="关闭（Esc）"
      >
        ×
      </button>
    </div>
  );
}
function EvidencePanel({
  selection,
  scope,
  active,
  onClose,
}: {
  onClose(): void;
  selection: TreeSelection;
  scope: string;
  active: boolean;
}) {
  const [limit, setLimit] = useState(12);
  const events = selection.node.events.slice(0, limit);
  const ids = new Set(events.map((event) => event.id));
  return (
    <aside className="task-tree-inspector" aria-label="节点证据">
      <InspectorBar onClose={onClose} />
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
      <p>{selection.node.events.length} 条来源记录</p>
    </header>
  );
}

function useEvidenceSelection(
  setSelection: (next: TreeSelection | null) => void,
) {
  const origin = useRef<HTMLButtonElement | null>(null);
  const onSelect = useCallback(
    (next: TreeSelection | null, trigger?: HTMLButtonElement) => {
      if (trigger) origin.current = trigger;
      setSelection(next);
    },
    [setSelection],
  );
  function closeEvidence() {
    setSelection(null);
    origin.current?.focus({ preventScroll: true });
  }
  return { onSelect, closeEvidence };
}
function SessionTreePage(props: SessionTreeProps) {
  const tree = useTreePosition(props.active, props.detail);
  const [selection, setSelection] = useState<TreeSelection | null>(null);
  const [expandAll, setExpandAll] = useState(false);
  const scope = `task-evidence-${useId()}`;
  const { onSelect, closeEvidence } = useEvidenceSelection(setSelection);
  return (
    <ChildWindowsProvider active={props.active} snapshot={props.detail}>
      <section
        ref={tree}
        className="session-tree"
        aria-label="会话树"
        onKeyDown={(e) => {
          if (e.key === "Escape" && selection) closeEvidence();
        }}
      >
        <div className="session-tree-layout">
          <nav aria-label="会话对话和执行过程">
            <TreeSession
              {...props}
              ancestors={[props.detail.sessionId]}
              instanceId={props.detail.id}
              path={[
                props.detail.title || props.detail.preview || "未命名会话",
              ]}
              onToggleReading={() => setExpandAll((value) => !value)}
              selection={selection}
              onSelect={onSelect}
              expandAll={expandAll}
            />
          </nav>
          {selection && (
            <EvidencePanel
              onClose={closeEvidence}
              key={`${selection.instanceId}:${selection.node.id}`}
              selection={selection}
              scope={scope}
              active={props.active}
            />
          )}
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
  return <SessionTreePage key={props.detail.id} {...props} />;
}

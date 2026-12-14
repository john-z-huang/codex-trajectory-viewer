// T3 Code's work log and tool disclosures adapted for local, read-only evidence.
// MIT, see public/third-party/t3code-LICENSE.txt.
import { useState, type ReactNode } from "react";
import {
  formatDuration,
  needsAttention,
} from "../../lib/session-tree/conversation.ts";
import {
  actionLabel,
  type Action,
  type WorkEntry,
} from "../../lib/session-tree/work-log.ts";
import type { TimelineDisplayFields } from "../../types/timeline.ts";
import {
  ConversationMessage,
  EvidenceButton,
  NodeContent,
  NodeTime,
} from "./ConversationMessage.tsx";
import type { TaskNode, TreeSessionProps } from "./types.ts";

const icons: Record<Action, string> = {
  command: "M2 4l4 4-4 4m6 0h6",
  edit: "M3 10l8-8 3 3-8 8-4 1zM9 4l3 3",
  search: "M11 6.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM10 10l4 4",
  read: "M3 2h7l3 3v9H3zM9 2v4h4M6 9h4M6 11.5h3",
  plan: "M2 4l1 1 2-3M7 4h7M2 9l1 1 2-3M7 9h7M7 13h7",
  hook: "M2 4h9a3 3 0 0 1 0 6H4m3-3-3 3 3 3",
  tool: "M8 1.5l6 3.5v6L8 14.5 2 11V5zM2 5l6 3.5L14 5M8 8.5v6",
  thought: "M6 11c0-2-3-2-3-5a5 5 0 0 1 10 0c0 3-3 3-3 5zM6 14h4",
  progress: "M2 8h3l2-5 3 10 2-5h2",
  notice: "M8 2a6 6 0 1 0 .01 0ZM8 7v4M8 4.5v.2",
  agent: "M5 3a2 2 0 1 0 .01 0ZM11 8a2 2 0 1 0 .01 0ZM5 7v3h4",
};

function WorkLabel({ entry }: { entry: WorkEntry }) {
  const { action, label, node } = entry;
  const showVerb = ["command", "read", "search", "edit", "hook"].includes(
    action,
  );
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={icons[action]} />
      </svg>
      <span className="tree-work-label" title={label}>
        {showVerb && <span>{actionLabel(action)} </span>}
        <span className={action === "command" ? "tree-command" : undefined}>
          {label}
        </span>
      </span>
      <Result node={node} />
      <NodeTime node={node} />
    </>
  );
}

function executionStatus(node: TaskNode) {
  const item = node.activity!;
  if (node.backgroundCommand) return "后台命令已结束";
  if (item.status !== "状态未记录") return item.status;
  if (node.kind === "activity")
    return node.events.at(-1)?.facts.delegation?.label;
  if (item.executionEnded) return "执行已结束";
  if (item.returned) return "已返回";
}

function Result({ node }: { node: TaskNode }) {
  const item = node.activity;
  if (!item) return null;
  const code = item.exitCode == null ? "" : "退出码 " + item.exitCode;
  const warnings =
    item.warnings.length || item.events.some((e) => e.entry.warning);
  const text = [
    executionStatus(node),
    code,
    formatDuration(item.durationMs),
    warnings ? "需核对" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return text && <span className="tree-work-status">{text}</span>;
}

function workBody({ node }: WorkEntry): TimelineDisplayFields {
  const item = node.activity!;
  if (!["tool", "file", "hook"].includes(item.kind)) return item.display;
  // Use the typed parts so command output stays plain text and only structured text renders Markdown.
  const parts = [...item.input, ...item.output];
  if (
    !parts.length ||
    (node.events.length === 1 && item.display.contentParts?.length)
  )
    return item.display;
  return { ...item.display, contentParts: parts };
}

function WorkContent({ entry }: { entry: WorkEntry }) {
  const { node } = entry;
  return (
    <div className="tree-work-content">
      {node.inference && <p>推断状态 · 缺少命令自身的结束记录</p>}
      {node.activity?.display.warning && (
        <p className="warning">{node.activity.display.warning}</p>
      )}
      {node.activity?.warnings.map((warning) => (
        <p className="warning" key={warning}>
          {warning}
        </p>
      ))}
      {entry.files && entry.files.length > 1 && (
        <pre className="event-text tool-output-plain">
          {entry.files.join("\n")}
        </pre>
      )}
      {entry.plan ? (
        <PlanSteps entry={entry} />
      ) : (
        <NodeContent entry={workBody(entry)} id={node.id} />
      )}
    </div>
  );
}

function PlanSteps({ entry }: { entry: WorkEntry }) {
  const output = entry.node.activity!.output;
  return (
    <>
      <ol className="tree-plan">
        {entry.plan?.map(({ step, status }, index) => (
          <li key={index} data-status={status}>
            <span>{status}</span>
            {step}
          </li>
        ))}
      </ol>
      {!!output.length && (
        <NodeContent
          entry={{ ...entry.node.activity!.display, contentParts: output }}
          id={entry.node.id}
        />
      )}
    </>
  );
}

interface WorkProps {
  entry: WorkEntry;
  session: TreeSessionProps;
  children?: ReactNode;
}

export function WorkRow({ entry, session, children }: WorkProps) {
  const [open, setOpen] = useState(false);
  const { node } = entry;
  if (node.kind === "answer" || node.kind === "request")
    return <ConversationMessage node={node} session={session} />;
  return (
    <li
      className="task-tree-node tree-work-entry"
      data-action={entry.action}
      data-tree-kind={node.kind}
      data-attention={needsAttention(node)}
    >
      <details
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          <WorkLabel entry={entry} />
        </summary>
        {open && <WorkContent entry={entry} />}
      </details>
      <EvidenceButton node={node} session={session} />
      {children}
    </li>
  );
}

type WorkGroupProps = {
  group: { entries: WorkEntry[]; summary: string; elapsed?: string };
  session: TreeSessionProps;
};

export function WorkGroup({ group, session }: WorkGroupProps) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(50);
  const { entries, summary, elapsed } = group;
  return (
    <li className="tree-work-group">
      <button
        type="button"
        className="tree-work-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {elapsed && <strong>已工作 {elapsed}</strong>}
        <span>{summary}</span>
        <span className="tree-work-count">{entries.length} 步</span>
      </button>
      {open && (
        <ol className="tree-work-list">
          {entries.slice(0, limit).map((entry) => (
            <WorkRow key={entry.node.id} entry={entry} session={session} />
          ))}
          {entries.length > limit && (
            <li>
              <button
                type="button"
                className="task-tree-more"
                onClick={() => setLimit((old) => old + 50)}
              >
                继续显示（剩余 {entries.length - limit} 步）
              </button>
            </li>
          )}
        </ol>
      )}
    </li>
  );
}

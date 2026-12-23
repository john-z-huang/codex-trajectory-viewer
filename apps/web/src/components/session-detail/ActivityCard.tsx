import { LocalActivity, LocalRecords } from "./LocalHistory.tsx";
import type { LocalRecord } from "../../types/api.ts";
import { ActivityFields } from "./ActivityFields.tsx";
import { fieldValue } from "./ProtocolFields.tsx";
import { useState } from "react";
import type { Activity } from "../../types/api.ts";
import { duration, label, pretty, text } from "../../lib/history.ts";
import { AgentActivity } from "../AgentActivity.tsx";
import MarkdownContent from "../MarkdownContent.tsx";

import { Content } from "./MessageParts.tsx";
import { RecordedActivity } from "./RecordedActivity.tsx";
import { property } from "../../lib/json-fields.ts";
function ToolName({ item }: { item: Activity }) {
  const name = text(item.tool) || text(item.name);
  return (
    <strong>{[text(item.namespace), name].filter(Boolean).join(" / ")}</strong>
  );
}
function Body({ item: i }: { item: Activity }) {
  switch (i.type) {
    case "localHistory":
      return <LocalActivity item={i} />;
    case "userMessage":
      return <Content value={i.content} user />;
    case "agentMessage":
      return <MarkdownContent>{text(i.text)}</MarkdownContent>;
    case "subAgentActivity":
      return <AgentActivity item={i} />;
    case "reasoning":
      return <pre>{[i.summary, i.content].flat().map(text).join("\n")}</pre>;
    case "plan":
      return <pre>{text(i.text)}</pre>;

    case "functionCallOutput":
      return (
        <>
          <ToolName item={i} />
          <Output item={i} />
        </>
      );
    default:
      return <Tool item={i} />;
  }
}
function Output({ item: i }: { item: Activity }) {
  if (["exec_command", "shell", "shell_command"].includes(text(i.name)))
    return <pre>{text(i.output) || pretty(i.output)}</pre>;
  if (typeof i.output === "string")
    return <MarkdownContent>{i.output}</MarkdownContent>;
  return <Content value={i.output} />;
}
function Tool({ item: i }: { item: Activity }) {
  switch (i.type) {
    case "mcpToolCall":
      return (
        <>
          <strong>
            {text(i.server)} / {text(i.tool)}
          </strong>
          <pre>{pretty(i.arguments)}</pre>
          <McpResult item={i} />
        </>
      );
    case "dynamicToolCall":
      return (
        <>
          <ToolName item={i} />
          <pre>{pretty(i.arguments)}</pre>
          <Content value={i.contentItems} />
        </>
      );

    default:
      return <LocalChange item={i} />;
  }
}
function LocalChange({ item: i }: { item: Activity }) {
  switch (i.type) {
    case "commandExecution":
      return (
        <>
          <pre className="history-command">{text(i.command)}</pre>
          <small>
            {text(i.cwd)} · 退出码 {fieldValue(i.exitCode)}
          </small>
          {i.aggregatedOutput === null && <small>未记录输出</small>}
          <pre>
            {i.aggregatedOutput == null
              ? fieldValue(i.aggregatedOutput)
              : text(i.aggregatedOutput)}
          </pre>
        </>
      );
    case "fileChange":
      return (
        <>
          {Array.isArray(i.changes) &&
            i.changes.map((c, k) => (
              <div key={k}>
                <b>{text(c?.path)}</b>
                <pre>{text(c?.diff) || pretty(c)}</pre>
              </div>
            ))}
        </>
      );

    default:
      return <RecordedActivity item={i} />;
  }
}
export function ActivityCard({
  item,
  timed,
  matched,
  jump,
}: {
  item: Activity;
  timed: Activity;
  matched?: LocalRecord[];
  jump: () => void;
}) {
  const [raw, setRaw] = useState(false);
  const [copy, setCopy] = useState("复制 JSON");
  const ms = duration(timed);
  const original = item.type === "localHistory" ? item.raw : item;
  async function copyItem() {
    try {
      await navigator.clipboard.writeText(pretty(original));
      setCopy("已复制");
    } catch {
      setCopy("复制失败");
    }
  }
  return (
    <article className="history-card" data-kind={item.type}>
      <header>
        <strong>{label(item)}</strong>
        {text(item.status)}
        {ms != null && <span>{ms} ms</span>}
        <button onClick={jump}>在树中查看</button>
      </header>
      <Body item={item} />
      {item.type !== "localHistory" && <ActivityFields item={timed} />}
      <LocalRecords rows={matched} />
      {!item.localEnd && (
        <footer>
          <button aria-expanded={raw} onClick={() => setRaw(!raw)}>
            {item.type === "localHistory" ? "原始 JSON" : "协议 JSON"}
          </button>
          <button onClick={copyItem}>{copy}</button>
          <code>{item.id}</code>
        </footer>
      )}
      {raw && <pre>{pretty(original)}</pre>}
    </article>
  );
}

function McpResult({ item }: { item: Activity }) {
  const content = property(item.result, "content");
  const structured = property(item.result, "structuredContent");
  return (
    <>
      {item.error != null && <pre>工具错误 · {pretty(item.error)}</pre>}
      {item.result != null && <Content value={content ?? item.result} />}
      {structured != null && (
        <>
          <strong>结构化结果</strong>
          <pre>{pretty(structured)}</pre>
        </>
      )}
    </>
  );
}

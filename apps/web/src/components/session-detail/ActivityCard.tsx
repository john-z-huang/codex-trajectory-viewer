import { ActivityFields } from "./ActivityFields.tsx";
import { fieldValue } from "./ProtocolFields.tsx";
import { useState } from "react";
import type { Activity } from "../../types/api.ts";
import { duration, label, pretty, text } from "../../lib/history.ts";
import { AgentActivity } from "../AgentActivity.tsx";
import MarkdownContent from "../MarkdownContent.tsx";

function Content({ value }: { value: unknown }) {
  if (value == null || (Array.isArray(value) && !value.length))
    return <pre>{fieldValue(value)}</pre>;
  if (!Array.isArray(value)) return <pre>{pretty(value)}</pre>;
  return (
    <>
      {value.map((part, index) =>
        ["text", "input_text", "inputText"].includes(part?.type) &&
        typeof part.text === "string" ? (
          <MarkdownContent key={index}>{part.text}</MarkdownContent>
        ) : (
          <pre key={index}>{pretty(part)}</pre>
        ),
      )}
    </>
  );
}
function Body({ item: i }: { item: Activity }) {
  switch (i.type) {
    case "userMessage":
      return <Content value={i.content} />;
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
          <strong>{text(i.name)}</strong>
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
          <Content
            value={
              i.result && typeof i.result === "object" && "content" in i.result
                ? i.result.content
                : (i.error ?? i.result)
            }
          />
        </>
      );
    case "dynamicToolCall":
      return (
        <>
          <strong>{text(i.tool)}</strong>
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
      return <pre>{pretty(i)}</pre>;
  }
}
export function ActivityCard({
  item,
  timed,
  jump,
}: {
  item: Activity;
  timed: Activity;
  jump: () => void;
}) {
  const [raw, setRaw] = useState(false);
  const [copy, setCopy] = useState("复制 JSON");
  const ms = duration(timed);
  async function copyItem() {
    try {
      await navigator.clipboard.writeText(pretty(item));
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
      <ActivityFields item={timed} />
      <footer>
        <button aria-expanded={raw} onClick={() => setRaw(!raw)}>
          协议 JSON
        </button>
        <button onClick={copyItem}>{copy}</button>
        <code>{item.id}</code>
      </footer>
      {raw && <pre>{pretty(item)}</pre>}
    </article>
  );
}

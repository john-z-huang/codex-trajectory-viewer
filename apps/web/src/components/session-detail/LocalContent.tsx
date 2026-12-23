import { InjectedCatalog } from "./InjectedCatalog.tsx";
import { catalogPart, injectedRole } from "../../lib/injected-catalog.ts";
import { Usage } from "./LocalUsage.tsx";
import { isRecord } from "../../lib/json-fields.ts";
import {
  structured,
  stringValue,
  type Fields,
} from "../../lib/local-presentation.ts";
import {
  Disclosure,
  LocalFields,
  Value,
  useSearchMatch,
} from "./LocalFields.tsx";
import MarkdownContent from "../MarkdownContent.tsx";
import { Content } from "./MessageParts.tsx";

const tags = new Map(
  Object.entries({
    skills_instructions: "技能说明",
    command_sessions: "命令会话",
    multi_agent_role: "代理角色",
    multi_agent_mode: "多代理模式",
    environment_context: "环境上下文",
    world_state: "世界状态",
    permissions_instructions: "权限说明",
    developer_instructions: "开发者指令",
    INSTRUCTIONS: "项目指令",
  }),
);
function Plain({ value }: { value: string }) {
  const match = value.trim().match(/^<([\w-]+)>\s*([\s\S]*?)\s*<\/\1>$/);
  const tag = match && tags.get(match[1]);
  if (tag && match)
    return (
      <div className="local-section">
        <b>{tag}</b>
        <pre>{match[2]}</pre>
      </div>
    );
  return <pre>{value}</pre>;
}
function ResultText({ body }: { body: string }) {
  const parsed = structured(body);
  if (typeof parsed !== "string") return <Value value={parsed} />;
  const lines = body.trim().split("\n");
  if (lines.length > 1 && lines.every((line) => /^\s*[[{]/.test(line))) {
    const rows = lines.map(structured);
    if (rows.every((row) => typeof row !== "string"))
      return <Value value={rows} />;
  }
  return <pre>{body}</pre>;
}
function Part({ part, role }: { part: unknown; role: string }) {
  const body = isRecord(part) ? part.text : part;
  if (typeof body !== "string") return <Value value={part} />;
  if (role === "user")
    return <Content value={[{ type: "text", text: body }]} user />;
  if (role === "assistant") return <MarkdownContent>{body}</MarkdownContent>;
  if (role === "result") return <ResultText body={body} />;
  const catalog = injectedRole(role) ? catalogPart(body) : undefined;
  if (catalog) return <InjectedCatalog catalog={catalog} raw={body} />;
  return <Plain value={body} />;
}
function Parts({ value, role }: { value: unknown; role: string }) {
  const parts = Array.isArray(value) ? value : [value];
  if (!parts.length || value === "") return <small>内容为空</small>;
  return (
    <>
      {parts.map((part, i) => (
        <Part key={i} part={part} role={role} />
      ))}
    </>
  );
}
function Message({ data }: { data: Fields }) {
  const role = stringValue(data.role);
  return (
    <div className="local-section">
      <div className="local-tags">
        <b>{role || "消息"}</b>
        {injectedRole(role) && <span>注入指令 · 注入方未知</span>}
      </div>
      <Parts
        role={role}
        value={data.content ?? data.message ?? data.text ?? "未记录正文"}
      />
    </div>
  );
}
function ToolInput({ value }: { value: unknown }) {
  const parsed = structured(value);
  if (typeof parsed === "string")
    return <pre className="history-command">{parsed}</pre>;
  if (isRecord(parsed) && typeof parsed.cmd === "string") {
    const { cmd, ...rest } = parsed;
    return (
      <>
        <pre className="history-command">{cmd}</pre>
        <LocalFields data={rest} />
      </>
    );
  }
  return <Value value={parsed} />;
}
function ToolList({ tools }: { tools: unknown[] }) {
  const [first, ...rest] = tools;
  if (!tools.length) return <span>空列表</span>;
  return (
    <>
      <Value value={first} />
      {!!rest.length && (
        <Disclosure title={"其余 " + rest.length + " 项工具"}>
          <Value value={rest} />
        </Disclosure>
      )}
    </>
  );
}
function ToolTags({ data }: { data: Fields }) {
  const { name, namespace, status, call_id } = data;
  return (
    <div className="local-tags">
      {!!name && (
        <b>{[namespace, name].map(stringValue).filter(Boolean).join(" / ")}</b>
      )}
      {!!status && <span>{stringValue(status)}</span>}
      {!!call_id && <code>调用 ID · {stringValue(call_id)}</code>}
    </div>
  );
}
function Tool({ data }: { data: Fields }) {
  const {
    name,
    namespace,
    call_id,
    status,
    arguments: args,
    input,
    output,
    tools,
    query,
    ...extra
  } = data;
  return (
    <div className="local-section">
      <ToolTags data={{ name, namespace, status, call_id }} />
      {query !== undefined && <LocalFields data={{ query }} />}
      {args !== undefined && (
        <>
          <b>调用参数</b>
          <ToolInput value={args} />
        </>
      )}
      {input !== undefined && (
        <>
          <b>工具输入</b>
          <ToolInput value={input} />
        </>
      )}
      {output !== undefined && (
        <>
          <b>工具结果</b>
          <Parts role="result" value={output} />
        </>
      )}
      {Array.isArray(tools) && (
        <>
          <b>工具列表 · {tools.length} 项</b>
          <ToolList tools={tools} />
        </>
      )}
      <LocalFields data={extra} />
    </div>
  );
}
function snapshotTitle(full: boolean) {
  return full ? "完整快照" : "增量更新";
}
function toolStatus(full: unknown, value: unknown) {
  if (full === false) return value === null ? "移除" : "新增或更新";
  return full === true ? "快照" : "工具";
}
function WorldTools({ tools, full }: { tools: Fields; full: unknown }) {
  const match = useSearchMatch(tools);
  const entries = Object.entries(tools);
  return (
    <Disclosure match={match} title={"工具 · " + entries.length + " 项"}>
      {entries.map(([name, value]) => (
        <div key={name}>
          <b>
            {toolStatus(full, value)} · {name}
          </b>
          {value !== null && <Value value={value} />}
        </div>
      ))}
    </Disclosure>
  );
}
function World({ data }: { data: Fields }) {
  const { full, state, ...rest } = data;
  return (
    <div className="local-section">
      <b>{typeof full === "boolean" ? snapshotTitle(full) : "状态记录"}</b>
      {isRecord(state) && isRecord(state.tools) ? (
        <>
          <LocalFields
            data={Object.fromEntries(
              Object.entries(state).filter(([key]) => key !== "tools"),
            )}
          />
          <WorldTools tools={state.tools} full={full} />
        </>
      ) : (
        <Value value={state} />
      )}
      <LocalFields data={rest} />
    </div>
  );
}
function Reasoning({ data }: { data: Fields }) {
  const { summary, content, ...rest } = data;
  const visible = Array.isArray(summary) ? summary.length > 0 : !!summary;
  return (
    <div className="local-section">
      {visible && (
        <>
          <b>推理摘要</b>
          <Parts role="summary" value={summary} />
        </>
      )}
      {content != null && <Parts role="reasoning" value={content} />}
      {!visible && content == null && <small>未记录可见的推理正文</small>}
      <LocalFields data={rest} />
    </div>
  );
}
function State({ data }: { data: Fields }) {
  const {
    thread_settings,
    base_instructions,
    last_agent_message,
    message,
    ...rest
  } = data;
  return (
    <div className="local-section">
      {message != null && <Value value={message} />}
      {thread_settings != null && <Value value={thread_settings} />}
      {base_instructions != null && (
        <Disclosure title="基础指令">
          <Value
            value={
              isRecord(base_instructions)
                ? (base_instructions.text ?? base_instructions)
                : base_instructions
            }
          />
        </Disclosure>
      )}
      <LocalFields data={rest} />
      {last_agent_message != null && (
        <Disclosure title="最终回复">
          <Value value={last_agent_message} />
        </Disclosure>
      )}
    </div>
  );
}
const toolTypes = new Set([
  "function_call",
  "function_call_output",
  "custom_tool_call",
  "custom_tool_call_output",
  "tool_search_call",
  "tool_search_output",
  "additional_tools",
  "local_shell_call",
]);
export function LocalContent({ event, data }: { event: string; data: Fields }) {
  if (event === "reasoning") return <Reasoning data={data} />;
  if (event === "message") return <Message data={data} />;
  if (toolTypes.has(event)) return <Tool data={data} />;
  if (event === "world_state") return <World data={data} />;
  if (event === "token_count" || event === "token_usage_record")
    return <Usage data={data} />;
  return <State data={data} />;
}

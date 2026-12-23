import { catalogCounts, injectedRole } from "./injected-catalog.ts";
import { isCatalogSearch } from "./local-presentation.ts";
import { splitSetupBlocks } from "@codex-trajectory/session-preview/source";
import type { Activity, HistoryTurn } from "../types/api.ts";
import { labels } from "./history.ts";
import { isRecord, property } from "./json-fields.ts";

export const inputKinds = {
  text: "文本",
  image: "图片",
  localImage: "本地图片",
  audio: "音频",
  localAudio: "本地音频",
  skill: "技能引用",
  mention: "提及",
};
export const outputKinds = {
  input_text: "文本",
  input_image: "图片",
  input_audio: "音频",
  encrypted_content: "加密内容",
};
export const dynamicKinds = {
  inputText: "文本",
  inputImage: "图片",
  inputAudio: "音频",
};
export const notificationTypes = [
  "additional_tools",
  "message",
  "agent_message",
  "reasoning",
  "local_shell_call",
  "function_call",
  "tool_search_call",
  "function_call_output",
  "custom_tool_call",
  "custom_tool_call_output",
  "tool_search_output",
  "web_search_call",
  "image_generation_call",
  "compaction",
  "configuration_update",
  "compaction_trigger",
  "context_compaction",
  "other",
];
type Source = "official" | "focus" | "local" | "nested";
function group(
  title: string,
  names: Record<string, string>,
  source: Source = "official",
) {
  const counts = new Map(Object.keys(names).map((type) => [type, 0]));
  function add(type: unknown) {
    if (typeof type === "string") counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  function parts(value: unknown) {
    if (Array.isArray(value))
      for (const part of value) add(property(part, "type"));
  }
  return {
    title,
    counts,
    names,
    add,
    parts,
    source,
    related: new Map<string, string>(),
  };
}
export const contextTags = new Set([
  "environment_context",
  "world_state",
  "in-app-browser-context",
  "external_codex_apps_open_page",
]);
const queries = new Map([
  ["skills/list", "skills"],
  ["mcpServerStatus/list", "mcp"],
  ["list_mcp_resources", "mcp"],
  ["list_mcp_resource_templates", "mcp"],
  ["resources/list", "mcp"],
  ["resources/templates/list", "mcp"],
  ["tools/list", "mcp"],
]);
function contextEvidence(item: Activity, add: (kind: unknown) => void) {
  if (Array.isArray(item.content)) {
    for (const part of item.content) {
      if (part?.type !== "text" || typeof part.text !== "string") continue;
      for (const block of splitSetupBlocks(part.text).blocks)
        add(contextTags.has(block.tag) ? "world" : "instructions");
    }
  }
}
function evidence(item: Activity, add: (kind: unknown) => void) {
  if (item.type === "hookPrompt") add("instructions");
  if (item.type === "userMessage") contextEvidence(item, add);
  if (item.type === "functionCallOutput") add(queries.get(String(item.name)));
  if (item.type === "dynamicToolCall" || item.type === "mcpToolCall")
    add(queries.get(String(item.tool)));
}
function completed(item: Activity) {
  if (item.event !== "item_completed") return;
  const value = property(property(item.raw, "payload"), "item");
  return isRecord(value) ? value : undefined;
}
function nestedEvidence(item: Activity, add: (key: unknown) => void) {
  const inner = completed(item);
  if (!inner) return;
  const kind = strValue(inner.type).replaceAll("_", "").toLowerCase();
  if (kind === "mcptoolcall" || kind === "dynamictoolcall")
    add(queries.get(strValue(inner.tool)));
  if (kind === "functioncalloutput" || kind === "functioncall")
    add(queries.get(strValue(inner.name)));
  if (kind === "hookprompt") add("instructions");
  if (kind === "usermessage" && Array.isArray(inner.content))
    contextEvidence({ ...item, content: inner.content }, add);
}
function catalogEvidence(
  payload: Record<string, unknown>,
  add: (key: unknown) => void,
) {
  const counts = catalogCounts(payload);
  if (counts.skills) add("skillCatalog");
  if (counts.mcp) add("mcpCatalog");
}
function localContext(
  item: Activity,
  payload: Record<string, unknown>,
  add: (key: unknown) => void,
) {
  const injected = injectedRole(payload.role);
  if (injected || payload.base_instructions || payload.developer_instructions)
    add("instructions");
  if (item.event === "message" && injected) catalogEvidence(payload, add);
  if (Array.isArray(payload.content))
    contextEvidence(
      {
        type: "userMessage",
        id: item.id,
        content: payload.content.map((part) => ({
          type: "text",
          text: property(part, "text"),
        })),
      },
      (key) => {
        if (!injected || key !== "instructions") add(key);
      },
    );
}
function localEvidence(item: Activity, add: (key: unknown) => void) {
  const payload = property(item.raw, "payload");
  if (!isRecord(payload)) return;
  localContext(item, payload, add);
  if (isCatalogSearch(item)) add("catalogSearch");
  if (
    item.recordType === "turn_context" ||
    item.event === "configuration_update" ||
    item.event === "world_state"
  )
    add("world");
  if (item.event === "item_completed") nestedEvidence(item, add);
  else add(queryEvidence(item, payload));
}
const namedCalls = new Set([
  "function_call",
  "function_call_output",
  "custom_tool_call",
  "custom_tool_call_output",
  "tool_search_call",
  "tool_search_output",
  "mcp_tool_call",
  "mcp_tool_call_begin",
  "mcp_tool_call_end",
]);
function queryEvidence(item: Activity, payload: Record<string, unknown>) {
  const method = queries.get(strValue(payload.method));
  if (method || !namedCalls.has(strValue(item.event))) return method;
  return (
    queries.get(strValue(payload.name)) ?? queries.get(strValue(payload.tool))
  );
}
const strValue = (v: unknown) => (typeof v === "string" ? v : "");
// 同一条目可能有多个原始投影。保留单份记录内的重复块，跨投影不重复计数。
function projectedEvidence(
  item: Activity,
  rows: Activity[],
  add: (key: unknown) => void,
) {
  const totals = new Map<string, number>();
  function collect(record: Activity, scan: typeof evidence) {
    const counts = new Map<string, number>();
    scan(record, (key) => {
      if (typeof key === "string") counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    for (const [key, n] of counts)
      totals.set(key, Math.max(n, totals.get(key) ?? 0));
  }
  collect(item, evidence);
  for (const row of rows) collect(row, localEvidence);
  for (const [key, n] of totals) for (let i = 0; i < n; i++) add(key);
}
const relatedKinds = new Map([
  ["agentmessage", "agent_message"],
  ["commandexecution", "local_shell_call"],
  ["contextcompaction", "context_compaction"],
  ["usermessage", "message"],
  ["reasoning", "reasoning"],
]);
function relatedRecords(
  local: ReturnType<typeof group>,
  nested: ReturnType<typeof group>,
) {
  for (const [kind, n] of nested.counts) {
    const raw = relatedKinds.get(kind.replaceAll("_", "").toLowerCase());
    if (raw) local.related.set(raw, "相关完成条目 · " + kind + " " + n + " 项");
  }
  const compacted = local.counts.get("compacted");
  if (compacted)
    local.related.set(
      "compaction",
      "相关记录 · compacted " + compacted + " 项",
    );
}
function localIndex() {
  const local = group(
    "本地补充条目",
    Object.fromEntries(notificationTypes.map((name) => [name, name])),
    "local",
  );
  const nested = group("完成事件中的条目", {}, "nested");
  const indexRecord = (item: Activity) => {
    local.add(item.event);
    nested.add(completed(item)?.type);
  };
  return { local, nested, indexRecord };
}
export function dialogueTypes(turns: HistoryTurn[], session: Activity[] = []) {
  const { local, nested, indexRecord } = localIndex();
  const focus = group(
    "重点内容",
    {
      instructions: "指令与钩子",
      skillCatalog: "Skills 注入清单",
      mcpCatalog: "MCP 服务注入清单",
      skills: "Skills 查询",
      catalogSearch: "原生工具目录检索",
      mcp: "MCP 服务与资源发现",
      world: "环境与世界状态",
    },
    "focus",
  );
  function record(item: Activity) {
    indexRecord(item);
    localEvidence(item, focus.add);
  }
  session.forEach(record);
  const items = group("历史条目", labels);
  const inputs = group("用户消息内容", inputKinds);
  const outputs = group("函数输出", { ...outputKinds, string: "字符串" });
  const dynamic = group("动态工具输出", dynamicKinds);
  function count(item: Activity, rows: Activity[]) {
    if (item.type === "localHistory") {
      record(item);
      return;
    }
    items.add(item.type);
    if (Array.isArray(rows) && rows.length)
      projectedEvidence(item, rows, focus.add);
    else evidence(item, focus.add);
    if (item.type === "userMessage") inputs.parts(item.content);
    if (item.type === "dynamicToolCall") dynamic.parts(item.contentItems);
    if (item.type !== "functionCallOutput") return;
    if (typeof item.output === "string") outputs.add("string");
    else outputs.parts(item.output);
  }
  for (const turn of turns) {
    for (const item of turn.items)
      count(item, turn.matchedRecords?.[item.id] ?? []);
    for (const rows of Object.values(turn.matchedRecords ?? {}))
      for (const row of rows) indexRecord(row);
  }
  relatedRecords(local, nested);
  return { groups: [items, inputs, outputs, dynamic], focus, local, nested };
}

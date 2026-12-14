import { isPresent, property } from "../json-fields.ts";
import type {
  ContentPart,
  ProjectionField,
  SqliteProjection,
} from "../../types/timeline.ts";
import { pushField, ownValue, statusText } from "./fields.ts";
import { ITEM_LABELS } from "./catalog.ts";
import { itemContent } from "./item-content.ts";
import { projectSubAgentActivity } from "./subagent-activity.ts";
function parseItemPayload(row: unknown): {
  payload: object | null;
  error: string;
} {
  const source = property(row, "item_json");
  if (source && typeof source === "object")
    return { payload: source, error: "" };
  if (typeof source !== "string" || source.length === 0) {
    return { payload: null, error: "item_json 缺失或不是文本" };
  }
  try {
    const payload: unknown = JSON.parse(source);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return { payload: null, error: "item_json 不是对象" };
    }
    return { payload: payload, error: "" };
  } catch {
    return { payload: null, error: "item_json JSON 格式损坏" };
  }
}
export function itemType(row: unknown, payload: object | null): string {
  const type = property(payload, "type");
  if (typeof type === "string" && type) return type;
  const fallback = property(row, "item_type");
  return typeof fallback === "string" && fallback ? fallback : "unknown";
}
export function sqliteItemType(row: unknown): string {
  return itemType(row, parseItemPayload(row).payload);
}
const ASSISTANT_ITEMS = ["agentMessage", "reasoning"];
const TOOL_ITEMS = [
  "commandExecution",
  "fileChange",
  "mcpToolCall",
  "dynamicToolCall",
  "functionCallOutput",
];
function itemActor(type: string): string {
  if (type === "userMessage") return "用户";
  if (type === "subAgentActivity") return "子代理";
  if (ASSISTANT_ITEMS.includes(type)) return "助手";
  if (TOOL_ITEMS.includes(type)) return "工具";
  return "SQLite 项目";
}
export function itemKind(type: string): string {
  if (type === "userMessage") return "user";
  if (ASSISTANT_ITEMS.includes(type)) return "assistant";
  if (TOOL_ITEMS.includes(type)) return "tool-result";
  return "event";
}
function itemFields(row: unknown, type: string): ProjectionField[] {
  const fields: ProjectionField[] = [];
  pushField(fields, property(row, "item_type") ?? type, { label: "类型" });
  pushField(fields, property(row, "thread_id"), { label: "thread_id" });
  pushField(fields, property(row, "turn_id"), { label: "turn_id" });
  pushField(fields, property(row, "item_id"), { label: "item_id" });
  pushField(fields, property(row, "rollout_ordinal"), { label: "顺序" });
  pushField(fields, property(row, "created_at_ms"), {
    label: "创建时间",
    key: "created_at_ms",
  });
  pushField(fields, property(row, "started_at_ms"), {
    label: "开始时间",
    key: "started_at_ms",
  });
  pushField(fields, property(row, "completed_at_ms"), {
    label: "结束时间",
    key: "completed_at_ms",
  });

  return fields;
}
function itemTitle(type: string) {
  return (
    ownValue(ITEM_LABELS, type) ??
    (type === "unknown" ? "未知 SQLite 项目" : `未知类型：${type}`)
  );
}
export function itemProjection(row: unknown): SqliteProjection {
  const { payload, error } = parseItemPayload(row);
  const type = itemType(row, payload);
  if (!error && type === "subAgentActivity") {
    const { activity, blocks } = projectSubAgentActivity(payload);
    return {
      title: itemTitle(type),
      actor: itemActor(type),
      status: "",
      fields: [],
      blocks,
      warning: "",
      subagentActivity: activity,
    };
  }
  const fields = itemFields(row, type);
  const blocks: (ContentPart | null)[] = error
    ? [{ label: "内容状态", kind: "plain", text: `${error}；原始行仍可查看。` }]
    : itemContent(type, payload, fields);
  return {
    title: itemTitle(type),
    actor: itemActor(type),
    status:
      statusText(property(payload, "status")) ||
      statusText(property(payload, "phase")),
    fields,
    blocks: blocks.filter(isPresent),
    warning: error,
  };
}

// Adapted from T3 Code ed917ee4b86d, client-runtime/work-log/{presentation,commandLabel}
// and MessagesTimeline.logic (MIT, see public/third-party/t3code-LICENSE.txt).
import { isRecord } from "../json-fields.ts";
import { distinct } from "../trajectory/lifecycle.ts";
import { commandActivity } from "../trajectory/commands.ts";
import type { TaskNode } from "./types.ts";

const verbs = {
  command: "执行命令",
  edit: "修改文件",
  read: "读取文件",
  search: "搜索",
  plan: "更新计划",
  tool: "调用工具",
  hook: "运行钩子",
  thought: "思考",
  progress: "进度更新",
  notice: "记录",
  agent: "子代理",
};

export type Action = keyof typeof verbs;
export interface WorkEntry {
  node: TaskNode;
  action: Action;
  label: string;
  plan?: { step: string; status: string }[];
  files?: string[];
}

function parse(value?: string): unknown {
  if (!value) return;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function field(input: unknown, ...keys: string[]) {
  if (!isRecord(input)) return;
  for (const key of keys) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value;
  }
}

function visibleControls(text: string) {
  return text.replace(/\p{Cc}/gu, (char) => {
    const code = char.charCodeAt(0);
    if (code === 127) return "␡";
    if (code < 32 && !"\t\n\r".includes(char))
      return String.fromCharCode(0x2400 + code);
    return char;
  });
}

// Only unwrap a complete, unambiguous shell wrapper. Never evaluate shell text.
function commandLabel(command: string) {
  const argv = parse(command);
  if (Array.isArray(argv) && argv.every((part) => typeof part === "string")) {
    if (
      argv.length === 3 &&
      /(^|\/)(ba|z)?sh$/.test(argv[0]) &&
      /^-l?c$/.test(argv[1])
    )
      return visibleControls(argv[2]);
    return visibleControls(argv.join(" "));
  }
  const match =
    /^(?:\/[\w/-]+\/)?(?:ba|z)?sh\s+-l?c\s+(?:'([^']*)'|"([^"\\]*)")$/.exec(
      command.trim(),
    );
  return visibleControls(match?.[1] ?? match?.[2] ?? command);
}

function relativePath(path: string, cwd?: string | null) {
  if (!cwd) return path;
  const prefix = cwd.endsWith("/") ? cwd : cwd + "/";
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

function changedFiles(raw?: string, args?: unknown) {
  const changes = raw ? parse(raw) : (field(args, "patch", "input") ?? args);
  if (Array.isArray(changes))
    return changes
      .map((item) => field(item, "path", "filePath"))
      .filter((p): p is string => !!p);
  if (isRecord(changes)) return raw ? Object.keys(changes) : [];
  if (typeof changes !== "string") return [];
  return [
    ...changes.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm),
  ].map((m) => m[1]);
}

function editEntry(
  node: TaskNode,
  args: unknown,
  cwd?: string | null,
): WorkEntry {
  const changes = node.events.find((e) => e.facts.changes)?.facts.changes;
  const paths = changedFiles(changes, args).map((path) =>
    relativePath(path, cwd),
  );
  const files = [...new Set(paths)];
  const rest = files.length > 1 ? " 等 " + files.length + " 个文件" : "";
  return { node, action: "edit", label: (files[0] ?? "") + rest, files };
}

function commandArgument(args: unknown) {
  if (isRecord(args) && Array.isArray(args.command))
    return JSON.stringify(args.command);
  return field(args, "cmd", "command");
}

function commandTool(node: TaskNode, name: string) {
  return (
    (node.activity && commandActivity(node.activity)) ||
    /(^|\.)(exec_command|shell|shell_command)$/.test(name)
  );
}

function isEdit(node: TaskNode, name: string) {
  return node.activity?.kind === "file" || /(^|\.)apply_patch$/.test(name);
}
function toolLabel(node: TaskNode, cwd?: string | null): WorkEntry {
  const facts = node.events.map((e) => e.facts);
  const name = facts.find((f) => f.name)?.name ?? node.title;
  const raw = facts.find((f) => f.arguments)?.arguments;
  const args = parse(raw);
  const command =
    facts.find((f) => f.command)?.command ?? commandArgument(args);
  if (isEdit(node, name)) return editEntry(node, args, cwd);
  if (command && commandTool(node, name))
    return { node, action: "command", label: commandLabel(command) };
  return namedTool({ node, name, args }, cwd);
}

const planLabels = new Map([
  ["pending", "待办"],
  ["in_progress", "进行中"],
  ["completed", "已完成"],
]);

function planEntry(node: TaskNode, args: unknown): WorkEntry {
  const action = "plan";
  const label = field(args, "explanation") ?? "更新计划";
  if (!isRecord(args) || !Array.isArray(args.plan))
    return { node, action, label };
  const plan = args.plan.flatMap((item) => {
    const step = field(item, "step");
    const status = field(item, "status") ?? "状态未记录";
    return step ? [{ step, status: planLabels.get(status) ?? status }] : [];
  });
  if (!plan.length || plan.length !== args.plan.length)
    return { node, action, label };
  const done = plan.filter((item) => item.status === "已完成").length;
  return {
    node,
    action,
    label: label + " · 已完成 " + done + "/" + plan.length,
    plan,
  };
}

function namedTool(
  { node, name, args }: { node: TaskNode; name: string; args: unknown },
  cwd?: string | null,
): WorkEntry {
  const key = name.toLowerCase().split(/__|\./).at(-1);
  const path = field(args, "path", "file_path", "filePath", "absolute_path");
  if (key === "update_plan") return planEntry(node, args);
  if (key === "web_search_call")
    return {
      node,
      action: "search",
      label: node.events[0].facts.searchQuery ?? "网页搜索",
    };
  if (path && /^(read|read_file|view_image|open_file)$/.test(key ?? ""))
    return { node, action: "read", label: relativePath(path, cwd) };
  if (
    /^(grep|glob|search|file_search|web_search|search_query|code_search)$/.test(
      key ?? "",
    )
  )
    return {
      node,
      action: "search",
      label: field(args, "query", "pattern", "q", "globPattern") ?? name,
    };
  return { node, action: "tool", label: name };
}

function agentLabel(node: TaskNode) {
  const field = (key: "agentPath" | "model" | "reasoningEffort") =>
    distinct(node.events.map((e) => e.facts.delegation?.[key])).join(" / ");
  return [
    "子代理",
    field("agentPath"),
    field("model"),
    field("reasoningEffort"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function workEntry(node: TaskNode, cwd?: string | null): WorkEntry {
  switch (node.kind) {
    case "tool":
      return toolLabel(node, cwd);
    case "reasoning":
      return { node, action: "thought", label: node.title };
    case "activity":
      return { node, action: "agent", label: agentLabel(node) };
    case "answer":
      return { node, action: "progress", label: node.preview };
    default:
      return {
        node,
        action: node.activity?.kind === "hook" ? "hook" : "notice",
        label: node.title,
      };
  }
}

function priority(action: Action) {
  if (action === "command" || action === "edit") return 0;
  return action === "tool" || action === "hook" ? 2 : 1;
}

// Count logical calls, not the individual begin/end events or source projections.
export function summarizeWork(entries: WorkEntry[]) {
  const groups = new Map<Action, number>();
  for (const { action } of entries) {
    if (action !== "thought" && action !== "progress")
      groups.set(action, (groups.get(action) ?? 0) + 1);
  }
  if (!groups.size)
    return entries.every((e) => e.action === "thought")
      ? "思考过程"
      : "执行过程";
  const actions = [...groups.keys()];
  const selected = [...actions]
    .sort((a, b) => priority(a) - priority(b))
    .slice(0, 2);
  const labels = actions
    .filter((a) => selected.includes(a))
    .map((a) => verbs[a] + " × " + groups.get(a));
  if (actions.length > 2)
    labels.push("另有 " + (actions.length - 2) + " 类操作");
  return labels.join(" · ");
}

export function actionLabel(action: Action) {
  return verbs[action];
}

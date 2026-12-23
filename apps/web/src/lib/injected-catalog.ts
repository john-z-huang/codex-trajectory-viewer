import { isRecord } from "./json-fields.ts";

type Entry = {
  name: string;
  description: string;
  path?: string;
  source: string;
};
export type Catalog = {
  kind: "skills" | "tools";
  entries: Entry[];
  change?: "新增" | "移除";
};

function skillSource(path: string) {
  if (path.includes("/.codex/skills/.system/")) return "Codex 系统";
  if (path.includes("/.codex/plugins/cache/")) return "Codex 插件";
  if (path.includes("/.agents/skills/")) return ".agents";
  if (path.includes("/.codex/skills/")) return ".codex";
  return "其他路径";
}
function parseSkill(line: string, roots: Map<string, string>) {
  const suffix = line.lastIndexOf(" (file: ");
  if (suffix < 0 || !line.endsWith(")")) return;
  const header = line.slice(0, suffix).match(/^- (\S+):(?:\s+(.*))?$/);
  if (!header) return;
  const path = line
    .slice(suffix + 8, -1)
    .replace(/^r\d+(?=\/)/, (alias) => roots.get(alias) ?? alias);
  if (path)
    return {
      name: header[1],
      description: header[2] ?? "",
      path,
      source: skillSource(path),
    };
}
function skillList(body: string) {
  const roots = new Map<string, string>();
  const entries: Entry[] = [];
  let section = "";
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("#")) {
      section = line.trim();
      continue;
    }
    if (section === "### Skill roots") {
      const root = line.match(/^- `(r\d+)`\s*=\s*`([^`]+)`\s*$/);
      if (root) roots.set(root[1], root[2]);
    }
    if (section !== "### Available skills") continue;
    const skill = parseSkill(line.trimEnd(), roots);
    if (skill) entries.push(skill);
  }
  return entries;
}
function toolList(body: string) {
  const entries: Entry[] = [];
  const lines = body.trim().split(/\r?\n/);
  if (
    !/^(?:Deferred|(?:Added|Removed) deferred) tool namespaces:$/.test(
      lines[0].trim(),
    )
  )
    return entries;
  for (const line of lines.slice(1)) {
    const tool = line.match(/^- ([\w.-]+)(?::\s*(.*))?\s*$/);
    if (!tool) continue;
    const name = tool[1];
    const source = name.startsWith("mcp__codex_apps__") ? "Codex Apps" : "MCP";
    entries.push({
      name,
      description: tool[2] ?? "",
      source: name.startsWith("mcp__") ? source : "其他工具",
    });
  }
  return entries;
}
export function catalogPart(value: string): Catalog | undefined {
  const match = value
    .trim()
    .match(/^<(skills_instructions|tools)>([\s\S]*?)<\/\1>$/);
  if (!match) return;
  const kind = match[1] === "tools" ? "tools" : "skills";
  const entries = kind === "skills" ? skillList(match[2]) : toolList(match[2]);
  if (!entries.length) return;
  const header = match[2].trimStart();
  if (kind === "tools") {
    if (header.startsWith("Added ")) return { kind, entries, change: "新增" };
    if (header.startsWith("Removed ")) return { kind, entries, change: "移除" };
  }
  return { kind, entries };
}
export function injectedRole(role: unknown) {
  return role === "developer" || role === "system";
}
function readPart(part: unknown) {
  const body = isRecord(part) ? part.text : part;
  return typeof body === "string" ? catalogPart(body) : undefined;
}
const parsed = new WeakMap<
  Record<string, unknown>,
  ReturnType<typeof parseCounts>
>();
export function catalogCounts(data: Record<string, unknown>) {
  let result = parsed.get(data);
  if (!result) {
    result = parseCounts(data);
    parsed.set(data, result);
  }
  return result;
}
function parseCounts(data: Record<string, unknown>) {
  const counts = { skills: 0, mcp: 0, other: 0, preview: [] as string[] };
  if (!injectedRole(data.role)) return counts;
  const content = data.content ?? data.message ?? data.text;
  for (const part of Array.isArray(content) ? content : [content]) {
    const catalog = readPart(part);
    if (!catalog) continue;
    counts.preview.push(
      ...catalog.entries.slice(0, 2).map((entry) => entry.name),
    );
    if (catalog.kind === "skills") counts.skills += catalog.entries.length;
    else {
      const mcp = catalog.entries.filter((entry) =>
        entry.name.startsWith("mcp__"),
      ).length;
      counts.mcp += mcp;
      counts.other += catalog.entries.length - mcp;
    }
  }
  return counts;
}
export function catalogSummary(data: Record<string, unknown>) {
  const { skills, mcp, other } = catalogCounts(data);
  return [
    skills && "Skills " + skills + " 项",
    mcp && "MCP 命名空间 " + mcp + " 个",
    other && "其他工具 " + other + " 个",
  ]
    .filter(Boolean)
    .join(" · ");
}

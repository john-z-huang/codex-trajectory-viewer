import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  previewFromRecord,
  withoutSetupBlocks,
} from "@codex-trajectory/rollout-preview";
import {
  isGuardianSession,
  subagentMetadataFromSession,
} from "../subagents.js";
import { isJsonRecord, type JsonRecord, type Session } from "../types.js";
import type { RolloutFile } from "./files.js";

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
interface HeadRecords {
  metadata: JsonRecord | null;
  metadataLine: number;
  initialMessage: string;
  preview: string;
  firstTimestamp: string | null;
}
function sessionIdentityMetadata(
  metadata: JsonRecord | null,
): Pick<Session, "_agent" | "_guardian" | "parentThreadId"> {
  const guardian = isGuardianSession(metadata);
  const parentThreadId = stringValue(metadata?.parent_thread_id);
  return {
    _agent: subagentMetadataFromSession(metadata),
    _guardian: guardian,
    // 显式父线程关系不依赖角色、昵称或 Guardian 身份。
    ...(parentThreadId?.trim() ? { parentThreadId } : {}),
  };
}

function isMetadata(record: JsonRecord) {
  return record.type === "session_meta" || record.type === "session_meta_entry";
}

function metadataId(value: JsonRecord) {
  return stringValue(value.id)?.trim() || stringValue(value.thread_id)?.trim();
}

function metadataIndex(records: JsonRecord[], filenameId: string | null) {
  let first = -1;
  let identified = -1;
  for (const [index, record] of records.entries()) {
    if (!isMetadata(record) || !isJsonRecord(record.payload)) continue;
    const id = metadataId(record.payload);
    if (id && id === filenameId) return index;
    if (id && identified === -1) identified = index;
    if (first === -1) first = index;
  }
  return identified === -1 ? first : identified;
}

function endsPrompt(record: JsonRecord, hasFallback: boolean) {
  if (isMetadata(record)) return true;
  if (!isJsonRecord(record.payload)) return false;
  const payload = record.payload;
  if (record.type === "response_item") return payload.role === "assistant";
  if (record.type !== "event_msg") return false;
  const key = payload.type ?? Object.keys(payload)[0];
  if (hasFallback && (key === "turn_started" || key === "task_started"))
    return true;
  return [
    "agent_message",
    "task_complete",
    "task_completed",
    "task_aborted",
    "task_interrupted",
    "turn_aborted",
    "turn_interrupted",
    "turn_complete",
    "turn_completed",
  ].includes(stringValue(key) ?? "");
}

function previewText(record: JsonRecord) {
  try {
    const text = previewFromRecord(record);
    return record.type === "event_msg" ? text : withoutSetupBlocks(text);
  } catch {
    // 无法转为文本的内容只影响本条预览。
    return "";
  }
}

function firstPrompt(records: JsonRecord[], start: number) {
  let fallback = "";
  for (let i = start; i < records.length; i++) {
    const record = records[i];
    if (endsPrompt(record, !!fallback)) break;
    const preview = previewText(record);
    if (!preview.trim()) continue;
    if (record.type === "event_msg") return preview;
    fallback ||= preview;
  }
  return fallback;
}

function decodeHeadLines(content: string) {
  const records: JsonRecord[] = [];
  const positions: number[] = [];
  let firstTimestamp: string | null = null;
  for (const [index, line] of content.split(/\r?\n/, 64).entries()) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (!isJsonRecord(parsed)) continue;
      firstTimestamp ??= stringValue(parsed.timestamp) ?? null;
      records.push(parsed);
      positions.push(index + 1);
    } catch {
      /* 损坏行仍保留在详情轨迹中，发现摘要时跳过。 */
    }
  }
  return { records, positions, firstTimestamp };
}

function parseHead(content: string, filenameId: string | null): HeadRecords {
  const { records, positions, firstTimestamp } = decodeHeadLines(content);
  // 分叉可能复制祖先的 session_meta。身份与预览必须来自同一段。
  const index = metadataIndex(records, filenameId);
  const payload = records[index]?.payload;
  const initialMessage = index < 0 ? "" : previewText(records[index]);
  return {
    metadata: isJsonRecord(payload) ? payload : null,
    metadataLine: positions[index] ?? 0,
    initialMessage,
    preview: initialMessage || firstPrompt(records, index + 1),
    firstTimestamp,
  };
}

function sessionFromHead(
  file: RolloutFile,
  resolved: string,
  data: { head: HeadRecords; filenameId: string | null; modifiedAt: string },
): Session {
  const { head, filenameId, modifiedAt } = data;
  const metadata = head.metadata ?? {};
  const basename = path.basename(file.candidate);
  return {
    id: Buffer.from(file.relativePath).toString("base64url"),
    sessionId: metadataId(metadata) || filenameId || basename,
    ...sessionIdentityMetadata(metadata),
    archived: file.archived,
    preview: head.preview || "无用户消息预览",
    cwd: stringValue(metadata.cwd) ?? "",
    timestamp: head.firstTimestamp ?? modifiedAt,
    filename: basename,
    _path: resolved,
    _relativePath: file.relativePath,
    _metadataName: stringValue(metadata.name),
    _metadataTitle: stringValue(metadata.title),
    _initialUserMessage: head.initialMessage,
    ...(metadata.history_base != null && {
      _historyBase: { line: head.metadataLine, value: metadata.history_base },
    }),
  };
}

export async function readDiscoveredSession(
  root: string,
  file: RolloutFile,
): Promise<Session | null> {
  const resolved = await realpath(file.candidate);
  if (!resolved.startsWith(`${root}${path.sep}`)) return null;
  const info = await stat(resolved);
  const stream = createReadStream(resolved, {
    encoding: "utf8",
    start: 0,
    end: 128 * 1024 - 1,
  });
  let content = "";
  for await (const chunk of stream) content += chunk;
  const filenameId = threadFromFilename(path.basename(file.candidate));
  return sessionFromHead(file, resolved, {
    head: parseHead(content, filenameId),
    filenameId,
    modifiedAt: info.mtime.toISOString(),
  });
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
function threadFromFilename(filename: string) {
  const suffix = filename.match(
    /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)\.jsonl$/,
  )?.[1];
  if (!suffix) return null;
  // 回退后的文件名为 <thread UUID>_<rollout UUID>，普通 ID 可以含下划线。
  const parts = suffix.split("_");
  return parts.length === 2 && parts.every((id) => uuid.test(id))
    ? parts[0]
    : suffix;
}

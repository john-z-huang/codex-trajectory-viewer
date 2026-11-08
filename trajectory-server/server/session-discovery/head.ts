import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { previewFromRecord } from "@codex-trajectory/rollout-preview";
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
  matchingMetadata: JsonRecord | null;
  preview: string;
  firstTimestamp: string | null;
}
function sessionIdentityMetadata(
  metadata: JsonRecord | null,
): Pick<Session, "_agent" | "_guardian" | "parentThreadId"> {
  const guardian = isGuardianSession(metadata);
  const parentThreadId = guardian
    ? stringValue(metadata?.parent_thread_id)
    : undefined;
  return {
    _agent: subagentMetadataFromSession(metadata),
    _guardian: guardian,
    // Guardian 的父级关系独立于普通子代理身份保留。
    ...(parentThreadId ? { parentThreadId } : {}),
  };
}

function applyRecord(
  record: JsonRecord,
  state: HeadRecords,
  filenameId: string | null,
) {
  state.firstTimestamp ??= stringValue(record.timestamp) ?? null;
  applyMetadata(record, state, filenameId);
  state.preview ||= String(previewFromRecord(record) || "");
}

function parseHead(content: string, filenameId: string | null): HeadRecords {
  const state: HeadRecords = {
    metadata: null,
    matchingMetadata: null,
    preview: "",
    firstTimestamp: null,
  };
  for (const line of content.split(/\r?\n/).slice(0, 8)) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isJsonRecord(parsed)) applyRecord(parsed, state, filenameId);
    } catch {
      /* 损坏行仍保留在详情轨迹中，发现摘要时跳过。 */
    }
  }
  return state;
}

function sessionFromHead(
  file: RolloutFile,
  resolved: string,
  data: { head: HeadRecords; filenameId: string | null; modifiedAt: string },
): Session {
  const { head, filenameId, modifiedAt } = data;
  const metadata = head.matchingMetadata ?? head.metadata ?? {};
  const initialMessage = stringValue(metadata.initial_user_message);
  const basename = path.basename(file.candidate);
  return {
    id: Buffer.from(file.relativePath).toString("base64url"),
    sessionId:
      stringValue(metadata.id) ??
      stringValue(metadata.thread_id) ??
      filenameId ??
      basename,
    ...sessionIdentityMetadata(metadata),
    archived: file.archived,
    preview: head.preview || initialMessage || "无用户消息预览",
    cwd: stringValue(metadata.cwd) ?? "",
    timestamp: head.firstTimestamp ?? modifiedAt,
    filename: basename,
    _path: resolved,
    _relativePath: file.relativePath,
    _metadataName: stringValue(metadata.name),
    _metadataTitle: stringValue(metadata.title),
    _initialUserMessage: initialMessage,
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
  const filenameId =
    path
      .basename(file.candidate)
      .match(
        /^rollout-(?:\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})-(.+)\.jsonl$/,
      )?.[1] ?? null;
  return sessionFromHead(file, resolved, {
    head: parseHead(content, filenameId),
    filenameId,
    modifiedAt: info.mtime.toISOString(),
  });
}

function applyMetadata(
  record: JsonRecord,
  state: HeadRecords,
  filenameId: string | null,
) {
  if (record.type === "session_meta" || record.type === "session_meta_entry") {
    state.metadata = isJsonRecord(record.payload) ? record.payload : {};
    const id = state.metadata.id ?? state.metadata.thread_id;
    if (!state.matchingMetadata && filenameId && id === filenameId)
      state.matchingMetadata = state.metadata;
  }
}

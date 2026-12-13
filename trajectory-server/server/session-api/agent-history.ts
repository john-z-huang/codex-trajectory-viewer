import { createHmac, randomBytes } from "node:crypto";
import { subagentMetadataFromSession } from "../subagents.js";
import { isJsonRecord, type JsonRecord } from "../types.js";
import { THREAD_KEYS } from "../sqlite-reader/catalog.js";
import {
  readSessionSupplementSnapshot,
  SupplementRevisionError,
} from "../sqlite-reader.js";
import type { SupplementSource } from "../sqlite-reader/model.js";
import type { SessionDetailContext } from "./context.js";
import { sendJson } from "./http.js";

// Only a server-observed edge can grant access to a missing rollout's SQLite rows.
// The URL always addresses the discovered ancestor, even for a nested SQLite-only agent.
const key = randomBytes(32);
function sign(context: SessionDetailContext, payload: string) {
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        context.home,
        context.sqliteHome,
        context.session.id,
        context.session.sessionId,
        payload,
      ]),
    )
    .digest("base64url");
}

function tableRows(sources: SupplementSource[], name: string) {
  return (
    sources.flatMap((s) => s.tables).find((t) => t.table === name)?.rows ?? []
  );
}
function itemPayload(row: JsonRecord): unknown {
  return typeof row.item_json === "string"
    ? JSON.parse(row.item_json)
    : row.item_json;
}
function matchesActivity(item: JsonRecord, row: JsonRecord, parent: string) {
  // 与 Web 的 SQLite 投影核对同一组标识。活动 id 与历史条目 item_id 互相独立。
  const records = [
    row,
    item,
    row.turn_attribution,
    item.turn_attribution,
  ].filter(isJsonRecord);
  function agrees(keys: readonly string[], expected?: string) {
    const ids = records
      .flatMap((record) => keys.map((key) => record[key]))
      .filter((id) => id != null);
    if (expected !== undefined) ids.push(expected);
    return new Set(ids).size <= 1;
  }
  return (
    agrees(THREAD_KEYS, parent) &&
    agrees(["turn_id", "turnId", "thread_turn_id", "threadTurnId"]) &&
    agrees(["item_id", "itemId"]) &&
    agrees(["call_id", "callId"]) &&
    agrees(["agent_thread_id", "agentThreadId"])
  );
}
function itemAgent(row: JsonRecord, parent: string) {
  try {
    const item = itemPayload(row);
    if (!isJsonRecord(item)) return;
    if (
      !["subAgentActivity", "sub_agent_activity", "SubAgentActivity"].includes(
        String(item.type ?? row.item_type),
      )
    )
      return;
    if (!matchesActivity(item, row, parent)) return;
    return item.agentThreadId ?? item.agent_thread_id;
  } catch {
    return;
  }
}

export function historyGrants(
  context: SessionDetailContext,
  sources: SupplementSource[],
  options: { parent?: string; children?: string[] } = {},
) {
  const parent = options.parent ?? context.session.sessionId;
  const rows = tableRows(sources, "thread_items");
  const ids = new Set([
    ...(options.children ?? []),
    ...sources.flatMap((s) => s.childThreadIds ?? []),
    ...rows.map((row) => itemAgent(row, parent)),
  ]);
  if (!ids.size) return {};
  const known = new Set(context.sessions.map((s) => s.sessionId));
  const agentHistory = [];
  for (const threadId of ids) {
    if (!eligible(threadId, known, parent)) continue;
    const payload = Buffer.from(JSON.stringify([parent, threadId])).toString(
      "base64url",
    );
    agentHistory.push({
      threadId,
      token: payload + "." + sign(context, payload),
    });
  }
  return agentHistory.length ? { agentHistory } : {};
}

function eligible(
  id: unknown,
  known: Set<string>,
  parent: string,
): id is string {
  return (
    typeof id === "string" &&
    !!id.trim() &&
    id.length <= 512 &&
    id !== parent &&
    !known.has(id)
  );
}

function verified(
  context: SessionDetailContext,
  token: string,
): [string, string] {
  const [payload, signature, extra] = token.split(".");
  if (!payload || extra !== undefined || signature !== sign(context, payload))
    throw new SupplementRevisionError();
  const pair: [string, string] = JSON.parse(
    Buffer.from(payload, "base64url").toString(),
  );
  if (context.sessions.some((session) => session.sessionId === pair[1]))
    throw new SupplementRevisionError();
  return pair;
}

function parentConflict(row: JsonRecord | undefined, parent: string) {
  if (!row) return false;
  if (row.parent_thread_id && row.parent_thread_id !== parent) return true;
  let source = row.source;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return false;
    }
  }
  const agent = subagentMetadataFromSession({ ...row, source });
  return !!agent?.parentThreadId && agent.parentThreadId !== parent;
}

export async function sendAgentHistory(
  context: SessionDetailContext,
  token: string,
) {
  const [parent, threadId] = verified(context, token);
  const {
    url,
    sqliteHome,
    historyPage,
    logger,
    requestContext,
    sqliteOptions,
  } = context;
  const revision = url.searchParams.get("supplementRevision") ?? undefined;
  if (historyPage !== 1 && !revision) throw new SupplementRevisionError();
  const result = await readSessionSupplementSnapshot(
    sqliteHome,
    { sessionId: threadId },
    { historyPage, revision, includeChildren: !revision },
    logger,
    requestContext,
    sqliteOptions,
  );
  const rows = tableRows(result.supplement, "threads");
  if (rows.length > 1 || parentConflict(rows[0], parent)) {
    sendJson(context.response, 409, {
      error: "子代理身份或父线程冲突",
      code: "agent_conflict",
    });
    return;
  }
  sendJson(context.response, 200, {
    ...result,
    threadId,
    ...historyGrants(context, result.supplement, { parent: threadId }),
  });
}

export const sessionRef = "opaque_ref_1";
export const rolloutRevision = "rollout-rev-1";
export const sqliteRevision = "items-rev-1";
export const longRolloutRevision = "r".repeat(562);
export const summary = {
  sessionRef,
  sessionId: "session-natural-1",
  title: "Synthetic session",
  preview: "Synthetic preview",
  cwd: "/fixtures/example-project",
  archived: false,
  timestamp: "2026-11-06T00:00:00.000Z",
  agent: null,
};
export const keyed = JSON.stringify({
  type: "event_msg",
  payload: {
    user_message: {
      message: "hello",
      turn_id: "turn-keyed",
      call_id: "call-keyed",
    },
  },
});
export const discriminated = JSON.stringify({
  type: "event_msg",
  payload: {
    type: "agent_message",
    turn_id: "turn-discriminator",
    call_id: "call-discriminator",
  },
});
export const longSource = "🙂漢字".repeat(500);
export const blobSource = Buffer.from(
  Array.from({ length: 6200 }, (_, index) => index % 256),
);
export const shortBlobSource = Buffer.from(
  Array.from({ length: 90 }, (_, index) => index),
);

export function tableStatus(table) {
  const databases = {
    threads: "state_5.sqlite",
    thread_goals: "goals_1.sqlite",
  };
  return {
    database: databases[table] ?? "thread_history_1.sqlite",
    table,
    available: true,
    revision: table === "thread_items" ? sqliteRevision : `${table}-rev-1`,
    totalRows: 1,
  };
}

export function utf8Chunk(source, offset, maxBytes) {
  let bytePosition = 0;
  let selected = "";
  for (const char of source) {
    const charBytes = Buffer.byteLength(char, "utf8");
    if (bytePosition < offset) {
      bytePosition += charBytes;
      continue;
    }
    if (Buffer.byteLength(selected, "utf8") + charBytes > maxBytes) break;
    selected += char;
    bytePosition += charBytes;
  }
  const nextOffset = offset + Buffer.byteLength(selected, "utf8");
  return {
    selected,
    nextOffset,
    done: nextOffset >= Buffer.byteLength(source, "utf8"),
  };
}

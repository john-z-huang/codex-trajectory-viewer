// stableStringify and replay cursor adapted from T3 Code (ed917ee4b86d),
// packages/effect-codex-app-server/src/replay.ts, MIT, see public/third-party.
import assert from "node:assert/strict";

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value;
    return `{${Object.keys(record)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// Synthetic fixtures only. Drive notifications in transcript order, ignoring
// wall-clock delays. Validate every outbound frame before releasing more input.
export function replay(ndjson, outbound) {
  const [header, ...entries] = ndjson
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(header.type, "transcript_start");
  assert.equal(header.protocol, "codex.app-server");
  const records = [];
  let sent = 0;
  for (const [cursor, entry] of entries.entries()) {
    const position = header.scenario + " #" + cursor;
    switch (entry.type) {
      case "expect_outbound":
        assert.equal(
          stableStringify(outbound[sent++]),
          stableStringify(entry.frame),
          position,
        );
        break;
      case "emit_inbound":
        if (entry.frame.method) records.push(notification(entry.frame));
        break;
      case "runtime_exit":
        assert.equal(entry.status, "success", position);
        break;
      default:
        assert.fail(position);
    }
  }
  assert.equal(sent, outbound.length);
  assert.equal(entries.at(-1).type, "runtime_exit");
  return records;
}

function notification({ method, params }) {
  const type = {
    "turn/started": "task_started",
    "turn/completed": "task_complete",
    "item/started": "item_started",
    "item/completed": "item_completed",
  }[method];
  assert.ok(type, method);
  return {
    type: "event_msg",
    payload: {
      type,
      thread_id: params.threadId,
      turn_id: params.turn?.id ?? params.turnId,
      status: params.turn?.status,
      item: params.item,
    },
  };
}

import assert from "node:assert/strict";
import test from "node:test";
import {previewFromRecord,textFrom} from "../rollout-preview.ts";
import * as compiled from "../dist/rollout-preview.js";

test("shared source and compiled preview retain legacy coercion and keyed/discriminator tolerance", () => {
  const values = [null, undefined, false, 1, "plain", [null, false, 0, "a", { text: 0, content: "unused" }, { text: false }, { text: true }, { text: { value: 1 } }, { content: ["a", "b"] }]];
  for (const value of values) assert.equal(textFrom(value), compiled.textFrom(value));
  assert.equal(textFrom(values.at(-1)), "a\ntrue\n[object Object]\na,b");
  const records = [
    null, 12, { type: "unknown", payload: { message: "unused" } },
    { type: "session_meta", payload: { initial_user_message: "first" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ text: true }, { content: "next" }] } },
    { type: "event_msg", payload: { type: "user_message", message: null, content: "fallback" } },
    { type: "event_msg", payload: { user_message: { message: [{ text: 1 }, { text: false }, { text: "last" }] } } },
    { type: "event_msg", payload: { user_message: false } },
  ];
  for (const record of records) assert.equal(previewFromRecord(record), compiled.previewFromRecord(record));
  assert.equal(previewFromRecord(records[4]), "true\nnext");
  assert.equal(previewFromRecord(records[5]), "fallback");
  assert.equal(previewFromRecord(records[6]), "1\nlast");
});

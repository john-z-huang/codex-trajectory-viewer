import assert from "node:assert/strict";
import test from "node:test";
import { withoutSetupBlocks } from "../session-preview.ts";
import { withoutSetupBlocks as compiled } from "../dist/session-preview.js";

test("source and compiled previews remove consecutive complete setup blocks", () => {
  const input =
    "  # AGENTS.md instructions for synthetic\r\n<INSTRUCTIONS>ignore</INSTRUCTIONS>\n<environment_context id='local'>synthetic</environment_context>\n  actual request  ";
  for (const preview of [withoutSetupBlocks, compiled]) {
    assert.equal(preview(input), "actual request  ");
    assert.equal(preview("<user_instructions>setup</user_instructions>"), "");
    assert.equal(preview(""), "");
  }
});

test("quoted, unknown and incomplete blocks remain in the request", () => {
  for (const input of [
    "quote <INSTRUCTIONS>in body</INSTRUCTIONS>",
    "<unknown>body</unknown>",
    "<environment_context>unfinished",
    "<INSTRUCTIONS>mismatch</user_instructions>",
  ]) {
    assert.equal(withoutSetupBlocks(input), input);
    assert.equal(compiled(input), input);
  }
});

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contentSummary,
  moveContentCursor,
} from "../../src/components/timeline/content-model.ts";

test("正文游标跨片段和空文本项往返，Markdown 总量与分页语义保持一致", () => {
  const entry = {
    lineNumber: 1,
    timestamp: null,
    kind: "tool",
    title: "Synthetic content",
    contentParts: [
      { text: "" },
      { text: "a".repeat(16 * 1024 + 1) },
      { text: "" },
      { kind: "markdown", text: "tail" },
    ],
  };

  const second = moveContentCursor(
    entry,
    { pageIndex: 0, partIndex: 1, fragmentIndex: 0 },
    1,
  );
  const third = moveContentCursor(entry, second, 1);

  assert.deepEqual(contentSummary(entry), {
    visibleParts: 2,
    characters: 16390,
    pageCount: 3,
    hasMarkdown: true,
    paged: true,
  });
  assert.deepEqual(second, { pageIndex: 1, partIndex: 1, fragmentIndex: 1 });
  assert.deepEqual(third, { pageIndex: 2, partIndex: 3, fragmentIndex: 0 });
  assert.deepEqual(moveContentCursor(entry, third, -1), second);
});

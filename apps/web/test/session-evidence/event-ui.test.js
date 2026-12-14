import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

test("整合事件保留来源、关联锚点及安全 Markdown，原始 JSON 按需展开", async () => {
  const vite = await createServer({
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    logLevel: "error",
  });
  try {
    const { EvidenceEvent } = await vite.ssrLoadModule(
      "/src/components/session-evidence/EvidenceEvent.tsx",
    );
    const html = renderToStaticMarkup(
      React.createElement(EvidenceEvent, {
        scope: "session-one",
        sessionId: "synthetic-session",
        revision: "revision-one",
        active: true,
        event: {
          id: "jsonl-2-1",
          source: "jsonl",
          timestamp: null,
          turnId: "turn-one",
          relations: [
            { targetId: "jsonl-1-0", label: "工具调用（call_id: call-one）" },
          ],
          entry: {
            lineNumber: 2,
            kind: "assistant",
            title: "<script>unsafe title</script>",
            text: "**可读正文**\n\n![远程图](https://example.invalid/private.png)\n\n[危险链接](javascript:alert(1))",
            markdown: true,
            raw: "synthetic-private-original",
            record: null,
          },
        },
      }),
    );
    assert.match(html, /data-source="jsonl"/);
    assert.match(html, /id="session-one-jsonl-2-1"/);
    assert.match(html, /href="#session-one-jsonl-1-0"/);
    assert.match(html, /时间未知/);
    assert.match(html, /<strong>可读正文<\/strong>/);
    assert.match(html, /原始 JSON/);
    assert.doesNotMatch(
      html,
      /<script>|<img|javascript:|synthetic-private-original/,
    );
  } finally {
    await vite.close();
  }
});

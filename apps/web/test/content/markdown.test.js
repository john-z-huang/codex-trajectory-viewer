import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { safeMarkdownUrl } from "../../src/lib/markdown-content.ts";

let vite;
let ActivityCard;
before(async () => {
  vite = await createServer({
    configFile: new URL("../../vite.config.js", import.meta.url).pathname,
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  ({ ActivityCard } = await vite.ssrLoadModule(
    "/src/components/session-detail/ActivityCard.tsx",
  ));
});
after(async () => {
  await vite?.close();
});

function render(item) {
  return renderToStaticMarkup(
    React.createElement(ActivityCard, { item, timed: item, jump: () => {} }),
  );
}

test("tool output preserves the order of Markdown text and plain attachments", () => {
  const output = [
    { type: "text", text: "## First" },
    { type: "image", data: "**image**" },
    { type: "input_text", text: "**Second**" },
    { type: "input_audio", audio_url: "synthetic-audio" },
    { type: "encrypted_content", encrypted_content: "synthetic-ciphertext" },
  ];
  const markup = render({ type: "functionCallOutput", name: "lookup", output });
  assert.match(
    markup,
    /<h2>First<\/h2>.*<pre>.*\*\*image\*\*.*<\/pre>.*<strong>Second<\/strong>.*synthetic-audio.*synthetic-ciphertext/s,
  );
});

test("unknown tool output and shell results remain plain", () => {
  const unknown = render({
    type: "functionCallOutput",
    name: "lookup",
    output: { value: "**raw**" },
  });
  assert.match(unknown, /<pre>.*\*\*raw\*\*.*<\/pre>/s);
  for (const output of [
    "[{broken",
    "**raw**",
    '[{"type":"image","data":"**raw**"}]',
  ]) {
    const markup = render({
      type: "functionCallOutput",
      name: "exec_command",
      output,
    });
    assert.ok(
      markup.includes("<pre>" + output.replaceAll('"', "&quot;") + "</pre>"),
    );
  }
});

test("MCP results render only text items as Markdown and keep arguments plain", () => {
  const markup = render({
    type: "mcpToolCall",
    arguments: { q: "**arg**" },
    result: {
      content: [
        { type: "text", text: "### MCP result" },
        { type: "image", text: "**metadata**", data: "synthetic-image" },
        { type: "text", text: "**End**" },
      ],
    },
  });
  assert.match(
    markup,
    /<pre>.*\*\*arg\*\*.*<\/pre>.*<h3>MCP result<\/h3>.*\*\*metadata\*\*.*synthetic-image.*<strong>End<\/strong>/s,
  );
});

test("command output preserves empty, short and large Unicode bodies without truncation", () => {
  const body = "a🙂b漢字";
  for (const aggregatedOutput of [
    "",
    "small",
    "x".repeat(16383) + "🙂tail",
    ...[1, 10].map((mib) =>
      body.repeat(Math.ceil((mib * 1024 * 1024) / body.length)),
    ),
  ]) {
    const markup = render({ type: "commandExecution", aggregatedOutput });
    assert.ok(markup.includes("<pre>" + aggregatedOutput + "</pre>"));
  }
  assert.match(
    render({ type: "commandExecution", aggregatedOutput: null }),
    /未记录输出/,
  );
});

test("CommonMark renderer omits raw HTML and rejects script URL schemes", () => {
  const source =
    "# Safe\n\n<script>alert(1)</script>\n\n[unsafe](javascript:alert%281%29)\n\n[safe](https://example.com)\n\n![tracking image](https://example.com/track.gif)";
  const markup = render({ type: "agentMessage", text: source });
  assert.match(markup, /<h1>Safe<\/h1>/);
  assert.doesNotMatch(markup, /<script/i);
  assert.doesNotMatch(markup, /<img\b/i);
  assert.match(markup, /\[图片：tracking image\]/);
  assert.doesNotMatch(markup, /href="javascript:/i);
  assert.match(markup, /href="https:\/\/example\.com"/);
  assert.equal(safeMarkdownUrl("data:text/html,boom"), "");
  assert.equal(safeMarkdownUrl("java\nscript:alert(1)"), "");
  assert.equal(
    safeMarkdownUrl("mailto:user@example.com"),
    "mailto:user@example.com",
  );
  assert.equal(safeMarkdownUrl("#section"), "#section");
});

import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import ReactMarkdown from "react-markdown";
import { renderToStaticMarkup } from "react-dom/server";
import {
  mcpToolResultParts,
  safeMarkdownUrl,
  toolOutputParts,
} from "../../src/lib/markdown-content.ts";
import { markdownComponents } from "../../src/lib/markdown-components.ts";
test("tool output JSON text lists render only text fields and preserve other objects", () => {
  const output = JSON.stringify([
    { type: "text", text: "## First" },
    { type: "image", data: "synthetic-image" },
    { type: "input_text", text: "**Second**" },
    { type: "input_audio", audio_url: "synthetic-audio" },
    { type: "encrypted_content", encrypted_content: "synthetic-ciphertext" },
  ]);
  assert.deepEqual(toolOutputParts(output), [
    { kind: "markdown", text: "## First" },
    {
      kind: "plain",
      text: JSON.stringify({ type: "image", data: "synthetic-image" }, null, 2),
    },
    { kind: "markdown", text: "**Second**" },
    {
      kind: "plain",
      text: JSON.stringify(
        { type: "input_audio", audio_url: "synthetic-audio" },
        null,
        2,
      ),
    },
    {
      kind: "plain",
      text: JSON.stringify(
        {
          type: "encrypted_content",
          encrypted_content: "synthetic-ciphertext",
        },
        null,
        2,
      ),
    },
  ]);
  assert.deepEqual(
    toolOutputParts([
      { type: "text", text: "one" },
      { type: "text", text: "two" },
    ]),
    [
      { kind: "markdown", text: "one" },
      { kind: "markdown", text: "two" },
    ],
  );
});

test("invalid or non-text JSON arrays remain plain instead of being interpreted as Markdown", () => {
  assert.deepEqual(toolOutputParts("[{broken"), [
    { kind: "plain", text: "[{broken" },
  ]);
  assert.deepEqual(toolOutputParts('[{"type":"image","data":"x"}]'), [
    { kind: "plain", text: '[{"type":"image","data":"x"}]' },
  ]);
  assert.deepEqual(toolOutputParts({ value: 1 }), [
    { kind: "plain", text: '{\n  "value": 1\n}' },
  ]);
});

test("MCP result text items render as Markdown while non-text items stay plain", () => {
  assert.deepEqual(
    mcpToolResultParts({
      Ok: {
        content: [
          { type: "text", text: "### MCP result" },
          { type: "image", data: "synthetic-image" },
        ],
      },
    }),
    [
      { kind: "markdown", text: "### MCP result" },
      {
        kind: "plain",
        text: '{\n  "type": "image",\n  "data": "synthetic-image"\n}',
      },
    ],
  );
});

test("CommonMark renderer omits raw HTML and rejects script URL schemes", () => {
  const source =
    "# Safe\n\n<script>alert(1)</script>\n\n[unsafe](javascript:alert%281%29)\n\n[safe](https://example.com)\n\n![tracking image](https://example.com/track.gif)";
  const markup = renderToStaticMarkup(
    React.createElement(
      ReactMarkdown,
      { urlTransform: safeMarkdownUrl, components: markdownComponents },
      source,
    ),
  );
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

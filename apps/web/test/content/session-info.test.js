import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("线程、目标和附件区分缺失、不可用与有效的零值", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    logLevel: "error",
  });
  t.after(() => vite.close());
  const { SessionInfo } = await vite.ssrLoadModule(
    "/src/components/session-detail/SessionInfo.tsx",
  );
  const render = (extra) =>
    renderToStaticMarkup(
      React.createElement(SessionInfo, {
        detail: {
          thread: {
            id: "t",
            ephemeral: false,
            name: null,
            createdAt: 0,
            gitInfo: { branch: "main" },
          },
          ...extra,
        },
      }),
    );
  const shown = render({
    goal: { objective: "合成目标", tokensUsed: 0, tokenBudget: null },
    attachments: [{ id: "att", payload: "<img src=x>" }],
  });
  assert.match(shown, /临时会话<\/dt><dd>false/);
  assert.match(shown, /已用 Token<\/dt><dd>0/);
  assert.match(shown, /Token 预算<\/dt><dd>当前会话没有该内容/);
  assert.match(shown, /附件 ID<\/dt><dd>att/);
  assert.doesNotMatch(shown, /<img/);
  const empty = render({ goal: null, attachments: [] });
  assert.match(empty, /会话目标 · 当前会话没有该内容/);
  assert.match(empty, /会话附件 · 当前会话没有该内容/);
  assert.doesNotMatch(empty, /合成目标|附件 ID/);
  const unknown = render({});
  assert.match(unknown, /目标查询失败或不可用/);
  assert.match(unknown, /附件查询失败或不可用/);
});

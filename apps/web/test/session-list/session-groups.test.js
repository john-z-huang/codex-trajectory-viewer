import { normalizeSessionAgents } from "../../src/lib/session-identity.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSessionGroups,
  projectSidebarRows,
} from "../../src/lib/session-groups.ts";

function session(id, parentThreadId = null, extra = {}) {
  return {
    id: `file-${id}`,
    sessionId: id,
    title: id,
    cwd: "/synthetic/project",
    updatedAt: "2026-11-01T00:00:00Z",
    agent: parentThreadId ? { parentThreadId, conflict: false } : null,
    ...extra,
  };
}

function visible(groups, search = "", expanded = []) {
  return projectSidebarRows(groups, { search, expanded: new Set(expanded) });
}

function ids(rows) {
  return rows.filter((row) => row.session).map((row) => row.session.id);
}

test("父会话聚合多级子代理，整组按后代最近活动排序且排序稳定", () => {
  const groups = buildSessionGroups([
    session("other", null, { updatedAt: "2026-11-02T00:00:00Z" }),
    session("root"),
    session("child", "root"),
    session("grandchild", "child", { updatedAt: "2026-11-03T00:00:00Z" }),
    session("sibling", "root"),
  ]);
  assert.deepEqual(ids(visible(groups)), []);
  const aggregate = visible(groups).find((row) => row.kind === "aggregate");
  assert.equal(aggregate.session, undefined);
  assert.equal(aggregate.node.session.title, "root");
  assert.equal(aggregate.node.count, 4);
  assert.equal(groups[0].roots[0].count, 4);
  const rows = visible(groups, "", [
    "session:file-root",
    "session:file-child",
    "session:file-other",
  ]);
  assert.deepEqual(ids(rows), [
    "file-root",
    "file-child",
    "file-grandchild",
    "file-sibling",
    "file-other",
  ]);
  assert.deepEqual(
    rows.filter((row) => row.session).map((row) => row.depth),
    [1, 2, 2, 1, 1],
  );
  assert.equal(rows.at(-1).last, true);
  const reversed = buildSessionGroups([session("b"), session("a")]);
  assert.deepEqual(
    visible(reversed)
      .filter((row) => row.kind === "aggregate")
      .map((row) => row.node.session.id),
    ["file-a", "file-b"],
  );
});

test("搜索保留聚合上下文，只有显式展开集合才能展示组内会话", () => {
  const groups = buildSessionGroups([
    session("root"),
    session("needle", "root"),
    session("sibling", "root"),
    session("grandchild", "needle"),
    session("unrelated"),
  ]);
  assert.deepEqual(
    ids(
      visible(groups, "needle", ["session:file-root", "session:file-needle"]),
    ),
    ["file-root", "file-needle", "file-grandchild"],
  );
  assert.deepEqual(
    ids(visible(groups, "root", ["session:file-root", "session:file-needle"])),
    ["file-root", "file-needle", "file-grandchild", "file-sibling"],
  );
  assert.equal(
    ids(
      visible(groups, "/synthetic/project", [
        "session:file-root",
        "session:file-needle",
        "session:file-unrelated",
      ]),
    ).length,
    5,
  );
  assert.deepEqual(visible(groups, "no-match"), []);
  assert.deepEqual(
    ids(visible(groups, "needle")),
    [],
    "搜索不会自动展开聚合项",
  );
  assert.equal(visible(groups, "needle")[1].expanded, false);
  assert.deepEqual(ids(visible(groups)), []);
});

test("缺失父记录按父线程 ID 聚合且占位行不能打开会话", () => {
  const groups = buildSessionGroups([
    session("a", "missing"),
    session("b", "missing"),
    session("c", "another"),
  ]);
  const roots = groups[0].roots;
  assert.equal(roots.length, 2);
  const missing = roots.find(
    (node) =>
      node.title.includes(":missing") || node.title.endsWith("：missing"),
  );
  assert.equal(missing.session, undefined);
  assert.equal(missing.count, 2);
  assert.deepEqual(ids(visible(groups, "", [missing.key])), [
    "file-a",
    "file-b",
  ]);
  assert.equal(
    new Set(visible(groups, "missing", [missing.key]).map((row) => row.key))
      .size,
    4,
  );
});

test("跨 cwd 的普通子代理与 Guardian 均按父 ID 挂接，冲突记录保持独立", () => {
  const groups = buildSessionGroups([
    session("root"),
    session("cross", "root", { cwd: "/synthetic/other/project" }),
    session("guardian", null, { guardian: true, parentThreadId: "root" }),
    session("conflict", "root", {
      agent: { parentThreadId: "root", conflict: true },
    }),
  ]);
  assert.equal(groups.length, 1);
  const primary = groups.find((group) => group.cwd === "/synthetic/project");
  assert.equal(primary.roots.length, 2);
  assert.deepEqual(
    primary.roots
      .find((node) => node.session.id === "file-root")
      .children.map((node) => node.session.id),
    ["file-cross", "file-guardian"],
  );
  assert.equal(
    primary.roots.find((node) => node.session.id === "file-conflict").warning,
    "父会话关联冲突",
  );
  assert.equal(
    primary.roots
      .find((node) => node.session.id === "file-root")
      .children.find((node) => node.session.id === "file-cross").session.cwd,
    "/synthetic/other/project",
  );
});

test("循环、自关联和重复父线程 ID 降级展示，每条记录仅出现一次", () => {
  const groups = buildSessionGroups([
    session("a", "b"),
    session("b", "a"),
    session("self", "self"),
    session("duplicate"),
    session("duplicate", null, { id: "file-duplicate-2" }),
    session("child", "duplicate"),
    session("descendant", "a"),
  ]);
  const rows = visible(groups, "/synthetic/project", [
    "session:file-a",
    "session:file-b",
    "session:file-self",
    "session:file-duplicate",
    "session:file-duplicate-2",
    "session:file-child",
  ]).filter((row) => row.session);
  assert.equal(rows.length, 7);
  assert.equal(new Set(rows.map((row) => row.session.id)).size, 7);
  assert.equal(
    rows.find((row) => row.session.id === "file-child").node.warning,
    "父会话 ID 重复，无法确定关联",
  );
  for (const id of ["file-a", "file-b", "file-self"]) {
    assert.equal(
      rows.find((row) => row.session.id === id).node.warning,
      "父会话关联成环",
    );
  }
});

test("深层父子链使用迭代遍历，不丢失记录且原始输入不被修改", () => {
  const sessions = Array.from({ length: 2000 }, (_, index) =>
    session(String(index), index ? String(index - 1) : null),
  );
  const before = JSON.stringify(sessions);
  const groups = buildSessionGroups(sessions);
  assert.equal(groups[0].roots[0].count, 2000);
  assert.equal(
    ids(
      visible(
        groups,
        "1999",
        sessions.map((entry) => `session:${entry.id}`),
      ),
    ).length,
    2000,
  );
  assert.equal(JSON.stringify(sessions), before);
});

test("Guardian review 从规范化输入按父 ID 聚合，同父多条与缺失父级均保留，显式 cwd 不阻断 Guardian 关联", () => {
  const guardian = (id, parentThreadId, cwd = "") => ({
    ...session(id, null, { cwd }),
    thread_source: "guardian_review",
    parent_thread_id: parentThreadId,
    source: { subagent: { other: "guardian" } },
  });
  const normalized = normalizeSessionAgents([
    session("root"),
    guardian("review-a", "root"),
    guardian("review-b", "root"),
    guardian("orphan-a", "missing"),
    guardian("orphan-b", "missing"),
    guardian("cross-review", "root", "/other/project"),
  ]);
  const groups = buildSessionGroups(normalized);
  const primary = groups.find((group) => group.cwd === "/synthetic/project");
  assert.deepEqual(
    primary.roots[0].children.map((node) => node.session.id),
    ["file-cross-review", "file-review-a", "file-review-b"],
  );
  assert.equal(primary.roots[0].count, 4);
  assert.deepEqual(ids(visible(groups, "review-a", ["session:file-root"])), [
    "file-root",
    "file-review-a",
  ]);
  assert.equal(groups.find((group) => group.cwd === "").roots[0].count, 2);
  assert.equal(
    primary.roots[0].children.find(
      (node) => node.session.id === "file-cross-review",
    ).session.cwd,
    "/other/project",
  );
  assert.ok(
    normalized.filter((entry) => entry.guardian).every((entry) => !entry.agent),
  );
});

test("只有 Root Agent 的会话也默认收起到同标题聚合项，点击展开后只有一条会话", () => {
  const groups = buildSessionGroups([session("solo")]);
  const collapsed = visible(groups);
  assert.deepEqual(
    collapsed.map((row) => row.kind),
    ["project", "aggregate"],
  );
  assert.equal(collapsed[1].node.session.title, "solo");
  assert.equal(collapsed[1].node.count, 1);
  assert.equal(collapsed[1].session, undefined);
  assert.equal(collapsed[1].expanded, false);
  assert.deepEqual(ids(visible(groups, "solo")), []);
  const expanded = visible(groups, "", ["session:file-solo"]);
  assert.deepEqual(
    expanded.map((row) => row.kind),
    ["project", "aggregate", "session"],
  );
  assert.deepEqual(ids(expanded), ["file-solo"]);
  assert.equal(expanded[2].depth, 1);
  assert.equal(new Set(expanded.map((row) => row.key)).size, 3);
});

test("父会话 SQLite cwd 变化后，四条 Guardian 仍分别关联 Root 和对应子代理", () => {
  const oldCwd = "/synthetic/previous-project";
  const currentCwd = "/synthetic/current-project";
  const review = (id, parentThreadId) =>
    session(id, null, {
      guardian: true,
      parentThreadId,
      cwd: oldCwd,
    });
  const sessions = normalizeSessionAgents([
    session("root", null, { cwd: currentCwd }),
    session("worker-a", "root", { cwd: currentCwd }),
    session("worker-b", "root", { cwd: currentCwd }),
    review("review-a", "worker-a"),
    review("review-root", "root"),
    review("review-b", "worker-b"),
    review("review-c", "worker-b"),
  ]);
  const before = JSON.stringify(sessions);
  const groups = buildSessionGroups(sessions);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, currentCwd);
  assert.equal(groups[0].roots.length, 1);
  assert.equal(groups[0].roots[0].count, 7);
  const records = visible(groups, "", [
    "session:file-root",
    "session:file-worker-a",
    "session:file-worker-b",
  ]).filter((row) => row.session);
  const reviews = records.filter((row) => row.session.guardian);
  assert.equal(reviews.length, 4);
  assert.deepEqual(
    reviews.map((row) => [row.session.id, row.node.parent.session.id]).sort(),
    [
      ["file-review-a", "file-worker-a"],
      ["file-review-b", "file-worker-b"],
      ["file-review-c", "file-worker-b"],
      ["file-review-root", "file-root"],
    ],
  );
  assert.ok(
    reviews.every((row) => row.session.cwd === oldCwd && !row.node.warning),
  );
  assert.equal(new Set(records.map((row) => row.session.id)).size, 7);
  assert.equal(
    JSON.stringify(sessions),
    before,
    "展示投影不修改原始 cwd 或输入对象",
  );
});

test("Guardian 父级链可跨旧 cwd 归组，重复父 ID 和循环关系不猜测归属", () => {
  const review = (id, parentThreadId, cwd) =>
    session(id, null, { guardian: true, parentThreadId, cwd });
  const chain = buildSessionGroups([
    session("root"),
    review("first", "root", "/old/first"),
    review("second", "first", "/old/second"),
  ]);
  assert.equal(chain.length, 1);
  assert.equal(chain[0].roots[0].count, 3);
  const ambiguous = buildSessionGroups([
    session("duplicate"),
    session("duplicate", null, { id: "another-file" }),
    review("review", "duplicate", "/old/review"),
  ]);
  assert.equal(
    ambiguous.find((group) => group.cwd === "/old/review").roots[0].warning,
    "父会话 ID 重复，无法确定关联",
  );
  const cycle = buildSessionGroups([
    review("a", "b", "/old/a"),
    review("b", "a", "/old/b"),
  ]);
  assert.deepEqual(cycle.map((group) => group.cwd).sort(), [
    "/old/a",
    "/old/b",
  ]);
});

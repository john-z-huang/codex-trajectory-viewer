import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSessionAgents } from "../../src/lib/session-identity.ts";
import { sessionLinks } from "../../src/lib/session-parent-relations.ts";
import {
  buildSessionGroups,
  projectSidebarRows,
} from "../../src/lib/session-groups.ts";

function session(id, { cwd, parentThreadId, guardian = false }) {
  return {
    id: `file-${id}`,
    sessionId: id,
    title: id,
    cwd,
    timestamp: "2026-11-01T00:00:00Z",
    guardian,
    ...(guardian
      ? { parentThreadId }
      : {
          agent: parentThreadId ? { parentThreadId, conflict: false } : null,
        }),
  };
}

function records(groups, expanded) {
  return projectSidebarRows(groups, {
    search: "",
    expanded: new Set(expanded),
  }).filter((row) => row.session);
}

test("轨迹只链接直接子会话，嵌套 Guardian 可返回父代理，冲突和重复父 ID 不跳转", () => {
  const root = session("root", { cwd: "/app" });
  const child = session("child", { cwd: "/app", parentThreadId: "root" });
  const review = session("review", {
    cwd: "/other",
    parentThreadId: "child",
    guardian: true,
  });
  const sessions = [root, child, review];
  const links = (summary, thread = {}) =>
    sessionLinks(sessions, {
      summary,
      thread: { id: summary.sessionId, ...thread },
    });
  assert.deepEqual(links(root).links, [
    { session: child, label: "子代理会话" },
  ]);
  assert.deepEqual(links(child).links, [
    { session: review, label: "Guardian会话" },
    { session: root, label: "父会话" },
  ]);
  assert.deepEqual(links(review).links, [{ session: child, label: "父会话" }]);
  assert.match(links(review, { parentThreadId: "root" }).warning, /冲突/);
  sessions.push({ ...child, id: "duplicate" });
  assert.match(links(review).warning, /重复/);
  assert.deepEqual(links(child).links, [{ session: root, label: "父会话" }]);
});

test("普通子代理与 Guardian 的混合多级链统一归入 Root 项目，保留自身 cwd", () => {
  const inputs = normalizeSessionAgents([
    session("root", { cwd: "/work/root" }),
    session("child", { cwd: "/work/child", parentThreadId: "root" }),
    session("grandchild", { cwd: "/work/grandchild", parentThreadId: "child" }),
    session("review", {
      cwd: "/work/review",
      parentThreadId: "grandchild",
      guardian: true,
    }),
    session("review-child", {
      cwd: "/work/review-child",
      parentThreadId: "review",
    }),
  ]);
  const before = JSON.stringify(inputs);
  const groups = buildSessionGroups(inputs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, "/work/root");
  assert.equal(groups[0].roots.length, 1);
  assert.equal(groups[0].rootSessionCount, 1);
  assert.equal(groups[0].roots[0].count, 5);
  assert.equal(
    projectSidebarRows(groups, { search: "", expanded: new Set() }).length,
    2,
  );
  const rows = records(
    groups,
    inputs.map((entry) => `session:${entry.id}`),
  );
  assert.deepEqual(
    rows.map((row) => [row.session.id, row.session.cwd]),
    [
      ["file-root", "/work/root"],
      ["file-child", "/work/child"],
      ["file-grandchild", "/work/grandchild"],
      ["file-review", "/work/review"],
      ["file-review-child", "/work/review-child"],
    ],
  );
  assert.ok(rows.every((row) => !row.node.warning));
  assert.equal(JSON.stringify(inputs), before);
});

test("同名项目按各自 Root 的完整路径区分，不按子代理 cwd 或标题串组", () => {
  const groups = buildSessionGroups([
    session("root-a", { cwd: "/work/a/app" }),
    session("root-b", { cwd: "/work/b/app" }),
    session("child-a", { cwd: "/work/shared/app", parentThreadId: "root-a" }),
    session("child-b", { cwd: "/work/shared/app", parentThreadId: "root-b" }),
  ]);
  assert.deepEqual(groups.map((group) => group.cwd).sort(), [
    "/work/a/app",
    "/work/b/app",
  ]);
  for (const suffix of ["a", "b"]) {
    const group = groups.find((entry) => entry.cwd === `/work/${suffix}/app`);
    assert.equal(group.roots.length, 1);
    assert.equal(group.roots[0].session.id, `file-root-${suffix}`);
    assert.equal(group.roots[0].children[0].session.id, `file-child-${suffix}`);
  }
});

test("父记录缺失时，不同 cwd 的同父代理及其后代聚合到项目未知", () => {
  const inputs = [
    session("first", { cwd: "/work/first", parentThreadId: "missing" }),
    session("second", { cwd: "/work/second", parentThreadId: "missing" }),
    session("nested", { cwd: "/work/nested", parentThreadId: "first" }),
  ];
  const groups = buildSessionGroups(inputs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, "");
  assert.equal(groups[0].roots.length, 1);
  assert.equal(groups[0].rootSessionCount, 0);
  const root = groups[0].roots[0];
  assert.equal(root.session, undefined);
  assert.equal(root.count, 3);
  const rows = records(groups, [root.key, "session:file-first"]);
  assert.deepEqual(
    rows.map((row) => row.session.id),
    ["file-first", "file-nested", "file-second"],
  );
});

test("独立显示的无父级子代理和 Guardian 不计入项目主会话数", () => {
  const [group] = buildSessionGroups([
    {
      ...session("worker", { cwd: "/agents" }),
      agent: { parentThreadId: null },
    },
    session("review", { cwd: "/agents", guardian: true }),
  ]);
  assert.equal(group.rootSessionCount, 0);
  assert.deepEqual(
    group.roots.map((node) => node.count),
    [1, 1],
  );
});

test("重复父 ID 不强行继承项目，也不沿用过期的项目投影", () => {
  const ambiguous = session("ambiguous", {
    cwd: "/work/ambiguous",
    parentThreadId: "duplicate",
  });
  ambiguous.projectCwd = "/stale/derived-project";
  const groups = buildSessionGroups([
    session("duplicate", { cwd: "/work/one" }),
    { ...session("duplicate", { cwd: "/work/two" }), id: "second-file" },
    ambiguous,
  ]);
  assert.equal(
    groups.find((group) => group.cwd === "/work/ambiguous").roots[0].warning,
    "父会话 ID 重复，无法确定关联",
  );
});

test("关联冲突保留自身项目，不继承声明中的父项目", () => {
  const conflict = session("conflict", {
    cwd: "/work/conflict",
    parentThreadId: "root",
  });
  conflict.projectCwd = "/stale/derived-project";
  conflict.agent.conflict = true;
  const groups = buildSessionGroups([
    session("root", { cwd: "/work/root" }),
    conflict,
  ]);
  assert.equal(
    groups.find((group) => group.cwd === "/work/conflict").roots[0].warning,
    "父会话关联冲突",
  );
});

test("跨 cwd 的普通代理与 Guardian 循环关系不丢记录", () => {
  const cycle = buildSessionGroups([
    session("a", { cwd: "/work/a", parentThreadId: "b" }),
    session("b", { cwd: "/work/b", parentThreadId: "a", guardian: true }),
  ]);
  const cycleRecords = records(cycle, ["session:file-a", "session:file-b"]);
  assert.ok(cycle.every((group) => group.rootSessionCount === 0));
  assert.deepEqual(cycleRecords.map((row) => row.session.id).sort(), [
    "file-a",
    "file-b",
  ]);
});

test("逆序输入的深层普通代理链按父 ID 统一归组", () => {
  const inputs = Array.from({ length: 3000 }, (_, index) =>
    session(String(index), {
      cwd: `/work/${index}`,
      parentThreadId: index ? String(index - 1) : undefined,
    }),
  ).reverse();
  const groups = buildSessionGroups(inputs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, "/work/0");
  assert.equal(groups[0].roots[0].count, 3000);
});

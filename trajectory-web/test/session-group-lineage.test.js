import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSessionAgents } from "../src/lib/session-identity.ts";
import {
  buildSessionGroups,
  projectSidebarRows,
} from "../src/lib/session-groups.ts";

function session(id, cwd, parentThreadId, guardian = false) {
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

test("普通子代理与 Guardian 的混合多级链统一归入 Root 项目，保留自身 cwd", () => {
  const inputs = normalizeSessionAgents([
    session("root", "/work/root"),
    session("child", "/work/child", "root"),
    session("grandchild", "/work/grandchild", "child"),
    session("review", "/work/review", "grandchild", true),
    session("review-child", "/work/review-child", "review"),
  ]);
  const before = JSON.stringify(inputs);
  const groups = buildSessionGroups(inputs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, "/work/root");
  assert.equal(groups[0].roots.length, 1);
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
    session("root-a", "/work/a/app"),
    session("root-b", "/work/b/app"),
    session("child-a", "/work/shared/app", "root-a"),
    session("child-b", "/work/shared/app", "root-b"),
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
    session("first", "/work/first", "missing"),
    session("second", "/work/second", "missing"),
    session("nested", "/work/nested", "first"),
  ];
  const groups = buildSessionGroups(inputs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, "");
  assert.equal(groups[0].roots.length, 1);
  const root = groups[0].roots[0];
  assert.equal(root.session, undefined);
  assert.equal(root.count, 3);
  const rows = records(groups, [root.key, "session:file-first"]);
  assert.deepEqual(
    rows.map((row) => row.session.id),
    ["file-first", "file-nested", "file-second"],
  );
});

test("重复父 ID 和关联冲突不强行继承项目，跨 cwd 循环不导致死循环或丢记录", () => {
  const ambiguous = session("ambiguous", "/work/ambiguous", "duplicate");
  ambiguous.projectCwd = "/stale/derived-project";
  const conflict = session("conflict", "/work/conflict", "duplicate");
  conflict.projectCwd = "/stale/derived-project";
  conflict.agent.conflict = true;
  const groups = buildSessionGroups([
    session("duplicate", "/work/one"),
    { ...session("duplicate", "/work/two"), id: "second-file" },
    ambiguous,
    conflict,
  ]);
  assert.equal(
    groups.find((group) => group.cwd === "/work/ambiguous").roots[0].warning,
    "父会话 ID 重复，无法确定关联",
  );
  assert.equal(
    groups.find((group) => group.cwd === "/work/conflict").roots[0].warning,
    "父会话关联冲突",
  );
  const cycle = buildSessionGroups([
    session("a", "/work/a", "b"),
    session("b", "/work/b", "a", true),
  ]);
  const cycleRecords = records(cycle, ["session:file-a", "session:file-b"]);
  assert.deepEqual(cycleRecords.map((row) => row.session.id).sort(), [
    "file-a",
    "file-b",
  ]);
});

test("逆序输入的深层普通代理链按父 ID 统一归组", () => {
  const inputs = Array.from({ length: 3000 }, (_, index) =>
    session(
      String(index),
      `/work/${index}`,
      index ? String(index - 1) : undefined,
    ),
  ).reverse();
  const groups = buildSessionGroups(inputs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].cwd, "/work/0");
  assert.equal(groups[0].roots[0].count, 3000);
});

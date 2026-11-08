export const sessions = [
  {
    id: "session-a",
    title: "Session A",
    preview: "First session",
    cwd: "/project",
    updatedAt: "2026-10-15T00:00:00Z",
  },
  {
    id: "session-b",
    title: "Session B",
    preview: "Second session",
    cwd: "/project",
    updatedAt: "2026-10-14T00:00:00Z",
  },
  ...Array.from({ length: 48 }, (_, index) => ({
    id: `session-extra-${index}`,
    title: `Additional Session ${index}`,
    preview: `Additional preview ${index}`,
    cwd: "/project",
    updatedAt: "2026-10-13T00:00:00Z",
  })),
];

export const longTimeline = Array.from({ length: 120 }, (_, index) =>
  JSON.stringify({
    timestamp: `2026-10-15T00:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}Z`,
    type: "response_item",
    payload: {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: `Synthetic message ${index}` }],
    },
  }),
).join("\n");

export function jsonResponse(value) {
  return { ok: true, json: async () => value };
}

export function windowResponse(
  session,
  contents = "",
  supplement = [],
  subagents = [],
) {
  const rows = contents ? contents.split("\n") : [];
  const startLine = rows.length ? 1 : 0;
  const pageRows = rows.slice(0, 32).map((raw, index) => ({
    lineNumber: index + 1,
    byteLength: new TextEncoder().encode(raw).byteLength,
    raw,
  }));
  return {
    ...session,
    filename: `${session.id}.jsonl`,
    supplement,
    subagents,
    rollout: {
      revision: `${session.id}-revision`,
      totalLines: rows.length,
      totalBytes: new TextEncoder().encode(contents).byteLength,
      pageSize: 32,
      startLine,
      endLine: pageRows.at(-1)?.lineNumber ?? 0,
      warnings: [],
    },
    lines: pageRows,
  };
}

export class TestIntersectionObserver {
  static instances = [];

  constructor(callback, options) {
    this.callback = callback;
    this.options = options;
    this.disconnectCount = 0;
    TestIntersectionObserver.instances.push(this);
  }

  observe() {}
  disconnect() {
    this.disconnectCount += 1;
  }
}

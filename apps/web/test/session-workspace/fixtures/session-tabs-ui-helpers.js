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

export const longTimeline = Array.from(
  { length: 120 },
  (_, index) => "Synthetic message " + index,
);
export function jsonResponse(value) {
  return { ok: true, json: async () => value };
}
export function windowResponse(session, content = []) {
  const threadId = session.threadId || session.sessionId || session.id;
  return {
    summary: { ...session, threadId },
    thread: {
      id: threadId,
      historyMode: "legacy",
      parentThreadId: session.agent?.parentThreadId,
    },
    turns: [
      {
        id: "turn",
        status: "completed",
        items: [content]
          .flat()
          .map((text, n) => ({ id: String(n), type: "agentMessage", text })),
      },
    ],
    itemsRevision: null,
    nextCursor: null,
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

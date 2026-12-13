export function subagentHistoryRows(sessionId) {
  return ["started", "completed"].map((kind, index) => ({
    sql: "INSERT INTO thread_items (thread_id, turn_id, rollout_ordinal, item_type, item_id, item_json) VALUES (?, 'synthetic-turn-1', ?, 'subAgentActivity', ?, ?)",
    values: [
      sessionId,
      index + 2,
      "synthetic-subagent-" + kind,
      JSON.stringify({
        type: "subAgentActivity",
        occurred_at: index
          ? "2026-11-02T10:55:45.000Z"
          : "2026-11-02T10:55:08.000Z",
        id:
          kind === "completed"
            ? "subagent-completed-child-turn"
            : "synthetic-subagent-started",
        kind,
        agentThreadId: "synthetic-agent-thread",
        agentPath: "/root/synthetic-browser-worker",
        model: "synthetic-agent-model",
        reasoningEffort: "high",
      }),
    ],
  }));
}

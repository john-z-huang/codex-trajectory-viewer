export function treeSessionFixtures(parentId) {
  return [
    {
      id: "synthetic-agent-thread",
      title: "核对工具输出",
      cwd: "/synthetic/browser-cli/detail-target",
      timestamp: "2026-11-02T10:55:03.000Z",
      message: "核对工具输出并委派复核",
      source: {
        subagent: {
          thread_spawn: {
            parent_thread_id: parentId,
            agent_path: "/root/synthetic-browser-worker",
          },
        },
      },
      treeRecords: [
        { type: "turn_context", payload: { turn_id: "child-turn" } },
        {
          timestamp: "2026-11-02T10:55:09.000Z",
          type: "event_msg",
          payload: {
            type: "task_started",
            turn_id: "child-turn",
            turn_attribution: { parent_turn_id: "synthetic-turn-1" },
          },
        },
        {
          type: "event_msg",
          payload: {
            type: "agent_message",
            message: "工具输出已核对，复核结果一致。",
          },
        },
        {
          timestamp: "2026-11-02T10:55:12.000Z",
          type: "token_usage_record",
          payload: {
            thread_id: "synthetic-agent-thread",
            turn_id: "child-turn",
            response_id: "synthetic-response",
            usage: {
              input_tokens: 100,
              cached_input_tokens: 60,
              output_tokens: 20,
              reasoning_output_tokens: 8,
              total_tokens: 120,
            },
          },
        },
        {
          timestamp: "2026-11-02T10:55:44.000Z",
          type: "event_msg",
          payload: { type: "task_complete", turn_id: "child-turn" },
        },
        { type: "turn_context", payload: { turn_id: "child-followup-turn" } },
        {
          timestamp: "2026-11-02T10:56:05.000Z",
          type: "event_msg",
          payload: {
            type: "task_started",
            turn_id: "child-followup-turn",
            turn_attribution: { parent_turn_id: "synthetic-turn-2" },
          },
        },
        {
          type: "event_msg",
          payload: {
            type: "user_message",
            turn_id: "child-followup-turn",
            message: "第二轮命令：只检查新增输出",
          },
        },
        {
          type: "event_msg",
          payload: {
            type: "agent_message",
            message: "第二轮执行完成，仅处理新增输出。",
          },
        },
        {
          timestamp: "2026-11-02T10:56:31.000Z",
          type: "event_msg",
          payload: { type: "task_complete", turn_id: "child-followup-turn" },
        },
      ],
    },
    {
      id: "synthetic-grandchild-thread",
      title: "独立复核",
      cwd: "/synthetic/browser-cli/detail-target",
      timestamp: "2026-11-02T10:55:04.000Z",
      message: "独立复核工具结果",
      source: {
        subagent: {
          thread_spawn: {
            parent_thread_id: "synthetic-agent-thread",
            agent_path: "/root/synthetic-browser-worker/reviewer",
          },
        },
      },
      treeRecords: [
        { type: "turn_context", payload: { turn_id: "review-turn" } },
        {
          timestamp: "2026-11-02T10:55:18.000Z",
          type: "event_msg",
          payload: {
            type: "task_started",
            turn_id: "review-turn",
            turn_attribution: { parent_turn_id: "child-turn" },
          },
        },
        {
          type: "event_msg",
          payload: { type: "agent_message", message: "独立复核完成。" },
        },
        {
          timestamp: "2026-11-02T10:55:32.000Z",
          type: "event_msg",
          payload: { type: "task_complete", turn_id: "review-turn" },
        },
      ],
    },
  ];
}

export function treeHistoryRows(parentId) {
  const rows = [
    [
      parentId,
      "synthetic-turn-1",
      "synthetic-tool-output",
      {
        type: "functionCallOutput",
        id: "synthetic-tool-output",
        call_id: "synthetic-call-1",
        output: "SQLite confirms synthetic tool result",
      },
    ],
    [
      "synthetic-agent-thread",
      "child-turn",
      "child-request",
      {
        type: "userMessage",
        content: [{ type: "text", text: "SQLite：核对工具输出" }],
      },
    ],
    [
      "synthetic-agent-thread",
      "child-turn",
      "review-start",
      {
        type: "subAgentActivity",
        id: "review-start",
        occurred_at: "2026-11-02T10:55:17.000Z",
        kind: "started",
        agentThreadId: "synthetic-grandchild-thread",
        agentPath: "/root/synthetic-browser-worker/reviewer",
      },
    ],
    [
      "synthetic-agent-thread",
      "child-turn",
      "review-completed",
      {
        type: "subAgentActivity",
        id: "subagent-completed-review-turn",
        occurred_at: "2026-11-02T10:55:33.000Z",
        kind: "completed",
        agentThreadId: "synthetic-grandchild-thread",
        agentPath: "/root/synthetic-browser-worker/reviewer",
      },
    ],
    [
      parentId,
      "synthetic-turn-2",
      "followup-start",
      {
        type: "subAgentActivity",
        id: "followup-start",
        occurred_at: "2026-11-02T10:56:04.000Z",
        kind: "interacted",
        agentThreadId: "synthetic-agent-thread",
        agentPath: "/root/synthetic-browser-worker",
      },
    ],
    [
      parentId,
      "synthetic-turn-2",
      "followup-completed",
      {
        type: "subAgentActivity",
        id: "subagent-completed-child-followup-turn",
        occurred_at: "2026-11-02T10:56:32.000Z",
        kind: "completed",
        agentThreadId: "synthetic-agent-thread",
        agentPath: "/root/synthetic-browser-worker",
      },
    ],
    [
      "synthetic-agent-thread",
      "child-followup-turn",
      "child-followup-answer",
      { type: "agentMessage", text: "SQLite：第二轮新增输出已检查" },
    ],
    [
      "synthetic-agent-thread",
      "child-turn",
      "child-answer",
      { type: "agentMessage", text: "SQLite：工具输出核对完成" },
    ],
    [
      "synthetic-grandchild-thread",
      "review-turn",
      "review-answer",
      { type: "agentMessage", text: "SQLite：独立复核通过" },
    ],
  ];
  return rows.map(([thread, turn, id, payload], index) => ({
    sql: "INSERT INTO thread_items (thread_id, turn_id, rollout_ordinal, item_type, item_id, item_json) VALUES (?, ?, ?, ?, ?, ?)",
    values: [
      thread,
      turn,
      index + 10,
      payload.type,
      id,
      JSON.stringify(payload),
    ],
  }));
}

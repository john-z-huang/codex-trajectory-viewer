export function treeEvidenceRecords(session) {
  const prompt =
    "Synthetic second turn message" + "\n\n检查会话树中的合成记录。".repeat(10);
  if (session.title !== "CLI smoke detail target") return [];

  return [
    {
      timestamp: session.timestamp,
      type: "turn_context",
      payload: { turn_id: "synthetic-turn-1" },
    },
    {
      timestamp: "2026-11-02T10:55:02.000Z",
      type: "response_item",
      payload: {
        type: "function_call",
        call_id: "synthetic-call-1",
        name: "synthetic_lookup",
        arguments: '{"query":"synthetic"}',
      },
    },
    {
      timestamp: "2026-11-02T10:55:01.000Z",
      type: "response_item",
      payload: {
        type: "function_call_output",
        id: "synthetic-tool-output",
        call_id: "synthetic-call-1",
        output: "Synthetic causal result",
      },
    },
    {
      timestamp: "2026-11-02T10:55:03.000Z",
      type: "event_msg",
      payload: {
        type: "item_completed",
        turn_id: "synthetic-turn-1",
        item: {
          type: "CommandExecution",
          id: "synthetic-call-1",
          aggregated_output: "Synthetic completed item",
        },
      },
    },
    {
      timestamp: "2026-11-02T10:55:04.000Z",
      type: "event_msg",
      payload: {
        type: "hook_started",
        turn_id: "synthetic-turn-1",
        run: { id: "synthetic-hook", status: "running" },
      },
    },
    {
      timestamp: "2026-11-02T10:55:05.000Z",
      type: "event_msg",
      payload: {
        type: "hook_completed",
        turn_id: "synthetic-turn-1",
        run: { id: "synthetic-hook", status: "completed" },
      },
    },
    {
      timestamp: "2026-11-02T10:56:00.000Z",
      type: "turn_context",
      payload: {
        turn_id: "synthetic-turn-2",
        run_id: "synthetic-run",
        attempt_id: "synthetic-attempt",
        model: "synthetic-codex",
        effort: "high",
      },
    },
    {
      timestamp: "2026-11-02T10:56:01.000Z",
      type: "event_msg",
      payload: {
        type: "user_message",
        turn_id: "synthetic-turn-2",
        message: prompt,
      },
    },
    {
      timestamp: "2026-11-02T10:56:01.000Z",
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        internal_chat_message_metadata_passthrough: {
          turn_id: "synthetic-turn-2",
        },
        content: [{ type: "input_text", text: prompt }],
      },
    },
    {
      timestamp: "2026-11-02T10:56:01.500Z",
      type: "response_item",
      payload: {
        type: "message",
        role: "assistant",
        phase: "commentary",
        turn_id: "synthetic-turn-2",
        content: [
          { type: "output_text", text: "Checking **synthetic progress**." },
        ],
      },
    },
    ...["first", "retry"].map((id) => ({
      timestamp: "2026-11-02T10:56:02.000Z",
      type: "response_item",
      payload: {
        id: "synthetic-final-" + id,
        type: "message",
        turn_id: "synthetic-turn-2",
        role: "assistant",
        phase: "final_answer",
        content: [{ type: "output_text", text: "Synthetic final retry" }],
      },
    })),
  ];
}

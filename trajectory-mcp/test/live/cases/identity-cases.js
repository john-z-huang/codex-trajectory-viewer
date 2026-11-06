import { randomUUID } from "node:crypto";
import { expect, LocalSkip } from "../config/index.js";

export const identityCases = {
  async "identity.natural_and_opaque_reference"(ctx, index, state) {
    const byRef = await ctx.call("get_session", {
      sessionRef: state.session.sessionRef,
      maxBytes: 65536,
    });
    expect(
      byRef.session.sessionId === ctx.targets[index].sessionId &&
        byRef.session.sessionRef === state.session.sessionRef,
      "reference_identity_mismatch",
    );
    const list = await ctx.call("list_sessions", {
      sessionId: ctx.targets[index].sessionId,
      cwd: state.session.cwd ?? undefined,
      maxBytes: 65536,
    });
    expect(
      list.sessions.length > 0 &&
        list.sessions.every(
          (session) => session.sessionId === ctx.targets[index].sessionId,
        ),
      "exact_id_filter_mismatch",
    );
    expect(
      list.sessions.some(
        (session) => session.sessionRef === state.session.sessionRef,
      ),
      "list_reference_mismatch",
    );
    const sourceVerified = await verifySourceIdentity(ctx, index, state);
    const sqliteVerified = await verifySqliteIdentity(ctx, index, state);
    if (!sourceVerified && !sqliteVerified)
      throw new LocalSkip("thread_identity_unavailable");
  },
  async "identity.subagent_parent"(ctx, index, state) {
    if (index === 0) throw new LocalSkip("root_is_not_a_subagent");
    const agent = state.session.agent;
    expect(
      agent &&
        agent.threadId === ctx.targets[index].threadId &&
        agent.parentThreadId === ctx.targets[0].threadId &&
        !agent.conflict,
      "subagent_parent_identity",
    );
    const root = await ctx.state(0);
    // A bounded parent overview cannot prove the absence of omitted children.
    if (root.subagentsComplete)
      expect(
        root.subagents.some(
          (child) => child.sessionId === ctx.targets[index].sessionId,
        ),
        "complete_parent_summary_missing_child",
      );
  },
  async "identity.missing_natural_id"(ctx) {
    await ctx.expectError(
      "get_session",
      { sessionId: `live-negative-${randomUUID()}` },
      "not_found",
    );
  },
  async "identity.duplicate_natural_id"(ctx, index) {
    const listed = await ctx.call("list_sessions", {
      sessionId: ctx.targets[index].sessionId,
      maxBytes: 65536,
    });
    if (listed.total < 2) throw new LocalSkip("target_natural_id_is_unique");
    const result = await ctx.expectError(
      "get_session",
      { sessionId: ctx.targets[index].sessionId, maxBytes: 65536 },
      "ambiguous_session",
    );
    const error = JSON.parse(
      result.content.find((item) => item.type === "text").text,
    ).error;
    expect(
      error.details?.candidateCount === listed.total,
      "ambiguous_candidate_count",
    );
    expect(
      error.details?.candidates?.every(
        (candidate) => candidate.sessionId === ctx.targets[index].sessionId,
      ),
      "ambiguous_candidate_identity",
    );
  },
};

async function verifySourceIdentity(ctx, index, state) {
  const metadata = await ctx.records.readRaw(state, 1);
  const parsed = JSON.parse(metadata.bytes.toString("utf8"));
  expect(
    ["session_meta", "session_meta_entry"].includes(parsed.type),
    "root_metadata_kind",
  );
  expect(
    (parsed.payload?.id ?? parsed.payload?.thread_id) ===
      ctx.targets[index].sessionId,
    "source_session_identity",
  );
  let threadVerified = false;
  if (parsed.payload?.thread_id) {
    expect(
      parsed.payload.thread_id === ctx.targets[index].threadId,
      "source_thread_identity",
    );
    threadVerified = true;
  }
  if (state.session.agent?.threadId) {
    expect(
      state.session.agent.threadId === ctx.targets[index].threadId,
      "agent_thread_identity",
    );
    threadVerified = true;
  }
  return threadVerified;
}

async function verifySqliteIdentity(ctx, index, state) {
  let threadVerified = false;
  if (
    state.sqlite.some(
      (source) => source.table === "threads" && source.available,
    )
  ) {
    const rows = await ctx.records.tableRows(index, state, "threads");
    const row = rows.find((candidate) =>
      candidate.fields.some((field) => field.name === "id"),
    );
    if (rows.length) expect(row, "sqlite_thread_identity_field_missing");
    if (row) {
      const field = row.fields.find((candidate) => candidate.name === "id");
      const value = await ctx.records.readValue(ctx.sqlArgs(state, "threads"), {
        row: row,
        field: field,
      });
      expect(
        value.bytes.toString("utf8") === ctx.targets[index].threadId,
        "sqlite_thread_identity",
      );
      threadVerified = true;
    }
  }
  return threadVerified;
}

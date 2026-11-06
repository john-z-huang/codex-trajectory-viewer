import test from "node:test";
import { getLiveContext } from "./context.js";
import { LIVE_CASES } from "./coverage.js";
import { handlers } from "./handlers.js";
import { classifyMcpFailure, LocalFailure, LocalSkip } from "./safety.js";

// Importing/running this file directly never discovers local sessions.
// Only the explicit, permission-restricted runner can supply this context.
const ctx = getLiveContext();

async function runCase(t, entry, index) {
  const target = index === null ? "all" : index ? `subagent-${index}` : "root";
  await t.test(`${target}/${entry.id}`, async (subtest) => {
    const started = Date.now();
    const row = {
      target,
      case: entry.id,
      original: entry.original + 1,
      mode: entry.mode,
      status: "PASS",
    };
    let failed = false;
    try {
      const handler = handlers[entry.id];
      if (!handler) throw new LocalFailure("missing_live_case_handler");
      if (index === null || entry.id === "identity.duplicate_natural_id")
        await handler(ctx, index);
      else await ctx.withState(index, (state) => handler(ctx, index, state));
    } catch (error) {
      row.status = error instanceof LocalSkip ? "SKIP" : "FAIL";
      row.code =
        error instanceof LocalFailure ? error.code : classifyMcpFailure(error);
      if (row.status === "SKIP") subtest.skip(row.code);
      else failed = true;
    } finally {
      row.durationMs = Date.now() - started;
      ctx.checks.push(row);
      ctx.emit(row);
      ctx.bridge.setMode("normal");
    }
    // node:test records a failed subtest, but no source/error value reaches it.
    if (failed) throw new Error("live_case_failed");
  });
}

test(
  "explicit real-source MCP regression",
  { concurrency: false },
  async (t) => {
    // With isolation:none the open HTTP/stdio handles must close before the
    // test stream can finish. The runner also closes idempotently on failures.
    t.after(() => ctx.close());
    for (const entry of LIVE_CASES.filter((entry) => entry.scope === "global"))
      await runCase(t, entry, null);
    for (let index = 0; index < ctx.targets.length; index++) {
      for (const entry of LIVE_CASES.filter(
        (entry) => entry.scope === "target",
      ))
        await runCase(t, entry, index);
    }
  },
);

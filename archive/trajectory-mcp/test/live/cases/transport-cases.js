import {
  classifyMcpFailure,
  expectBudgetFailure,
  expect,
  LocalFailure,
  LocalSkip,
} from "../config/index.js";

async function rejected(promise, code) {
  try {
    await promise;
  } catch (error) {
    expect(
      classifyMcpFailure(error) === code,
      "transport_error_classification",
    );
    return;
  }
  throw new LocalFailure("expected_transport_rejection");
}

const longQuery = () => ({ cwd: "中".repeat(1500), maxBytes: 2048 });

async function prime(ctx, query = longQuery()) {
  ctx.bridge.setMode("normal");
  const client = new ctx.ApiClient({
    baseUrl: ctx.bridge.url,
    timeoutMs: 300000,
  });
  await client.listSessions(query);
  expect(
    ctx.bridge.state.lastRequest.method === "POST",
    "long_query_not_posted",
  );
  return query;
}

export const transportCases = {
  async "transport.get_and_post_query"(ctx, index) {
    await ctx.call("list_sessions", {
      sessionId: ctx.targets[index].sessionId,
      maxBytes: 65536,
    });
    expect(
      ctx.bridge.state.lastRequest.method === "GET" &&
        !ctx.bridge.state.lastRequest.post,
      "session_list_get_route",
    );
    await ctx.call("list_sessions", { cwd: longQuery().cwd, maxBytes: 65536 });
    const request = ctx.bridge.state.lastRequest;
    expect(
      request.method === "POST" &&
        request.post &&
        request.contentType === "application/json" &&
        JSON.stringify(request.bodyKeys) === '["params"]',
      "long_query_post_route",
    );
  },
  async "transport.base_url_rejections"(ctx) {
    const before = ctx.bridge.state.requests;
    for (const baseUrl of [
      "https://example.invalid",
      "http://user@127.0.0.1:4317",
      "http://127.0.0.1:4317/api",
      "http://127.0.0.1:4317/../api/..",
      "http://127.0.0.1:70000",
      "http://localhost:4317",
      "http://127.0.0.1:4317?x=1",
      "http://127.0.0.1:4317#fragment",
    ]) {
      let code;
      try {
        new ctx.ApiClient({ baseUrl });
      } catch (error) {
        code = classifyMcpFailure(error);
      }
      expect(code === "invalid_server_url", "remote_or_ambiguous_url_accepted");
    }
    expect(
      ctx.bridge.state.requests === before,
      "base_url_validation_performed_http",
    );
  },
  async "transport.post_body_bound_zero_http"(ctx, index, state) {
    const before = ctx.bridge.state.requests;
    const client = new ctx.ApiClient({ baseUrl: ctx.bridge.url });
    await rejected(
      client.sqliteValue(
        state.session.sessionRef,
        "thread_items",
        state.rollout.revision,
        "negative-locator",
        "😀".repeat(140000),
        0,
        2048,
      ),
      "request_too_large",
    );
    expect(ctx.bridge.state.requests === before, "oversize_post_reached_http");
  },
  async "fault.redirect_rejected"(ctx) {
    ctx.bridge.setMode("redirect");
    const before = ctx.bridge.state.forwarded;
    try {
      await rejected(
        new ctx.ApiClient({
          baseUrl: ctx.bridge.url,
          timeoutMs: 5000,
        }).listSessions(longQuery()),
        "redirect_rejected",
      );
      expect(
        ctx.bridge.state.lastRequest.method === "POST",
        "redirect_not_post_request",
      );
      expect(
        ctx.bridge.state.forwarded === before,
        "redirect_followed_upstream",
      );
    } finally {
      ctx.bridge.setMode("normal");
    }
  },
  async "transport.real_budget_error_code"(ctx, index, state) {
    // Establish that this is an actual HTTP budget error, not solely trimming
    // of the duplicated structured/text envelope inside the MCP adapter.
    const client = new ctx.ApiClient({
      baseUrl: ctx.bridge.url,
      timeoutMs: 300000,
    });
    let rejectedCode;
    try {
      await client.overview(state.session.sessionRef, 2048);
    } catch (error) {
      rejectedCode = classifyMcpFailure(error);
    }
    if (!rejectedCode)
      throw new LocalSkip("real_http_overview_fits_minimum_budget");
    expect(
      rejectedCode === "budget_too_small",
      "real_http_budget_error_misclassified",
    );
    const result = await ctx.rawCall("get_session", {
      sessionRef: state.session.sessionRef,
      maxBytes: 2048,
    });
    expect(result.isError, "http_budget_error_not_propagated");
    expectBudgetFailure(result);
  },
  async "fault.body_timeout"(ctx) {
    const query = await prime(ctx);
    ctx.bridge.setMode("hold_body");
    try {
      const pending = new ctx.ApiClient({
        baseUrl: ctx.bridge.url,
        timeoutMs: 1000,
      }).listSessions(query);
      const outcome = pending.then(
        () => "resolved",
        (error) => classifyMcpFailure(error),
      );
      await ctx.bridge.waitForActive(1);
      expect(
        (await outcome) === "server_timeout",
        "body_timeout_misclassified",
      );
    } finally {
      ctx.bridge.setMode("normal");
    }
  },
  async "fault.body_cancellation"(ctx) {
    const query = await prime(ctx);
    ctx.bridge.setMode("hold_body");
    const controller = new AbortController();
    try {
      const pending = new ctx.ApiClient({
        baseUrl: ctx.bridge.url,
        timeoutMs: 5000,
      }).listSessions(query, controller.signal);
      const outcome = pending.then(
        () => "resolved",
        (error) => classifyMcpFailure(error),
      );
      await ctx.bridge.waitForActive(1);
      controller.abort();
      expect(
        (await outcome) === "request_cancelled",
        "body_cancel_misclassified",
      );
    } finally {
      controller.abort();
      ctx.bridge.setMode("normal");
    }
  },
  async "fault.finite_concurrency_and_queue"(ctx) {
    const query = await prime(ctx);
    const client = new ctx.ApiClient({
      baseUrl: ctx.bridge.url,
      timeoutMs: 10000,
      maxConcurrent: 2,
      maxQueue: 1,
    });
    ctx.bridge.setMode("hold_queue");
    const pending = [];
    try {
      pending.push(
        client.listSessions(query),
        client.listSessions(query),
        client.listSessions(query),
      );
      // Attach handlers immediately so cleanup never creates an unhandled rejection.
      const outcomes = pending.map((promise) =>
        promise.then(
          () => true,
          () => false,
        ),
      );
      await ctx.bridge.waitForActive(2);
      expect(ctx.bridge.state.peak === 2, "concurrency_limit_exceeded");
      await rejected(client.listSessions(query), "server_busy");
      ctx.bridge.releaseOne();
      await new Promise((resolve) => setTimeout(resolve, 20));
      ctx.bridge.releaseAll();
      // The third queued request may arrive just after the first release.
      const release = setInterval(() => ctx.bridge.releaseAll(), 10);
      try {
        expect(
          (await Promise.all(outcomes)).every(Boolean),
          "queued_reads_failed",
        );
      } finally {
        clearInterval(release);
      }
      expect(ctx.bridge.state.peak === 2, "queue_exceeded_parallel_limit");
    } finally {
      ctx.bridge.setMode("normal");
      await Promise.allSettled(pending);
    }
  },
};

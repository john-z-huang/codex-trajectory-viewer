import { createServer } from "node:http";
import { LocalFailure, expect } from "./safety.js";

// This bridge never opens a source file. Fault bodies are genuine responses from
// the configured loopback analysis server, retained only in memory for one case.
export async function createAnalysisBridge(backendUrl) {
  const backend = new URL(backendUrl);
  expect(
    backend.protocol === "http:" &&
      backend.hostname === "127.0.0.1" &&
      backend.pathname === "/",
    "proxy_backend_invalid",
  );
  const state = {
    requests: 0,
    forwarded: 0,
    rejected: 0,
    active: 0,
    peak: 0,
    mode: "normal",
    lastRequest: null,
  };
  let cached;
  const holds = new Set();
  const controllers = new Set();
  const server = createServer(async (request, response) => {
    state.requests += 1;
    const requested = new URL(request.url ?? "/", "http://127.0.0.1");
    const routeAllowed =
      request.method === "GET"
        ? /^\/api\/mcp\/sessions(?:\/[A-Za-z0-9_-]+)?$/.test(requested.pathname)
        : request.method === "POST" && requested.pathname === "/api/mcp/query";
    if (!routeAllowed) {
      state.rejected += 1;
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 512 * 1024) {
        response.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const key = `${request.method}:${requested.pathname}${requested.search}:${body.toString("utf8")}`;
    let bodyKeys = [];
    if (request.method === "POST") {
      try {
        bodyKeys = Object.keys(JSON.parse(body.toString("utf8"))).sort();
      } catch {
        response.writeHead(400).end();
        return;
      }
    }
    state.lastRequest = {
      method: request.method,
      post: requested.pathname === "/api/mcp/query",
      contentType: request.headers["content-type"] ?? "",
      bodyBytes: size,
      bodyKeys,
    };
    if (state.mode === "redirect") {
      response
        .writeHead(302, {
          location: `${backend.origin}${requested.pathname}${requested.search}`,
        })
        .end();
      return;
    }
    const controller = new AbortController();
    controllers.add(controller);
    response.on("close", () => controller.abort());
    try {
      let result;
      if (state.mode === "hold_body" || state.mode === "hold_queue") {
        expect(cached && cached.key === key, "fault_cache_mismatch");
        result = cached;
      } else {
        state.forwarded += 1;
        const upstream = await fetch(
          `${backend.origin}${requested.pathname}${requested.search}`,
          {
            method: request.method,
            headers: {
              accept: "application/json",
              ...(request.method === "POST"
                ? { "content-type": "application/json" }
                : {}),
            },
            ...(request.method === "POST" ? { body } : {}),
            redirect: "error",
            signal: controller.signal,
          },
        );
        const bytes = Buffer.from(await upstream.arrayBuffer());
        expect(bytes.length <= 2 * 1024 * 1024, "proxy_response_limit");
        result = { key, status: upstream.status, bytes };
        if (state.mode === "normal") cached = result;
      }
      let bytes = result.bytes;
      if (state.mode === "strip_filters" && result.status === 200) {
        const json = JSON.parse(bytes.toString("utf8"));
        delete json.filters;
        delete json.scan;
        bytes = Buffer.from(JSON.stringify(json));
      }
      if (state.mode === "hold_body" || state.mode === "hold_queue") {
        state.active += 1;
        state.peak = Math.max(state.peak, state.active);
        if (state.mode === "hold_body") {
          response.writeHead(result.status, {
            "content-type": "application/json",
          });
          response.write(bytes.subarray(0, 1));
        }
        await new Promise((resolve) => {
          const release = () => {
            holds.delete(release);
            resolve();
          };
          holds.add(release);
          response.once("close", release);
        });
        state.active -= 1;
        if (response.destroyed) return;
        if (response.headersSent) response.end(bytes.subarray(1));
        else
          response
            .writeHead(result.status, { "content-type": "application/json" })
            .end(bytes);
      } else
        response
          .writeHead(result.status, { "content-type": "application/json" })
          .end(bytes);
    } catch {
      if (!response.headersSent && !response.destroyed)
        response.writeHead(502).end();
      else response.destroy();
    } finally {
      controllers.delete(controller);
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    setMode(mode) {
      expect(
        [
          "normal",
          "redirect",
          "strip_filters",
          "hold_body",
          "hold_queue",
        ].includes(mode),
        "invalid_fault_mode",
      );
      for (const release of [...holds]) release();
      state.mode = mode;
      state.peak = 0;
    },
    releaseOne() {
      holds.values().next().value?.();
    },
    releaseAll() {
      for (const release of [...holds]) release();
    },
    async waitForActive(count) {
      const deadline = Date.now() + 5000;
      while (state.active < count) {
        if (Date.now() > deadline)
          throw new LocalFailure("fault_proxy_not_ready");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    async close() {
      for (const release of [...holds]) release();
      for (const controller of controllers) controller.abort();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      cached = undefined;
    },
  };
}

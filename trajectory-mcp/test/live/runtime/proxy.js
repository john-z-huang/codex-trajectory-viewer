import { createServer } from "node:http";
import { LocalFailure, expect } from "../config/index.js";

// 仅转发本机 analysis 请求，不打开来源文件；故障字节来自真实响应，仅在单个用例内保留。
class AnalysisBridge {
  constructor(backendUrl) {
    this.backend = new URL(backendUrl);
    expect(
      this.backend.protocol === "http:" &&
        this.backend.hostname === "127.0.0.1" &&
        this.backend.pathname === "/",
      "proxy_backend_invalid",
    );
    this.state = {
      requests: 0,
      forwarded: 0,
      rejected: 0,
      active: 0,
      peak: 0,
      mode: "normal",
      lastRequest: null,
    };
    this.holds = new Set();
    this.controllers = new Set();
    this.cached = undefined;
    this.server = createServer((request, response) => {
      void this.handleRequest(request, response);
    });
  }

  async listen() {
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", resolve);
    });
    this.url = "http://127.0.0.1:" + this.server.address().port;
  }

  async readRequest(request, response) {
    const requested = new URL(request.url ?? "/", "http://127.0.0.1");
    const routeAllowed =
      request.method === "GET"
        ? /^\/api\/mcp\/sessions(?:\/[A-Za-z0-9_-]+)?$/.test(requested.pathname)
        : request.method === "POST" && requested.pathname === "/api/mcp/query";
    if (!routeAllowed) {
      this.state.rejected += 1;
      response.writeHead(404).end();
      return null;
    }
    const body = await this.readBody(request, response);
    if (body === null) return null;
    let bodyKeys = [];
    if (request.method === "POST") {
      try {
        bodyKeys = Object.keys(JSON.parse(body.toString("utf8"))).sort();
      } catch {
        response.writeHead(400).end();
        return null;
      }
    }
    this.state.lastRequest = {
      method: request.method,
      post: requested.pathname === "/api/mcp/query",
      contentType: request.headers["content-type"] ?? "",
      bodyBytes: body.length,
      bodyKeys,
    };
    const key =
      request.method +
      ":" +
      requested.pathname +
      requested.search +
      ":" +
      body.toString("utf8");
    return { requested, body, key };
  }

  async readBody(request, response) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 512 * 1024) {
        response.writeHead(413).end();
        return null;
      }
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  async handleRequest(request, response) {
    this.state.requests += 1;
    const input = await this.readRequest(request, response);
    if (!input) return;
    if (this.state.mode === "redirect") {
      response
        .writeHead(302, {
          location:
            this.backend.origin +
            input.requested.pathname +
            input.requested.search,
        })
        .end();
      return;
    }
    const controller = new AbortController();
    this.controllers.add(controller);
    response.on("close", () => controller.abort());
    try {
      const result = await this.fetchOrReplay(
        request,
        input,
        controller.signal,
      );
      await this.deliverResponse(response, {
        ...result,
        bytes: this.filteredBytes(result),
      });
    } catch {
      // 转发错误不泄漏上游正文或堆栈；已有响应只能销毁连接。
      if (!response.headersSent && !response.destroyed)
        response.writeHead(502).end();
      else response.destroy();
    } finally {
      this.controllers.delete(controller);
    }
  }

  async fetchOrReplay(request, input, signal) {
    if (this.state.mode === "hold_body" || this.state.mode === "hold_queue") {
      expect(
        this.cached && this.cached.key === input.key,
        "fault_cache_mismatch",
      );
      return this.cached;
    }
    this.state.forwarded += 1;
    const upstream = await fetch(
      this.backend.origin + input.requested.pathname + input.requested.search,
      {
        method: request.method,
        headers: {
          accept: "application/json",
          ...(request.method === "POST"
            ? { "content-type": "application/json" }
            : {}),
        },
        ...(request.method === "POST" ? { body: input.body } : {}),
        redirect: "error",
        signal,
      },
    );
    const bytes = Buffer.from(await upstream.arrayBuffer());
    expect(bytes.length <= 2 * 1024 * 1024, "proxy_response_limit");
    const result = { key: input.key, status: upstream.status, bytes };
    if (this.state.mode === "normal") this.cached = result;
    return result;
  }

  filteredBytes(result) {
    if (this.state.mode !== "strip_filters" || result.status !== 200)
      return result.bytes;
    const json = JSON.parse(result.bytes.toString("utf8"));
    delete json.filters;
    delete json.scan;
    return Buffer.from(JSON.stringify(json));
  }

  async deliverResponse(response, result) {
    const held =
      this.state.mode === "hold_body" || this.state.mode === "hold_queue";
    if (held) {
      this.state.active += 1;
      this.state.peak = Math.max(this.state.peak, this.state.active);
      if (this.state.mode === "hold_body") {
        response.writeHead(result.status, {
          "content-type": "application/json",
        });
        response.write(result.bytes.subarray(0, 1));
      }
      await this.waitForRelease(response);
      this.state.active -= 1;
      if (response.destroyed) return;
    }
    if (response.headersSent) response.end(result.bytes.subarray(1));
    else
      response
        .writeHead(result.status, { "content-type": "application/json" })
        .end(result.bytes);
  }

  waitForRelease(response) {
    return new Promise((resolve) => {
      const release = () => {
        this.holds.delete(release);
        resolve();
      };
      this.holds.add(release);
      response.once("close", release);
    });
  }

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
    this.releaseAll();
    this.state.mode = mode;
    this.state.peak = 0;
  }

  releaseOne() {
    this.holds.values().next().value?.();
  }
  releaseAll() {
    for (const release of [...this.holds]) release();
  }

  async waitForActive(count) {
    const deadline = Date.now() + 5000;
    while (this.state.active < count) {
      if (Date.now() > deadline)
        throw new LocalFailure("fault_proxy_not_ready");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  async close() {
    this.releaseAll();
    for (const controller of this.controllers) controller.abort();
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
    this.cached = undefined;
  }
}

export async function createAnalysisBridge(backendUrl) {
  const bridge = new AnalysisBridge(backendUrl);
  await bridge.listen();
  return bridge;
}

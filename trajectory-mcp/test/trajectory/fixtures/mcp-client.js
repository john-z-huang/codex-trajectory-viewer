import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  rolloutRevision,
  sessionRef,
  sqliteRevision,
  summary,
} from "./mcp-records.js";
import {
  overviewResponse,
  rawResponse,
  rolloutPageResponse,
} from "./mcp-rollout-responses.js";
import {
  sqlitePageResponse,
  sqliteValueResponse,
} from "./mcp-sqlite-responses.js";

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function logicalRequest(request, fixture, response) {
  const actualUrl = new URL(request.url ?? "/", fixture.baseUrl);
  let url = actualUrl;
  let body;
  if (request.method === "POST") {
    if (actualUrl.pathname !== "/api/mcp/query") {
      sendJson(response, 404, { error: "missing", code: "not_found" });
      return null;
    }
    body = await parseQueryBody(request, response);
    if (!body) return null;
    const pathname =
      body.sessionRef === undefined
        ? "/api/mcp/sessions"
        : `/api/mcp/sessions/${encodeURIComponent(body.sessionRef)}`;
    url = new URL(pathname, fixture.baseUrl);
    for (const [key, value] of Object.entries(body.params))
      if (typeof value === "string") url.searchParams.set(key, value);
  }
  fixture.requests.push({
    method: request.method,
    pathname: actualUrl.pathname,
    contentType: request.headers["content-type"],
    body,
  });
  return url;
}

function sessionList(url, fixture) {
  let sessions = [summary];
  if (url.searchParams.get("sessionId") === "missing") sessions = [];
  else if (fixture.mode === "ambiguous")
    sessions = [
      summary,
      {
        ...summary,
        sessionRef: "opaque_ref_2",
        cwd: "/fixtures/other-project",
      },
    ];
  return { sessions, total: sessions.length, nextCursor: null };
}

function sendSessions(url, response, fixture) {
  if (fixture.mode === "redirect") {
    response
      .writeHead(302, { location: "http://example.com/api/mcp/sessions" })
      .end();
    return;
  }
  if (fixture.mode === "budget") {
    sendJson(response, 413, {
      error: "Response metadata is too large.",
      code: "budget_too_small",
    });
    return;
  }
  if (fixture.mode === "delayed") {
    fixture.timers.push(
      setTimeout(
        () =>
          sendJson(response, 200, {
            sessions: [summary],
            total: 1,
            nextCursor: null,
          }),
        1400,
      ),
    );
    return;
  }
  if (fixture.mode === "partial") {
    response.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
    });
    response.write("{");
    fixture.timers.push(
      setTimeout(() => {
        if (!response.destroyed)
          response.end('"sessions":[],"total":0,"nextCursor":null}');
      }, 1400),
    );
    return;
  }
  sendJson(response, 200, sessionList(url, fixture));
}

function sendView(url, response, mode) {
  const params = url.searchParams;
  switch (params.get("view")) {
    case "overview":
      return sendJson(response, 200, overviewResponse());
    case "page":
      if (mode === "stale")
        return sendJson(response, 409, {
          error: "The rollout changed.",
          code: "stale_revision",
        });
      return sendJson(response, 200, rolloutPageResponse(params, mode));
    case "raw":
      return sendJson(response, 200, rawResponse(params, mode));
    case "search":
      return sendJson(response, 200, {
        revision: rolloutRevision,
        lineNumber: params.get("q") === "needle" ? 2 : null,
      });
    case "sqlite":
      return sendJson(response, 200, sqlitePageResponse(params, mode));
    case "history-search":
      return sendJson(response, 200, {
        source: "sqlite",
        table: "thread_items",
        revision: sqliteRevision,
        rowIndex: 1,
        totalRows: 1,
        done: false,
      });
    case "sqlite-value":
      return sendJson(response, 200, sqliteValueResponse(params, mode));
    default:
      return sendJson(response, 400, {
        error: "unknown view",
        code: "invalid_input",
      });
  }
}

async function handleRequest(request, response, fixture) {
  const url = await logicalRequest(request, fixture, response);
  if (!url) return;
  if (url.pathname === "/api/mcp/sessions")
    return sendSessions(url, response, fixture);
  const lengths = { zeroRaw: 721, zeroSqlite: 601, blobPreviewBudget: 469 };
  const reference = lengths[fixture.mode]
    ? "s".repeat(lengths[fixture.mode])
    : sessionRef;
  if (url.pathname !== `/api/mcp/sessions/${reference}`)
    return sendJson(response, 404, { error: "missing", code: "not_found" });
  sendView(url, response, fixture.mode);
}

export async function createHttpFixture(t, mode = "normal") {
  const fixture = { mode, requests: [], timers: [], baseUrl: "" };
  const server = createServer((request, response) => {
    void handleRequest(request, response, fixture);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  fixture.baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    fixture.timers.forEach(clearTimeout);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return fixture;
}

export async function createMcpFixture(t, mode = "normal") {
  const fixture = await createHttpFixture(t, mode);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../../../dist/index.js", import.meta.url))],
    cwd: fileURLToPath(new URL("../../..", import.meta.url)),
    env: {
      ...process.env,
      CTV_MCP_SERVER_URL: fixture.baseUrl,
      CTV_MCP_TIMEOUT_MS: "10000",
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "trajectory-mcp-test", version: "0.1.0" });
  t.after(() => client.close());
  await client.connect(transport);
  return Object.assign(fixture, { client });
}

export function toolError(result) {
  return JSON.parse(result.content[0].text).error;
}

async function parseQueryBody(request, response) {
  let body;
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    sendJson(response, 400, {
      error: "invalid JSON body",
      code: "invalid_input",
    });
    return null;
  }
  if (!body || typeof body.params !== "object" || Array.isArray(body.params)) {
    sendJson(response, 400, {
      error: "invalid query envelope",
      code: "invalid_input",
    });
    return null;
  }
  return body;
}

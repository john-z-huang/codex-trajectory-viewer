import { RecordReader } from "../sources/index.js";
import { LIMITS } from "../config/index.js";
export { LIMITS } from "../config/index.js";
import { fileURLToPath } from "node:url";
import { createAnalysisBridge } from "./proxy.js";
import {
  classifyMcpFailure,
  cleanEnvironment,
  expect,
  LocalFailure,
  LocalSkip,
  TOOLS,
} from "../config/index.js";

let currentContext;
export function setLiveContext(context) {
  currentContext = context;
}
export function getLiveContext() {
  expect(currentContext, "live_runner_required");
  return currentContext;
}

export class LiveContext {
  constructor(config, base) {
    this.config = config;
    this.base = base;
    this.targets = [config.targets.root, ...config.targets.subagents];
    this.states = new Map();
    this.records = new RecordReader(this);
    this.checks = [];
    this.retryCount = 0;
    this.calls = Object.fromEntries(TOOLS.map((name) => [name, 0]));
  }

  async open() {
    await this.startBackend();
    await this.connectSdk();
  }

  async startBackend() {
    // 仅显式 real runner 会进入这里；默认合成单测不要求 Server 构建产物。
    const { createAppServer } =
      await import("../../../../trajectory-server/server-dist/index.js");
    this.app = createAppServer({
      home: this.config.home,
      sqliteHome: this.config.sqliteHome,
    });
    await new Promise((resolve, reject) => {
      this.app.once("error", reject);
      this.app.listen(0, "127.0.0.1", resolve);
    });
    this.bridge = await createAnalysisBridge(
      `http://127.0.0.1:${this.app.address().port}`,
    );
  }

  async connectSdk() {
    const [{ Client }, { StdioClientTransport }, { TrajectoryApiClient }] =
      await Promise.all([
        import("@modelcontextprotocol/sdk/client/index.js"),
        import("@modelcontextprotocol/sdk/client/stdio.js"),
        import("../../../dist/api-client.js"),
      ]);
    this.ApiClient = TrajectoryApiClient;
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        "--permission",
        "--allow-fs-read=*",
        fileURLToPath(new URL("../../../dist/index.js", import.meta.url)),
      ],
      env: {
        ...cleanEnvironment(),
        TMPDIR: `${this.base}/runtime`,
        CTV_MCP_MANAGE_SERVER: "0",
        CTV_MCP_SERVER_URL: this.bridge.url,
        CTV_MCP_TIMEOUT_MS: "300000",
      },
      stderr: "pipe",
    });
    transport.stderr?.resume();
    this.client = new Client({
      name: "explicit-real-regression",
      version: "1.0.0",
    });
    await this.client.connect(transport);
  }

  async close() {
    // 一个资源关闭失败时仍回收本次创建的其余资源；用例失败由独立 reporter 保留。
    await this.client?.close().catch(() => undefined);
    await this.bridge?.close().catch(() => undefined);
    this.app?.closeAllConnections();
    if (this.app?.listening)
      await new Promise((resolve) => this.app.close(resolve));
    this.states.clear();
    this.records.clear();
  }

  async rawCall(name, args) {
    expect(Object.hasOwn(this.calls, name), "unknown_test_tool");
    this.calls[name] += 1;
    try {
      return await this.client.callTool({ name, arguments: args }, undefined, {
        timeout: 300000,
      });
    } catch (error) {
      throw new LocalFailure(classifyMcpFailure(error));
    }
  }

  async call(name, args) {
    const result = await this.rawCall(name, args);
    if (result.isError) throw new LocalFailure(classifyMcpFailure(result));
    expect(result.structuredContent, "missing_structured_content");
    expect(
      Buffer.byteLength(JSON.stringify(result)) <= (args.maxBytes ?? 16384),
      "mcp_response_over_budget",
    );
    const text = result.content.find((item) => item.type === "text");
    expect(
      text &&
        JSON.stringify(JSON.parse(text.text)) ===
          JSON.stringify(result.structuredContent),
      "text_structured_mismatch",
    );
    return result.structuredContent;
  }

  async expectError(name, args, code) {
    const result = await this.rawCall(name, args);
    expect(
      result.isError === true && !result.structuredContent,
      "expected_tool_error",
    );
    expect(classifyMcpFailure(result) === code, "unexpected_tool_error_code");
    return result;
  }

  async state(index, refresh = false) {
    if (refresh || !this.states.has(index)) {
      const state = await this.call("get_session", {
        sessionId: this.targets[index].sessionId,
        maxBytes: 65536,
      });
      expect(
        state.session.sessionId === this.targets[index].sessionId,
        "session_identity_mismatch",
      );
      this.states.set(index, state);
      this.records.clear(index);
    }
    return this.states.get(index);
  }

  async withState(index, fn) {
    for (let attempt = 0; attempt < LIMITS.staleAttempts; attempt++) {
      try {
        return await fn(await this.state(index));
      } catch (error) {
        if (
          error.code !== "stale_revision" ||
          attempt + 1 === LIMITS.staleAttempts
        )
          throw error;
        this.retryCount += 1;
        await this.state(index, true);
      }
    }
    throw new LocalFailure("stale_retry_exhausted");
  }

  jsonArgs(state) {
    return {
      sessionRef: state.session.sessionRef,
      revision: state.rollout.revision,
    };
  }
  sqlArgs(state, table) {
    const source = state.sqlite.find((item) => item.table === table);
    if (!source?.available || !source.revision)
      throw new LocalSkip("sqlite_source_unavailable");
    return {
      sessionRef: state.session.sessionRef,
      revision: source.revision,
      table,
    };
  }
}

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import {
  CodexAppServerProtocolImpl,
  type ClientRequest,
  type ClientResponses,
  type Params,
} from "../codex-app-server-protocol-impl/index.js";

const allowed = [
  "thread/list",
  "thread/read",
  "thread/turns/list",
  "thread/items/list",
  "thread/goal/get",
  "thread/attachment/list",
] as const satisfies readonly (keyof ClientResponses)[];
type Method = (typeof allowed)[number];
export interface Queries {
  request<M extends Method>(
    method: M,
    params: Params<M>,
  ): Promise<ClientResponses[M]>;
}
export interface ClientOptions {
  home: string;
  sqliteHome: string;
  binary?: string;
  timeoutMs?: number;
}
export class HistoryError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}

// 只传递服务所需的进程环境，不继承模型凭据、远程控制地址或父进程的日志配置。
function launch(options: ClientOptions) {
  const args = ["app-server", "--stdio"];
  for (const setting of [
    "analytics.enabled=false",
    "features.plugins=false",
    "features.statsig_gates=false",
    'otel.exporter="none"',
    'otel.trace_exporter="none"',
    'otel.metrics_exporter="none"',
  ]) {
    args.push("-c", setting);
  }
  return spawn(options.binary ?? "codex", args, {
    cwd: options.home,
    env: {
      PATH: process.env.PATH,
      HOME: options.home,
      TMPDIR: process.env.TMPDIR,
      CODEX_HOME: options.home,
      CODEX_SQLITE_HOME: options.sqliteHome,
      CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: "1",
      // 禁止服务的默认远端模型刷新，查询历史无需模型服务。
      OPENAI_BASE_URL: "http://127.0.0.1:1/v1",
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      ALL_PROXY: "http://127.0.0.1:1",
    },
    stdio: "pipe",
    windowsHide: true,
  });
}
class Connection {
  private child: ChildProcessWithoutNullStreams;
  private protocol = new CodexAppServerProtocolImpl(
    (message) => this.send(message),
    {
      request: (request) =>
        this.protocol.reject(request, {
          code: -32601,
          message: "Unsupported request",
        }),
      notification: () => {},
    },
  );
  private nextId = 0;
  private ended = false;
  readonly ready: Promise<void>;
  readonly closed: Promise<void>;
  constructor(
    private options: ClientOptions,
    private detach: () => void,
  ) {
    const child = (this.child = launch(options));
    this.closed = new Promise<void>((resolve) =>
      child.once("close", () => resolve()),
    );
    child.stderr.resume();
    const failed = () =>
      this.stop(new HistoryError("Codex App Server 连接中断，请重试。", 503));
    child.once("error", () =>
      this.stop(
        new HistoryError("无法启动 Codex CLI，请检查安装和数据目录。", 503),
      ),
    );
    child.once("close", failed);
    child.stdin.on("error", failed);
    child.stdout.on("error", failed);
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("error", failed);
    lines.on("line", (line) => this.receive(line));
    this.ready = this.call("initialize", {
      clientInfo: {
        name: "codex_trajectory_viewer",
        version: "0.1.2",
        title: null,
      },
      // thread/list 的 ancestorThreadId 需要显式启用，查询白名单不变。
      capabilities: { experimentalApi: true, requestAttestation: false },
    })
      .then((result) => {
        if (typeof result?.userAgent !== "string")
          throw new HistoryError("Codex App Server 初始化响应异常。");
        this.protocol.notify({ method: "initialized" });
      })
      .catch((error: unknown) => {
        this.stop();
        throw error;
      });
  }
  private send(value: unknown) {
    if (this.ended) throw new HistoryError("服务已关闭", 503);
    this.child.stdin.write(JSON.stringify(value) + "\n");
  }
  private receive(line: string) {
    if (this.ended) return;
    try {
      this.protocol.receive(JSON.parse(line));
    } catch {
      this.stop(new HistoryError("Codex App Server 响应格式异常。"));
    }
  }
  async call<M extends Method | "initialize">(
    method: M,
    params: Params<M>,
  ): Promise<ClientResponses[M]> {
    if (this.ended) throw new HistoryError("服务已关闭", 503);
    const timer = setTimeout(
      () => this.stop(new HistoryError("Codex 历史查询超时，请重试。", 504)),
      this.options.timeoutMs ?? 30000,
    );
    try {
      const request = { method, id: ++this.nextId, params } as Extract<
        ClientRequest,
        { method: M }
      >;
      return await this.protocol.request(request);
    } catch (error) {
      if (error instanceof HistoryError) throw error;
      throw new HistoryError("Codex 无法读取此项，请检查 CLI 版本或刷新会话。");
    } finally {
      clearTimeout(timer);
    }
  }
  stop(error = new HistoryError("服务已关闭", 503)) {
    if (this.ended) return;
    this.ended = true;
    this.detach();
    this.protocol.disconnect(error);
    this.child.stdin.end();
    const force = setTimeout(() => this.child.kill("SIGKILL"), 2000);
    force.unref();
    void this.closed.then(() => clearTimeout(force));
  }
}
export class CodexClient implements Queries {
  private connection?: Connection;
  private stopping = false;
  private closing = Promise.resolve();
  constructor(private options: ClientOptions) {}
  async request<M extends Method>(
    method: M,
    params: Params<M>,
  ): Promise<ClientResponses[M]> {
    if (!allowed.includes(method))
      throw new HistoryError("禁止该协议方法。", 403);
    await this.closing;
    if (this.stopping) throw new HistoryError("服务已关闭", 503);
    const connection = (this.connection ??= new Connection(this.options, () => {
      this.connection = undefined;
      this.closing = connection.closed;
    }));
    await connection.ready;
    const result = await connection.call(method, params);
    if (
      !result ||
      typeof result !== "object" ||
      (method.endsWith("/list") &&
        (!("data" in result) || !Array.isArray(result.data)))
    )
      throw new HistoryError("不兼容的历史响应。");
    return result;
  }
  close() {
    this.stopping = true;
    this.connection?.stop();
    return this.closing;
  }
}

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "./mcp-server.js";
import {
  makeServerOptionsFromEnv,
  TrajectoryApiClient,
} from "./trajectory/index.js";
import { managedMode, ServerLifecycle } from "./lifecycle/index.js";

async function run(): Promise<void> {
  const options = makeServerOptionsFromEnv();
  const lifecycle = managedMode()
    ? new ServerLifecycle({ baseUrl: options.baseUrl })
    : undefined;
  const client = new TrajectoryApiClient({
    ...options,
    beforeRequest: lifecycle ? (signal) => lifecycle.ensure(signal) : undefined,
  });
  const server = createMcpServer(client, lifecycle);
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
  });
  const removeShutdownListeners = bindShutdown(transport);
  try {
    await server.connect(transport);
    await closed;
  } finally {
    removeShutdownListeners();
    await lifecycle?.close();
    await server.close();
  }
}

function bindShutdown(transport: StdioServerTransport): () => void {
  const close = () => {
    void transport.close();
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  process.stdin.once("end", close);
  return () => {
    process.removeListener("SIGINT", close);
    process.removeListener("SIGTERM", close);
    process.stdin.removeListener("end", close);
  };
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`trajectory-mcp: ${message}\n`);
  process.exitCode = 1;
});

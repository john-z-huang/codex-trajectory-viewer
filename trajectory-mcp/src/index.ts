import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "./mcp-server.js";

async function run(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  const closed = new Promise<void>((resolve) => {
    transport.onclose = () => resolve();
  });
  const close = () => {
    void transport.close();
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  await server.connect(transport);
  await closed;
  process.removeListener("SIGINT", close);
  process.removeListener("SIGTERM", close);
  await server.close();
}

run().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`trajectory-mcp: ${message}\n`);
  process.exitCode = 1;
});

export interface McpServerOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetcher?: typeof fetch;
  maxConcurrent?: number;
  maxQueue?: number;
  beforeRequest?: (signal: AbortSignal) => Promise<void>;
}

function readPositiveInteger(
  value: string | undefined,
  bounds: { fallback: number; minimum: number; maximum: number },
): number {
  const { fallback, minimum, maximum } = bounds;
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= minimum && parsed <= maximum
    ? parsed
    : fallback;
}

export function makeServerOptionsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): Required<Pick<McpServerOptions, "baseUrl" | "timeoutMs">> {
  return {
    baseUrl: env.CTV_MCP_SERVER_URL ?? "http://127.0.0.1:4317",
    timeoutMs: readPositiveInteger(env.CTV_MCP_TIMEOUT_MS, {
      fallback: 30000,
      minimum: 1000,
      maximum: 300000,
    }),
  };
}

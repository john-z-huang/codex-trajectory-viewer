export interface WebConfig {
  webPort: number;
  apiPort: number;
}

export function parsePort(value: string | number | undefined, name: string, fallback: number): number {
  const candidate = value ?? fallback;
  if ((typeof candidate === "string" && !/^\d+$/.test(candidate)) || !Number.isSafeInteger(Number(candidate)) || Number(candidate) < 1 || Number(candidate) > 65535) {
    throw new Error(name + " 必须是 1–65535 之间的整数端口");
  }
  return Number(candidate);
}

export function readWebConfig(environment: Record<string, string | undefined> = process.env): WebConfig {
  const config = {
    webPort: parsePort(environment.CTV_LOG_WEB_PORT, "CTV_LOG_WEB_PORT", 5174),
    apiPort: parsePort(environment.CTV_LOG_VIEWER_PORT, "CTV_LOG_VIEWER_PORT", 4318),
  };
  if (config.webPort === config.apiPort) throw new Error("CTV_LOG_WEB_PORT 与 CTV_LOG_VIEWER_PORT 必须使用不同端口");
  return config;
}

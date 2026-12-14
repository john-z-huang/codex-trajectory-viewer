const SESSION_VIEWS = new Set<string | null>([
  "window",
  "page",
  "raw",
  "download",
  "search",
  "history",
  "history-search",
]);

/**
 * 把请求路径映射为固定诊断路由标签。
 */
export function routeForRequest(
  pathname: string,
  view: string | null,
  method: string,
): string {
  if (pathname === "/api/logs") return "logs_ingest";
  if (method !== "GET") return "method_not_allowed";
  if (pathname === "/api/sessions") return "sessions_list";
  if (pathname.startsWith("/api/sessions/")) {
    if (view && SESSION_VIEWS.has(view))
      return `sessions_${view.replace("-", "_")}`;
    return "sessions_detail";
  }
  if (pathname.startsWith("/api/")) return "unknown_api";
  return "static";
}

/**
 * 在正文预算内解析 JSON 并保留可读输入错误。
 */
export async function readJsonBody(
  request: AsyncIterable<Uint8Array> & {
    iterator?: (options: {
      destroyOnReturn: boolean;
    }) => AsyncIterator<Uint8Array>;
    resume?: () => void;
  },
  maxBytes = 64 * 1024,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  const iterator =
    typeof request.iterator === "function"
      ? request.iterator({ destroyOnReturn: false })
      : request[Symbol.asyncIterator]();
  while (true) {
    const next = await iterator.next();
    if (next.done) break;
    const chunk = next.value;
    size += chunk.byteLength;
    if (size > maxBytes) {
      request.resume?.();
      throw Object.assign(new Error("payload_too_large"), {
        code: "payload_too_large",
      });
    }
    chunks.push(Buffer.from(chunk));
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("invalid_json"), { code: "invalid_json" });
  }
}

/**
 * 校验本机上报的 Origin 与 Host 关系。
 */
export function isAllowedLogOrigin(request: {
  headers: Record<string, string | string[] | undefined>;
}): boolean {
  const rawOrigin = request.headers.origin;
  const rawHost = request.headers.host;
  if (
    typeof rawOrigin !== "string" ||
    typeof rawHost !== "string" ||
    rawOrigin.length > 255 ||
    rawHost.length > 255
  )
    return false;
  try {
    const origin = new URL(rawOrigin);
    const host = new URL(`http://${rawHost}`);
    return (
      isLoopback(host) &&
      isLoopback(origin) &&
      origin.protocol === "http:" &&
      origin.origin === rawOrigin &&
      origin.host.toLowerCase() === rawHost.toLowerCase()
    );
  } catch {
    return false;
  }
}

function isLoopback(url: URL): boolean {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
  );
}

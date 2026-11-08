import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  routeForRequest,
  type AppLogger,
  type LoggerContext,
} from "../logger.js";

export interface RequestObservation {
  context: LoggerContext & { request_id: string };
  route: string;
}

type Outcome = "sent" | "aborted" | "failed";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function operationId(request: IncomingMessage, url: URL) {
  const header = request.headers["x-operation-id"];
  const value =
    typeof header === "string" ? header : url.searchParams.get("operation_id");
  return typeof value === "string" && UUID_RE.test(value) ? value : undefined;
}

function statusClassification(status: number) {
  if (status === 409) return "expected_stale";
  if (status >= 500) return "server_error";
  if (status >= 400) return "client_error";
  return "normal";
}

function terminalEvent(outcome: Outcome, status: number) {
  if (outcome === "aborted") return "http_request_aborted";
  if (outcome === "failed" || status >= 500) return "http_request_failed";
  return "http_request_terminal";
}

function responseByteCounter(response: ServerResponse) {
  let bytes = 0;
  const addBytes = (chunk: unknown) => {
    if (typeof chunk === "string") bytes += Buffer.byteLength(chunk);
    else if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array)
      bytes += chunk.byteLength;
  };
  // Proxy 保留 Node 响应方法的重载、返回值和 callback 调用语义，只累计字节数。
  response.write = new Proxy(response.write.bind(response), {
    apply(target, receiver, args: unknown[]) {
      addBytes(args[0]);
      return Reflect.apply(target, receiver, args);
    },
  });
  response.end = new Proxy(response.end.bind(response), {
    apply(target, receiver, args: unknown[]) {
      if (args[0] !== undefined) addBytes(args[0]);
      return Reflect.apply(target, receiver, args);
    },
  });
  return () => bytes;
}

function attachTimingHeader(
  response: ServerResponse,
  requestId: string,
  startedAt: number,
) {
  response.writeHead = new Proxy(response.writeHead.bind(response), {
    apply(target, receiver, args: unknown[]) {
      if (!response.headersSent) {
        const serverMs = Math.max(0, Math.round(performance.now() - startedAt));
        response.setHeader("X-Request-Id", requestId);
        response.setHeader("Server-Timing", `app;dur=${serverMs}`);
      }
      return Reflect.apply(target, receiver, args);
    },
  });
}

function terminalRecorder(
  logger: AppLogger,
  observation: RequestObservation,
  response: ServerResponse,
) {
  const startedAt = performance.now();
  const bytes = responseByteCounter(response);
  let terminal = false;
  attachTimingHeader(response, observation.context.request_id, startedAt);
  return (outcome: Outcome) => {
    if (terminal) return;
    terminal = true;
    const status = response.statusCode;
    logger.emit(
      terminalEvent(outcome, status),
      {
        route: observation.route,
        status,
        bytes: bytes(),
        duration_ms: Math.max(0, Math.round(performance.now() - startedAt)),
        outcome,
        classification: statusClassification(status),
      },
      observation.context,
    );
  };
}

export function observeRequest(
  {
    request,
    response,
    url,
  }: { request: IncomingMessage; response: ServerResponse; url: URL },
  logger?: AppLogger,
): RequestObservation | null {
  if (!logger || url.pathname.startsWith("/api/logs")) return null;
  const observation = {
    route: routeForRequest(
      url.pathname,
      url.searchParams.get("view"),
      request.method ?? "GET",
    ),
    context: {
      request_id: randomUUID(),
      operation_id: operationId(request, url),
    },
  };
  const finish = terminalRecorder(logger, observation, response);
  response.once("finish", () => finish("sent"));
  response.once("close", () =>
    finish(response.writableFinished ? "sent" : "aborted"),
  );
  response.once("error", () => finish("failed"));
  request.once("aborted", () => finish("aborted"));
  return observation;
}

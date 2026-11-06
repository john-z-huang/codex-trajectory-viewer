/**
 * 定义 MCP HTTP 请求上下文与基础响应封装。
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { AnalysisError } from "./protocol.js";
import { type AnalysisSQLiteStore } from "./sqlite/index.js";
import type { RolloutReaderStore } from "../rollout-reader.js";
import type { SQLiteSnapshotOptions } from "../sqlite-snapshot.js";
import type { Session } from "../types.js";
import type { AnalysisTokens } from "./protocol.js";
export interface AnalysisApiOptions {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  home: string;
  reader: RolloutReaderStore;
  sqliteOptions: SQLiteSnapshotOptions;
}
/**
 * 读取可选查询参数并约束长度。
 */
export function optional(
  url: URL,
  name: string,
  maxLength = 16384,
): string | null {
  const value = url.searchParams.get(name);
  if (name === "q" && value === "") return null;
  if (value !== null && (!value || value.length > maxLength))
    throw new AnalysisError(400, "invalid_input", `${name} 长度无效。`);
  return value;
}
/**
 * 发送 JSON 响应并保持明确的媒体类型。
 */
export function send(response: ServerResponse, status: number, body: unknown) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}
export interface AnalysisContext extends AnalysisApiOptions {
  tokens: AnalysisTokens;
  sqlite: AnalysisSQLiteStore;
  signal: AbortSignal;
  maxBytes: number;
  sessions: Session[];
}
export interface AnalysisSessionContext extends AnalysisContext {
  session: Session;
}

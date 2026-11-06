/**
 * 从有界字段块中增量读取最后一个顶层 JSON type。
 */
import { AnalysisError } from "../../protocol.js";
import { JsonTypeValidator } from "./validator.js";
export { JSON_STREAM_MAX_DEPTH } from "./validator.js";
export const JSON_STREAM_CHUNK_BYTES = 16 * 1024;
// 回调只读取已验证会话和字段的有界片段，不打开源 SQLite 连接。
/**
 * 分块验证完整 JSON 并提取最后一个顶层 type。
 */
export function readJsonTopType(
  read: (offset: number, length: number) => Buffer,
  byteLength: number,
): { valid: boolean; type: string | null } {
  const parser = new JsonTypeValidator();
  const decoder = new TextDecoder("utf-8");
  for (let offset = 0; offset < byteLength;) {
    const requested = Math.min(JSON_STREAM_CHUNK_BYTES, byteLength - offset);
    const bytes = read(offset, requested);
    if (!bytes.length || bytes.length > requested)
      throw new AnalysisError(
        503,
        "source_unavailable",
        "SQLite JSON 分块读取不完整。",
      );
    parser.feed(decoder.decode(bytes, { stream: true }));
    offset += bytes.length;
  }
  parser.feed(decoder.decode());
  return parser.finish();
}

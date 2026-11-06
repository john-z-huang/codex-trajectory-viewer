import { resultParts, errorResponse } from "../shared/tool-results.js";
import { MIN_MAX_BYTES, MAX_MAX_BYTES } from "../shared/response-budget.js";
import { asRecord, type JsonRecord } from "../shared/json-record.js";

interface SourceChunk {
  value: string;
  offset: number;
}

function sourceChunk(
  data: JsonRecord,
  field: "raw" | "chunk",
): SourceChunk | undefined {
  const value = data[field];
  if (typeof value !== "string" || value.length === 0) return undefined;
  if (typeof data.offset !== "number" || typeof data.nextOffset !== "number")
    return undefined;
  return { value, offset: data.offset };
}

function utf8Prefix(value: string, maxBytes: number): string {
  if (maxBytes <= 0) return "";
  let prefix = "";
  let bytes = 0;
  for (const character of value) {
    const width = Buffer.byteLength(character, "utf8");
    if (bytes + width > maxBytes) break;
    prefix += character;
    bytes += width;
  }
  return prefix;
}

function cutBase64(value: string, maxSourceBytes: number): string {
  const maxChars = Math.floor(Math.max(0, maxSourceBytes) / 3) * 4;
  return value.slice(0, maxChars);
}

function shortenRawLine(data: JsonRecord, source: SourceChunk): boolean {
  const { value: raw, offset } = source;
  const shortened = utf8Prefix(
    raw,
    Math.max(0, Math.floor(Buffer.byteLength(raw, "utf8") / 2)),
  );
  // 继续读取的位置只能落在完整 UTF-8 字符之后，不能返回零进度成功响应。
  if (shortened.length === 0 || shortened.length === raw.length) return false;
  data.raw = shortened;
  data.nextOffset = offset + Buffer.byteLength(shortened, "utf8");
  data.done = false;
  data.truncatedForMcpBudget = true;
  return true;
}

function shortenValueChunk(data: JsonRecord, source: SourceChunk): boolean {
  const { value: chunk, offset } = source;
  const halfBytes = Math.floor(Buffer.byteLength(chunk, "utf8") / 2);
  const shortened =
    data.encoding === "base64"
      ? cutBase64(chunk, halfBytes)
      : utf8Prefix(chunk, halfBytes);
  if (shortened.length === 0 || shortened.length === chunk.length) return false;
  // base64 延续位置按解码后的源字节推进，UTF-8 则按完整码点推进。
  const bytes =
    data.encoding === "base64"
      ? Buffer.from(shortened, "base64").byteLength
      : Buffer.byteLength(shortened, "utf8");
  data.chunk = shortened;
  data.nextOffset = offset + bytes;
  data.done = false;
  data.truncatedForMcpBudget = true;
  return true;
}

function omitLastRawPreview(lines: unknown[]): boolean {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = asRecord(lines[index]);
    if (!line || typeof line.raw !== "string") continue;
    delete line.raw;
    line.rawAvailable = true;
    line.rawOmittedForMcpBudget = true;
    return true;
  }
  return false;
}

function shortenLastField(fields: unknown[]): boolean {
  for (let index = fields.length - 1; index >= 0; index -= 1) {
    const field = asRecord(fields[index]);
    if (!field || typeof field.value !== "string" || field.value.length === 0)
      continue;
    const original = field.value;
    const shortened =
      field.encoding === "base64"
        ? cutBase64(
            original,
            Math.floor(Buffer.from(original, "base64").byteLength / 2),
          )
        : utf8Prefix(
            original,
            Math.floor(Buffer.byteLength(original, "utf8") / 2),
          );
    if (shortened.length === original.length) continue;
    field.value = shortened;
    field.truncated = true;
    return true;
  }
  return false;
}

function shortenRowPreview(rows: unknown[]): boolean {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = asRecord(rows[index]);
    if (row && Array.isArray(row.fields) && shortenLastField(row.fields))
      return true;
  }
  return false;
}

export function shortenPayload(data: JsonRecord): boolean {
  // 保留行引用、revision 和页游标；分块正文缩短时同步调整源字节偏移。
  const raw = sourceChunk(data, "raw");
  if (raw) return shortenRawLine(data, raw);
  const chunk = sourceChunk(data, "chunk");
  if (chunk) return shortenValueChunk(data, chunk);
  if (Array.isArray(data.lines) && omitLastRawPreview(data.lines)) return true;
  if (Array.isArray(data.rows)) return shortenRowPreview(data.rows);
  return false;
}

export function serverBudget(mcpBudget: number): number {
  return Math.max(
    MIN_MAX_BYTES,
    Math.min(MAX_MAX_BYTES, Math.floor((mcpBudget - 512) / 3)),
  );
}

export function createToolResult(data: JsonRecord, maxBytes: number) {
  const candidate = structuredClone(data);
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const parts = resultParts(candidate);
    if (parts.size <= maxBytes) return parts.result;
    const changed = shortenPayload(candidate);
    if (!changed) break;
  }
  return errorResponse(
    {
      error: {
        code: "budget_too_small",
        message:
          "The complete MCP response cannot fit in the requested byte budget while keeping its source pointer and revision.",
        recovery:
          "Increase maxBytes, reduce the page limit, or read a smaller chunk using offset.",
      },
    },
    maxBytes,
  );
}

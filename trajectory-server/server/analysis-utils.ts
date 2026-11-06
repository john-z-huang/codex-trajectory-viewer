import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { isJsonRecord, type JsonRecord } from "./types.js";

export class AnalysisError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AnalysisError";
  }
}

export function digest(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export class AnalysisTokens {
  private readonly key = randomBytes(32);

  sign(value: JsonRecord): string {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${payload}.${createHmac("sha256", this.key).update(payload).digest("base64url")}`;
  }

  read(token: string, code = "invalid_cursor"): JsonRecord {
    const invalid = () =>
      new AnalysisError(
        code === "stale_revision" ? 409 : 400,
        code,
        "引用无效或已过期，请重新获取会话概览。",
      );
    if (
      !token ||
      token.length > 16_384 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    )
      throw invalid();
    const [payload, signature] = token.split(".");
    const expected = createHmac("sha256", this.key).update(payload).digest();
    const actual = Buffer.from(signature, "base64url");
    if (
      actual.toString("base64url") !== signature ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw invalid();
    try {
      const decoded: unknown = JSON.parse(
        Buffer.from(payload, "base64url").toString("utf8"),
      );
      if (isJsonRecord(decoded)) return decoded;
    } catch {
      /* Report only a stable, content-free error. */
    }
    throw invalid();
  }
}

export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

export function utf8Prefix(bytes: Buffer, maximum: number): Buffer {
  let end = Math.min(bytes.length, Math.max(0, maximum));
  if (end < bytes.length)
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end);
}

export function boundedText(value: unknown, maximum = 256): string {
  return typeof value === "string"
    ? utf8Prefix(Buffer.from(value), maximum).toString("utf8")
    : "";
}

export function integerParam(
  url: URL,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  if (!/^(?:0|[1-9][0-9]*)$/.test(raw))
    throw new AnalysisError(
      400,
      "invalid_input",
      `${name} 必须是范围内的整数。`,
    );
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum)
    throw new AnalysisError(400, "invalid_input", `${name} 超出允许范围。`);
  return value;
}

export function requiredParam(
  url: URL,
  name: string,
  maximum = 16_384,
): string {
  const value = url.searchParams.get(name);
  if (!value || value.length > maximum)
    throw new AnalysisError(400, "invalid_input", `需要有效的 ${name}。`);
  return value;
}

export function budgetError(): AnalysisError {
  return new AnalysisError(
    413,
    "budget_too_small",
    "响应的必要定位信息超过预算，请增大 maxBytes（最多 65536）。",
  );
}

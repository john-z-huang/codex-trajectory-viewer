/**
 * 实现分析错误、签名引用与请求预算的协议边界。
 */
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { isJsonRecord, type JsonRecord } from "../types.js";

/**
 * 携带安全 HTTP 状态和稳定分析错误分类。
 */
export class AnalysisError extends Error {
  /**
   * 保存分析错误的 HTTP 状态、分类与安全说明。
   */
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AnalysisError";
  }
}

/**
 * 计算签名引用所需的稳定摘要。
 */
export function digest(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

/**
 * 签发和验证绑定本 Server 进程的引用。
 */
export class AnalysisTokens {
  private readonly key = randomBytes(32);

  /**
   * 签发绑定当前进程秘密的引用，避免客户端篡改边界。
   */
  sign(value: JsonRecord): string {
    const payload = Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${payload}.${createHmac("sha256", this.key).update(payload).digest("base64url")}`;
  }

  /**
   * 验证签名和载荷结构，拒绝被篡改或过期的引用。
   */
  read(token: string, code = "invalid_cursor"): JsonRecord {
    /**
     * 构造无效引用的固定错误，避免暴露内部校验值。
     */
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

/**
 * 计算 JSON 转义后的实际响应字节数。
 */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value));
}

/**
 * 截取完整 UTF-8 字符前缀，避免分块切断字符。
 */
export function utf8Prefix(bytes: Buffer, maximum: number): Buffer {
  let end = Math.min(bytes.length, Math.max(0, maximum));
  if (end < bytes.length)
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end);
}

/**
 * 按字节预算保留完整字符的文本预览。
 */
export function boundedText(value: unknown, maximum = 256): string {
  return typeof value === "string"
    ? utf8Prefix(Buffer.from(value), maximum).toString("utf8")
    : "";
}

/**
 * 校验整数查询参数及其允许范围。
 */
export function integerParam(
  url: URL,
  name: string,
  {
    fallback,
    min: minimum,
    max: maximum,
  }: { fallback: number; min: number; max: number },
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

/**
 * 读取必填参数并拒绝缺失或超长值。
 */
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

/**
 * 返回响应无法保留必要定位信息的预算错误。
 */
export function budgetError(): AnalysisError {
  return new AnalysisError(
    413,
    "budget_too_small",
    "响应的必要定位信息超过预算，请增大 maxBytes（最多 65536）。",
  );
}

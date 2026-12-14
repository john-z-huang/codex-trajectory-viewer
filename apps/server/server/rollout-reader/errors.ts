/**
 * 携带 rollout 读取失败的稳定分类与状态。
 */
export class RolloutReaderError extends Error {
  readonly status: number;
  readonly code: string;

  /**
   * 保存 rollout 读取错误分类与 HTTP 状态。
   */
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "RolloutReaderError";
    this.status = status;
    this.code = code;
  }
}

/**
 * 构造统一的读取取消错误。
 */
export function abortError(): Error {
  const error = new Error("Operation aborted");
  error.name = "AbortError";
  return error;
}

/**
 * 在继续读取前及时响应取消信号。
 */
export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/**
 * 返回历史版本失效错误而不修复源数据。
 */
export function staleRevision(): RolloutReaderError {
  return new RolloutReaderError(
    409,
    "revision_mismatch",
    "会话文件已更改，请重新加载当前窗口。",
  );
}

/**
 * 返回当前允许范围中不存在来源的错误。
 */
export function notFound(): RolloutReaderError {
  return new RolloutReaderError(
    404,
    "file_unavailable",
    "会话轨迹文件不可用。",
  );
}

/**
 * 将底层文件错误转换为稳定读取错误。
 */
export function asReadError(error: unknown): Error {
  if (error instanceof RolloutReaderError) return error;
  if (error instanceof Error && error.name === "AbortError") return error;
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  )
    return notFound();
  return new RolloutReaderError(
    500,
    "rollout_read_failed",
    "读取会话轨迹失败。",
  );
}

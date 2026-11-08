export class LogReadError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message = code) {
    super(message);
    this.name = "LogReadError";
    this.status = status;
    this.code = code;
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted)
    throw new LogReadError(499, "aborted", "The log request was cancelled.");
}

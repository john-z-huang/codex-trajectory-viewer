export class McpClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly recovery: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "McpClientError";
  }
}

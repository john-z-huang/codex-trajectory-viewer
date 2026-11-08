export function snapshotError(
  code: string,
  message = "SQLite snapshot unavailable",
): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

export function errorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

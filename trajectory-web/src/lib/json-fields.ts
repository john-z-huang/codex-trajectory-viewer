/** Optional property access keeps the legacy behavior for JSON primitives. */
export function property(value: unknown, key: unknown): unknown {
  return (value as Record<PropertyKey, unknown> | null | undefined)?.[key as PropertyKey];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isPresent<T>(value: T | null | undefined | false): value is T {
  return Boolean(value);
}

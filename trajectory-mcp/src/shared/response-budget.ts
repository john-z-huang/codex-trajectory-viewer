import { McpClientError } from "./errors.js";

export const DEFAULT_MAX_BYTES = 16384;
export const MIN_MAX_BYTES = 2048;
export const MAX_MAX_BYTES = 65536;

export function validateMaxBytes(value: number): number {
  if (
    !Number.isInteger(value) ||
    value < MIN_MAX_BYTES ||
    value > MAX_MAX_BYTES
  ) {
    throw new McpClientError(
      "invalid_input",
      `maxBytes must be between ${MIN_MAX_BYTES} and ${MAX_MAX_BYTES}.`,
      "Set maxBytes within the documented range.",
    );
  }
  return value;
}

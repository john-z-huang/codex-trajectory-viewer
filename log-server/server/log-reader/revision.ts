import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { FileHandle } from "node:fs/promises";
import { LogReadError, throwIfAborted } from "./errors.js";
import { READ_CHUNK_BYTES } from "./limits.js";
import type { RevisionPayload } from "../types.js";
import type { OpenSnapshot } from "./model.js";
import { isRecord } from "./records.js";

export const REVISION_SECRET = randomBytes(32);

export function signRevision(payload: RevisionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const mac = createHmac("sha256", REVISION_SECRET)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${mac}`;
}

export async function hashRange(
  handle: FileHandle,
  size: number,
  signal?: AbortSignal,
): Promise<string> {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(READ_CHUNK_BYTES);
  let position = 0;
  while (position < size) {
    throwIfAborted(signal);
    const length = Math.min(buffer.length, size - position);
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    if (bytesRead === 0)
      throw new LogReadError(
        409,
        "stale_revision",
        "The log file changed while it was being read.",
      );
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  throwIfAborted(signal);
  return hash.digest("hex");
}

function invalidRevision(): LogReadError {
  return new LogReadError(400, "invalid_revision", "The revision is invalid.");
}

function hasRevisionFields(payload: unknown): payload is RevisionPayload {
  if (!isRecord(payload)) return false;
  const fields = ["id", "dev", "ino"] as const;
  return (
    fields.every((key) => key in payload && typeof payload[key] === "string") &&
    validRevisionBoundary(payload)
  );
}

function validRevisionBoundary(payload: object): boolean {
  if (!("version" in payload) || payload.version !== 1) return false;
  if (
    !("size" in payload) ||
    !Number.isSafeInteger(payload.size) ||
    Number(payload.size) < 0
  )
    return false;
  return (
    "prefixHash" in payload &&
    typeof payload.prefixHash === "string" &&
    /^[a-f0-9]{64}$/.test(payload.prefixHash)
  );
}

function revisionParts(value: string): [string, string] {
  if (value.length > 2048) throw invalidRevision();
  const [encoded, mac, extra] = value.split(".");
  if (
    extra !== undefined ||
    !encoded ||
    !mac ||
    !/^[A-Za-z0-9_-]+$/.test(encoded) ||
    !/^[A-Za-z0-9_-]+$/.test(mac)
  )
    throw invalidRevision();
  return [encoded, mac];
}

export function decodeRevision(value: string): RevisionPayload {
  const [encoded, mac] = revisionParts(value);
  const expected = createHmac("sha256", REVISION_SECRET)
    .update(encoded)
    .digest();
  const actual = Buffer.from(mac, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw invalidRevision();
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    throw invalidRevision();
  }
  if (!hasRevisionFields(payload)) throw invalidRevision();
  return payload;
}

export async function validatePriorRevision(
  opened: OpenSnapshot,
  request: { id: string; revision?: string },
  signal?: AbortSignal,
): Promise<RevisionPayload | null> {
  if (request.revision === undefined) return null;
  const prior = decodeRevision(request.revision);
  if (
    prior.id !== request.id ||
    prior.dev !== opened.dev ||
    prior.ino !== opened.ino ||
    opened.size < prior.size
  )
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed since the requested revision.",
    );
  if ((await hashRange(opened.handle, prior.size, signal)) !== prior.prefixHash)
    throw new LogReadError(
      409,
      "stale_revision",
      "The log file changed since the requested revision.",
    );
  return prior;
}

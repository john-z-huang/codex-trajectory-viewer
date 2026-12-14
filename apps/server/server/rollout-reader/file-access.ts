import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { open, realpath, stat, type FileHandle } from "node:fs/promises";
import path from "node:path";
import {
  asReadError,
  notFound,
  RolloutReaderError,
  staleRevision,
  throwIfAborted,
} from "./errors.js";
import { MAX_FILE_SIZE, READ_CHUNK_BYTES } from "./limits.js";
import type { OpenedFile } from "./model.js";

function isWithinRoot(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

function statIdentity(info: BigIntStats): string {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs]
    .map(String)
    .join(":");
}

export function makeRevision(identity: string, digest: string): string {
  return `${Buffer.from(identity).toString("base64url")}.${digest}`;
}

function decodeRevision(revision: string) {
  if (revision.length > 256) throw staleRevision();
  const [encoded, digest, extra] = revision.split(".");
  const identity = Buffer.from(encoded ?? "", "base64url").toString();
  if (
    extra !== undefined ||
    !/^\d+:\d+:\d+:-?\d+:-?\d+$/.test(identity) ||
    typeof digest !== "string" ||
    !/^[a-f0-9]{64}$/.test(digest)
  )
    throw staleRevision();
  return { identity, digest };
}

/** 旧版本只读取当时的前缀；后续追加不能改变本次物理行的边界。 */
export function applyRevision(opened: OpenedFile, revision: string): void {
  const { identity, digest } = decodeRevision(revision);
  const [dev, ino, bytes] = identity.split(":");
  const current = opened.identity.split(":");
  const size = Number(bytes);
  if (
    dev !== current[0] ||
    ino !== current[1] ||
    !Number.isSafeInteger(size) ||
    size > opened.size
  )
    throw staleRevision();
  opened.size = size;
  opened.identity = identity;
  opened.digest = digest;
  opened.revision = revision;
}

async function snapshot(
  handle: FileHandle,
  paths: { rootPath: string; canonical: string },
  pathInfo: BigIntStats,
): Promise<OpenedFile> {
  const info = await handle.stat({ bigint: true });
  if (!info.isFile()) throw notFound();
  if (info.dev !== pathInfo.dev || info.ino !== pathInfo.ino)
    throw staleRevision();
  const size = Number(info.size);
  if (!Number.isSafeInteger(size) || info.size > MAX_FILE_SIZE)
    throw new RolloutReaderError(
      413,
      "file_too_large",
      "会话轨迹超过安全读取范围。",
    );
  return {
    handle,
    filePath: paths.canonical,
    rootPath: paths.rootPath,
    revision: "",
    size,
    identity: statIdentity(info),
  };
}

export async function openFile(
  home: string,
  filePath: string,
): Promise<OpenedFile> {
  let handle: FileHandle | undefined;
  try {
    const rootPath = await realpath(home);
    const canonical = await realpath(filePath);
    if (!isWithinRoot(rootPath, canonical)) throw notFound();
    const info = await stat(canonical, { bigint: true });
    if (!info.isFile()) throw notFound();
    handle = await open(canonical, constants.O_RDONLY | constants.O_NOFOLLOW);
    return await snapshot(handle, { rootPath, canonical }, info);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    throw asReadError(error);
  }
}

function sameFile(opened: OpenedFile, info: BigIntStats): boolean {
  const [dev, ino] = opened.identity.split(":");
  return (
    info.isFile() &&
    String(info.dev) === dev &&
    String(info.ino) === ino &&
    info.size >= BigInt(opened.size)
  );
}

async function currentStats(
  opened: OpenedFile,
  canonical: string,
): Promise<BigIntStats[]> {
  const infos = await Promise.all([
    opened.handle.stat({ bigint: true }),
    stat(canonical, { bigint: true }),
  ]);
  if (!infos.every((info) => sameFile(opened, info))) throw staleRevision();
  return infos;
}

/** 分块缓冲只在下一次迭代前有效；需要保留正文时由消费者复制。 */
export async function* readBlocks(
  opened: OpenedFile,
  position = 0,
  signal?: AbortSignal,
): AsyncGenerator<Buffer> {
  const block = Buffer.allocUnsafe(READ_CHUNK_BYTES);
  while (position < opened.size) {
    throwIfAborted(signal);
    const length = Math.min(block.length, opened.size - position);
    const { bytesRead } = await opened.handle.read(block, 0, length, position);
    if (bytesRead === 0) throw staleRevision();
    yield block.subarray(0, bytesRead);
    position += bytesRead;
  }
}

export async function assertStable(
  home: string,
  opened: OpenedFile,
  signal?: AbortSignal,
): Promise<void> {
  try {
    throwIfAborted(signal);
    const rootNow = await realpath(home);
    const canonical = await realpath(opened.filePath);
    if (rootNow !== opened.rootPath || !isWithinRoot(rootNow, canonical))
      throw staleRevision();
    const infos = await currentStats(opened, canonical);
    if (infos.every((info) => statIdentity(info) === opened.identity)) return;
    await verifyPrefix(opened, signal);
    await currentStats(opened, canonical);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    if (error instanceof RolloutReaderError) throw error;
    throw staleRevision();
  }
}

async function verifyPrefix(
  opened: OpenedFile,
  signal?: AbortSignal,
): Promise<void> {
  if (!opened.digest) throw staleRevision();
  const hash = createHash("sha256");
  for await (const block of readBlocks(opened, 0, signal)) hash.update(block);
  if (hash.digest("hex") !== opened.digest) throw staleRevision();
}

export async function readBuffer(
  handle: FileHandle,
  range: { position: number; length: number },
  signal?: AbortSignal,
): Promise<Buffer> {
  throwIfAborted(signal);
  const buffer = Buffer.allocUnsafe(range.length);
  let bytesRead = 0;
  while (bytesRead < range.length) {
    throwIfAborted(signal);
    const result = await handle.read(
      buffer,
      bytesRead,
      range.length - bytesRead,
      range.position + bytesRead,
    );
    if (result.bytesRead === 0) break;
    bytesRead += result.bytesRead;
  }
  return buffer.subarray(0, bytesRead);
}

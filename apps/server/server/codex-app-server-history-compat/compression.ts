import type { FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createZstdDecompress } from "node:zlib";
import { SourceError } from "./location.js";

// 参考 T3 Code ed917ee4b8 的 apps/server/src/usage/usageTranscriptReader.ts。
// 调用方在读取后仍需校验同一个句柄的版本，并负责关闭它。
export async function decodeHistory<T>(
  handle: FileHandle,
  signal: AbortSignal,
  consume: (source: AsyncIterable<Buffer>) => Promise<T>,
) {
  signal.throwIfAborted();
  try {
    return await pipeline(
      handle.createReadStream({ autoClose: false }),
      createZstdDecompress(),
      consume,
      { signal },
    );
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SourceError) throw error;
    if (
      error instanceof Error &&
      "code" in error &&
      /^(ZSTD_|Z_)/.test(String(error.code))
    )
      throw new SourceError("本地压缩历史解压失败，文件可能损坏或不完整");
    throw error;
  }
}

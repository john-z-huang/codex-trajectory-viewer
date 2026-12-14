import { readBlocks } from "./file-access.js";
import { nearestCheckpoint } from "./index-data.js";
import type { IndexedRead, RolloutIndex } from "./model.js";

interface SearchRange {
  afterLine: number;
  throughLine: number;
}

/** 重叠字节只在同一物理行内保留，既支持跨块命中，也不会跨行误匹配。 */
class LiteralLineSearch {
  readonly byteOffset: number;
  private lineNumber: number;
  private overlap = Buffer.alloc(0);
  done = false;

  constructor(
    index: RolloutIndex,
    private readonly query: Buffer,
    private readonly range: SearchRange,
  ) {
    const checkpoint = nearestCheckpoint(
      index,
      Math.max(1, range.afterLine + 1),
    );
    this.lineNumber = checkpoint.lineNumber;
    this.byteOffset = checkpoint.byteOffset;
  }

  private matches(segment: Buffer): boolean {
    if (this.lineNumber <= this.range.afterLine || segment.length === 0)
      return false;
    const combined = this.overlap.length
      ? Buffer.concat([this.overlap, segment])
      : segment;
    const found = combined.indexOf(this.query) >= 0;
    const keep = Math.min(Math.max(this.query.length - 1, 0), combined.length);
    this.overlap = keep
      ? Buffer.from(combined.subarray(combined.length - keep))
      : Buffer.alloc(0);
    return found;
  }

  consume(block: Buffer): number | null {
    let cursor = 0;
    while (cursor < block.length) {
      if (this.lineNumber > this.range.throughLine) {
        this.done = true;
        return null;
      }
      const newline = block.indexOf(0x0a, cursor);
      const end = newline < 0 ? block.length : newline;
      if (this.matches(block.subarray(cursor, end))) return this.lineNumber;
      if (newline < 0) break;
      this.overlap = Buffer.alloc(0);
      this.lineNumber += 1;
      cursor = newline + 1;
    }
    return null;
  }
}

export async function searchBytes(
  context: IndexedRead,
  query: Buffer,
  range: SearchRange,
): Promise<number | null> {
  if (range.afterLine >= context.index.totalLines) return null;
  const search = new LiteralLineSearch(context.index, query, range);
  for await (const block of readBlocks(
    context.opened,
    search.byteOffset,
    context.signal,
  )) {
    const match = search.consume(block);
    if (match !== null) return match;
    if (search.done) return null;
  }
  return null;
}

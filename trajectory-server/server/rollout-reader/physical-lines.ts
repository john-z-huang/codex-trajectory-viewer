import { ROLLOUT_MAX_LINE_BYTES } from "./limits.js";
import type { Checkpoint, LineSpan, RolloutLineRecord } from "./model.js";

export type PhysicalLine = RolloutLineRecord & LineSpan;

/** 只按 LF 划分物理行，保留 CR、空行及无 LF 尾行；超长行只保留定位。 */
export class PhysicalLines {
  private lineNumber: number;
  private lineStart: number;
  private lineLength = 0;
  private chunks: Buffer[] = [];
  private oversized = false;

  constructor(
    checkpoint: Checkpoint,
    private readonly previewFromLine = 1,
  ) {
    this.lineNumber = checkpoint.lineNumber;
    this.lineStart = checkpoint.byteOffset;
  }

  private append(chunk: Buffer): void {
    if (!chunk.length) return;
    this.lineLength += chunk.length;
    if (this.lineLength > ROLLOUT_MAX_LINE_BYTES) {
      this.oversized = true;
      this.chunks = [];
    } else if (!this.oversized && this.lineNumber >= this.previewFromLine) {
      this.chunks.push(Buffer.from(chunk));
    }
  }

  private finish(hasLineFeed: boolean): PhysicalLine {
    const line: PhysicalLine = {
      lineNumber: this.lineNumber,
      startOffset: this.lineStart,
      byteLength: this.lineLength,
      oversized: this.oversized,
    };
    if (!this.oversized)
      line.raw = this.chunks.length
        ? Buffer.concat(this.chunks, this.lineLength).toString("utf8")
        : "";
    this.lineNumber += 1;
    this.lineStart += this.lineLength + (hasLineFeed ? 1 : 0);
    this.lineLength = 0;
    this.chunks = [];
    this.oversized = false;
    return line;
  }

  *consume(block: Buffer): Generator<PhysicalLine> {
    let cursor = 0;
    while (cursor < block.length) {
      const newline = block.indexOf(0x0a, cursor);
      if (newline < 0) {
        this.append(block.subarray(cursor));
        break;
      }
      this.append(block.subarray(cursor, newline));
      yield this.finish(true);
      cursor = newline + 1;
    }
  }

  tail(): PhysicalLine | null {
    return this.lineLength > 0 ? this.finish(false) : null;
  }
}

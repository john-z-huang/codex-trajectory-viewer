import { AnalysisError } from "./analysis-utils.js";

export const JSON_STREAM_CHUNK_BYTES = 16 * 1024;
export const JSON_STREAM_MAX_DEPTH = 100_000;
const MAX_CAPTURE_UNITS = 64;
const UNKNOWN_TYPE = "__unknown_streamed_type__";
type Phase =
  "keyOrEnd" | "key" | "colon" | "valueOrEnd" | "value" | "commaOrEnd";
interface Frame {
  kind: "object" | "array";
  phase: Phase;
  key: string;
}
type NumberState =
  | "sign"
  | "zero"
  | "integer"
  | "dot"
  | "fraction"
  | "exponentStart"
  | "exponentSign"
  | "exponent";

/** Validate complete JSON without retaining values, and capture only the last root type. */
class JsonTypeValidator {
  private readonly stack: Frame[] = [];
  private invalid = false;
  private rootDone = false;
  private rootObject = false;
  private lastType: string | null = null;
  private token: "string" | "number" | "literal" | null = null;
  private stringRole: "key" | "value" = "value";
  private capture = false;
  private captured = "";
  private captureOverflow = false;
  private typeValue = false;
  private escaped = false;
  private unicode = "";
  private unicodeRemaining = 0;
  private numberState: NumberState = "zero";
  private literal = "";
  private literalIndex = 0;

  private append(character: string): void {
    if (!this.capture || this.captureOverflow) return;
    if (this.captured.length + character.length > MAX_CAPTURE_UNITS) {
      this.captured = "";
      this.captureOverflow = true;
    } else this.captured += character;
  }
  private completeValue(): void {
    const frame = this.stack.at(-1);
    if (!frame) this.rootDone = true;
    else if (frame.phase === "value" || frame.phase === "valueOrEnd")
      frame.phase = "commaOrEnd";
    else this.invalid = true;
  }
  private topTypeValue(): boolean {
    const frame = this.stack[0];
    return (
      this.stack.length === 1 && frame.kind === "object" && frame.key === "type"
    );
  }
  private startValue(character: string): void {
    const isRoot = this.stack.length === 0;
    const typeValue = this.topTypeValue();
    if (typeValue) this.lastType = null;
    if (character === "{" || character === "[") {
      if (this.stack.length >= JSON_STREAM_MAX_DEPTH)
        throw new AnalysisError(
          503,
          "source_unavailable",
          `SQLite JSON 类型分类超过 ${JSON_STREAM_MAX_DEPTH} 层嵌套上限。`,
        );
      if (isRoot) this.rootObject = character === "{";
      this.stack.push({
        kind: character === "{" ? "object" : "array",
        phase: character === "{" ? "keyOrEnd" : "valueOrEnd",
        key: "",
      });
    } else if (character === '"') this.startString("value", typeValue);
    else if (character === "t" || character === "f" || character === "n") {
      this.token = "literal";
      this.literal =
        character === "t" ? "true" : character === "f" ? "false" : "null";
      this.literalIndex = 1;
    } else if (character === "-" || /[0-9]/.test(character)) {
      this.token = "number";
      this.numberState =
        character === "-" ? "sign" : character === "0" ? "zero" : "integer";
    } else this.invalid = true;
  }
  private startString(role: "key" | "value", typeValue = false): void {
    this.token = "string";
    this.stringRole = role;
    this.typeValue = typeValue;
    this.capture = role === "key" ? this.stack.length === 1 : typeValue;
    this.captured = "";
    this.captureOverflow = false;
    this.escaped = false;
    this.unicodeRemaining = 0;
  }
  private stringCharacter(character: string): void {
    if (this.unicodeRemaining) {
      if (!/^[0-9a-fA-F]$/.test(character)) {
        this.invalid = true;
        return;
      }
      this.unicode += character;
      this.unicodeRemaining -= 1;
      if (!this.unicodeRemaining) {
        this.append(String.fromCharCode(parseInt(this.unicode, 16)));
        this.unicode = "";
      }
    } else if (this.escaped) {
      this.escaped = false;
      if (character === "u") {
        this.unicode = "";
        this.unicodeRemaining = 4;
      } else {
        const escapes: Readonly<Record<string, string>> = {
          '"': '"',
          "\\": "\\",
          "/": "/",
          b: "\b",
          f: "\f",
          n: "\n",
          r: "\r",
          t: "\t",
        };
        if (!Object.hasOwn(escapes, character)) this.invalid = true;
        else this.append(escapes[character]);
      }
    } else if (character === "\\") this.escaped = true;
    else if (character === '"') {
      this.token = null;
      if (this.stringRole === "key") {
        const frame = this.stack.at(-1);
        if (!frame || frame.kind !== "object") this.invalid = true;
        else {
          frame.key = this.captureOverflow ? UNKNOWN_TYPE : this.captured;
          frame.phase = "colon";
        }
      } else {
        if (this.typeValue)
          this.lastType = this.captureOverflow
            ? UNKNOWN_TYPE
            : this.captured || null;
        this.completeValue();
      }
    } else if (character.charCodeAt(0) < 0x20) this.invalid = true;
    else this.append(character);
  }
  private delimiter(character: string): boolean {
    return (
      character === "," ||
      character === "]" ||
      character === "}" ||
      /^[ \t\r\n]$/.test(character)
    );
  }
  private numberCharacter(character: string): boolean {
    const digit = /^[0-9]$/.test(character),
      nonzero = /^[1-9]$/.test(character);
    const state = this.numberState;
    if (state === "sign") {
      if (character === "0") this.numberState = "zero";
      else if (nonzero) this.numberState = "integer";
      else this.invalid = true;
    } else if (state === "dot") {
      if (digit) this.numberState = "fraction";
      else this.invalid = true;
    } else if (state === "exponentStart") {
      if (character === "+" || character === "-")
        this.numberState = "exponentSign";
      else if (digit) this.numberState = "exponent";
      else this.invalid = true;
    } else if (state === "exponentSign") {
      if (digit) this.numberState = "exponent";
      else this.invalid = true;
    } else if (digit && state !== "zero") {
      /* More digits, without retaining the numeric value. */
    } else if (character === "." && (state === "zero" || state === "integer"))
      this.numberState = "dot";
    else if ((character === "e" || character === "E") && state !== "exponent")
      this.numberState = "exponentStart";
    else if (this.delimiter(character)) {
      this.token = null;
      this.completeValue();
      return false;
    } else this.invalid = true;
    return true;
  }
  feed(source: string): void {
    for (const character of source) {
      if (this.invalid) return;
      if (this.token === "string") {
        this.stringCharacter(character);
        continue;
      }
      if (this.token === "number" && this.numberCharacter(character)) continue;
      if (this.token === "literal") {
        if (this.literalIndex < this.literal.length) {
          if (character !== this.literal[this.literalIndex++])
            this.invalid = true;
          continue;
        }
        if (!this.delimiter(character)) {
          this.invalid = true;
          continue;
        }
        this.token = null;
        this.completeValue();
      }
      if (/^[ \t\r\n]$/.test(character)) continue;
      if (this.rootDone) {
        this.invalid = true;
        continue;
      }
      const frame = this.stack.at(-1);
      if (!frame) {
        this.startValue(character);
        continue;
      }
      if (frame.phase === "colon") {
        if (character === ":") frame.phase = "value";
        else this.invalid = true;
        continue;
      }
      if (character === "}" || character === "]") {
        if (
          character === "}"
            ? frame.kind !== "object" ||
              !["keyOrEnd", "commaOrEnd"].includes(frame.phase)
            : frame.kind !== "array" ||
              !["valueOrEnd", "commaOrEnd"].includes(frame.phase)
        )
          this.invalid = true;
        else {
          this.stack.pop();
          this.completeValue();
        }
      } else if (frame.phase === "keyOrEnd" || frame.phase === "key") {
        if (character === '"') this.startString("key");
        else this.invalid = true;
      } else if (frame.phase === "commaOrEnd") {
        if (character === ",")
          frame.phase = frame.kind === "object" ? "key" : "value";
        else this.invalid = true;
      } else this.startValue(character);
    }
  }
  finish(): { valid: boolean; type: string | null } {
    if (
      this.token === "number" &&
      ["zero", "integer", "fraction", "exponent"].includes(this.numberState)
    ) {
      this.token = null;
      this.completeValue();
    }
    if (this.token === "literal" && this.literalIndex === this.literal.length) {
      this.token = null;
      this.completeValue();
    }
    const valid =
      !this.invalid &&
      this.token === null &&
      this.rootDone &&
      this.stack.length === 0;
    return { valid, type: valid && this.rootObject ? this.lastType : null };
  }
}

/** The callback must return at most the requested bytes from one already-scoped field. */
export function readJsonTopType(
  read: (offset: number, length: number) => Buffer,
  byteLength: number,
): { valid: boolean; type: string | null } {
  const parser = new JsonTypeValidator();
  const decoder = new TextDecoder("utf-8");
  for (let offset = 0; offset < byteLength;) {
    const requested = Math.min(JSON_STREAM_CHUNK_BYTES, byteLength - offset);
    const bytes = read(offset, requested);
    if (!bytes.length || bytes.length > requested)
      throw new AnalysisError(
        503,
        "source_unavailable",
        "SQLite JSON 分块读取不完整。",
      );
    parser.feed(decoder.decode(bytes, { stream: true }));
    offset += bytes.length;
  }
  parser.feed(decoder.decode());
  return parser.finish();
}

/**
 * 增量校验 JSON 数字与字符串词法而不聚合巨大未知文本。
 */
const MAX_CAPTURE_UNITS = 64;
export const UNKNOWN_TYPE = "__unknown_streamed_type__";
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};
/**
 * 识别 JSON 标量后允许出现的分隔字符。
 */
export const jsonDelimiter = (character: string) =>
  character === "," ||
  character === "]" ||
  character === "}" ||
  /^[ \t\r\n]$/.test(character);

type NumberState =
  | "sign"
  | "zero"
  | "integer"
  | "dot"
  | "fraction"
  | "exponentStart"
  | "exponentSign"
  | "exponent";
/**
 * 增量验证 JSON 数字的词法状态。
 */
export class JsonNumberToken {
  valid = true;
  private state: NumberState;
  /**
   * 按首字符设置数字的符号、零或整数状态。
   */
  constructor(first: string) {
    this.state = "integer";
    if (first === "-") this.state = "sign";
    else if (first === "0") this.state = "zero";
  }
  /**
   * 判断当前词法状态是否能完整结束。
   */
  complete() {
    return ["zero", "integer", "fraction", "exponent"].includes(this.state);
  }
  /**
   * 推进数字的符号和整数前缀状态。
   */
  private prefix(character: string): boolean {
    if (this.state === "sign") {
      if (character === "0") this.state = "zero";
      else if (/^[1-9]$/.test(character)) this.state = "integer";
      else this.valid = false;
    } else if (this.state === "exponentStart") {
      if (character === "+" || character === "-") this.state = "exponentSign";
      else if (/^[0-9]$/.test(character)) this.state = "exponent";
      else this.valid = false;
    } else if (/^[0-9]$/.test(character))
      this.state = this.state === "dot" ? "fraction" : "exponent";
    else this.valid = false;
    return true;
  }
  /**
   * 推进 JSON 数字的小数或指数状态。
   */
  private decimalOrExponent(character: string): boolean {
    if (
      character === "." &&
      (this.state === "zero" || this.state === "integer")
    ) {
      this.state = "dot";
      return true;
    }
    if ((character === "e" || character === "E") && this.state !== "exponent") {
      this.state = "exponentStart";
      return true;
    }
    return false;
  }
  /**
   * 向当前增量解析状态提交字符并保持语法约束。
   */
  feed(character: string): boolean {
    if (!this.complete()) return this.prefix(character);
    if (/^[0-9]$/.test(character) && this.state !== "zero") return true;
    if (this.decimalOrExponent(character)) return true;
    if (jsonDelimiter(character)) return false;
    this.valid = false;
    return true;
  }
}

/**
 * 增量验证 JSON 字符串并有界捕获所需值。
 */
export class JsonStringToken {
  valid = true;
  done = false;
  private captured = "";
  private overflow = false;
  private escaped = false;
  private unicode = "";
  private unicodeRemaining = 0;
  /**
   * 决定是否捕获字符串值，避免聚合无关长值。
   */
  constructor(private readonly capture: boolean) {}
  /**
   * 返回当前字符串词法中按捕获规则保留的值。
   */
  value() {
    return this.overflow ? UNKNOWN_TYPE : this.captured;
  }
  /**
   * 在当前捕获范围内追加已验证字符。
   */
  private append(character: string) {
    if (!this.capture || this.overflow) return;
    if (this.captured.length + character.length > MAX_CAPTURE_UNITS) {
      this.captured = "";
      this.overflow = true;
      return;
    }
    this.captured += character;
  }
  /**
   * 推进 Unicode 转义的四位十六进制校验。
   */
  private unicodeCharacter(character: string) {
    if (!/^[0-9a-fA-F]$/.test(character)) {
      this.valid = false;
      return;
    }
    this.unicode += character;
    this.unicodeRemaining -= 1;
    if (this.unicodeRemaining) return;
    this.append(String.fromCharCode(parseInt(this.unicode, 16)));
    this.unicode = "";
  }
  /**
   * 校验并解码 JSON 字符串转义。
   */
  private escapeCharacter(character: string) {
    this.escaped = false;
    if (character === "u") {
      this.unicode = "";
      this.unicodeRemaining = 4;
      return;
    }
    if (!Object.hasOwn(ESCAPES, character)) {
      this.valid = false;
      return;
    }
    this.append(ESCAPES[character]);
  }
  /**
   * 拒绝未转义控制字符并处理普通字符。
   */
  private plainCharacter(character: string): void {
    if (character === "\\") {
      this.escaped = true;
      return;
    }
    if (character === '"') {
      this.done = true;
      return;
    }
    if (character.charCodeAt(0) < 0x20) {
      this.valid = false;
      return;
    }
    this.append(character);
  }
  /**
   * 向当前增量解析状态提交字符并保持语法约束。
   */
  feed(character: string) {
    if (this.unicodeRemaining) {
      this.unicodeCharacter(character);
      return;
    }
    if (this.escaped) {
      this.escapeCharacter(character);
      return;
    }
    this.plainCharacter(character);
  }
}

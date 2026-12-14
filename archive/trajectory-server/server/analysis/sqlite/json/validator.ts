/**
 * 维护有深度上限的 JSON 容器与词法状态机。
 */
import { AnalysisError } from "../../protocol.js";
import { JsonNumberToken, JsonStringToken, jsonDelimiter } from "./tokens.js";
export const JSON_STREAM_MAX_DEPTH = 100_000;
type Phase =
  "keyOrEnd" | "key" | "colon" | "valueOrEnd" | "value" | "commaOrEnd";
interface Frame {
  kind: "object" | "array";
  phase: Phase;
  key: string;
}

// 只保留容器栈和有限 token 状态；任意长的非 type 字符串不会聚合到内存。
/**
 * 维护有深度上限的 JSON 验证状态并提取顶层类型。
 */
export class JsonTypeValidator {
  private readonly stack: Frame[] = [];
  private invalid = false;
  private rootDone = false;
  private rootObject = false;
  private lastType: string | null = null;
  private token: "string" | "number" | "literal" | null = null;
  private stringRole: "key" | "value" = "value";
  private typeValue = false;
  private stringToken: JsonStringToken | undefined;
  private numberToken: JsonNumberToken | undefined;
  private literal = "";
  private literalIndex = 0;
  /**
   * 在标量或容器结束时推进父容器状态。
   */
  private completeValue() {
    const frame = this.stack.at(-1);
    if (!frame) this.rootDone = true;
    else if (frame.phase === "value" || frame.phase === "valueOrEnd")
      frame.phase = "commaOrEnd";
    else this.invalid = true;
  }
  /**
   * 只保留最后顶层 type 的有效字符串值。
   */
  private topTypeValue() {
    return (
      this.stack.length === 1 &&
      this.stack[0].kind === "object" &&
      this.stack[0].key === "type"
    );
  }
  /**
   * 在深度上限内压入数组或对象状态。
   */
  private openContainer(character: string) {
    if (this.stack.length >= JSON_STREAM_MAX_DEPTH)
      throw new AnalysisError(
        503,
        "source_unavailable",
        `SQLite JSON 类型分类超过 ${JSON_STREAM_MAX_DEPTH} 层嵌套上限。`,
      );
    if (this.stack.length === 0) this.rootObject = character === "{";
    this.stack.push({
      kind: character === "{" ? "object" : "array",
      phase: character === "{" ? "keyOrEnd" : "valueOrEnd",
      key: "",
    });
  }
  /**
   * 开始校验 true、false 或 null 字面量。
   */
  private startLiteral(character: string) {
    this.token = "literal";
    if (character === "t") this.literal = "true";
    else if (character === "f") this.literal = "false";
    else this.literal = "null";
    this.literalIndex = 1;
  }
  /**
   * 开始校验 JSON 数字而不聚合整个字段。
   */
  private startNumber(character: string): void {
    this.token = "number";
    this.numberToken = new JsonNumberToken(character);
  }
  /**
   * 按首字符选择容器、字符串或标量解析状态。
   */
  private startValue(character: string) {
    const typeValue = this.topTypeValue();
    if (typeValue) this.lastType = null;
    if (character === "{" || character === "[") {
      this.openContainer(character);
      return;
    }
    if (character === '"') {
      this.startString("value", typeValue);
      return;
    }
    if (["t", "f", "n"].includes(character)) {
      this.startLiteral(character);
      return;
    }
    if (character === "-" || /[0-9]/.test(character)) {
      this.startNumber(character);
      return;
    }
    this.invalid = true;
  }
  /**
   * 开始字符串校验并区分键名与值的捕获范围。
   */
  private startString(role: "key" | "value", typeValue = false) {
    this.token = "string";
    this.stringRole = role;
    this.typeValue = typeValue;
    this.stringToken = new JsonStringToken(
      role === "key" ? this.stack.length === 1 : typeValue,
    );
  }
  /**
   * 提交已完成的键名或字符串值。
   */
  private completeString(value: string) {
    this.token = null;
    if (this.stringRole === "value") {
      if (this.typeValue) this.lastType = value || null;
      this.completeValue();
      return;
    }
    const frame = this.stack.at(-1);
    if (!frame || frame.kind !== "object") {
      this.invalid = true;
      return;
    }
    frame.key = value;
    frame.phase = "colon";
  }
  /**
   * 推进字符串词法并处理完成状态。
   */
  private consumeString(character: string) {
    const token = this.stringToken;
    if (!token) {
      this.invalid = true;
      return;
    }
    token.feed(character);
    if (!token.valid) this.invalid = true;
    if (token.done) this.completeString(token.value());
  }
  /**
   * 推进数字词法并在分隔符处完成标量。
   */
  private consumeNumber(character: string): boolean {
    const token = this.numberToken;
    if (!token) {
      this.invalid = true;
      return true;
    }
    const consumed = token.feed(character);
    if (!token.valid) this.invalid = true;
    if (consumed) return true;
    this.token = null;
    this.completeValue();
    return false;
  }
  /**
   * 逐字符验证固定 JSON 字面量。
   */
  private consumeLiteral(character: string): boolean {
    if (this.literalIndex < this.literal.length) {
      if (character !== this.literal[this.literalIndex++]) this.invalid = true;
      return true;
    }
    if (!jsonDelimiter(character)) {
      this.invalid = true;
      return true;
    }
    this.token = null;
    this.completeValue();
    return false;
  }
  /**
   * 将输入交给当前激活的词法状态。
   */
  private consumeToken(character: string): boolean {
    if (this.token === "string") {
      this.consumeString(character);
      return true;
    }
    if (this.token === "number") return this.consumeNumber(character);
    if (this.token === "literal") return this.consumeLiteral(character);
    return false;
  }
  /**
   * 校验容器闭合并向父状态提交值。
   */
  private closeContainer(frame: Frame, character: string) {
    const closesObject = character === "}";
    const expectedKind = closesObject ? "object" : "array";
    const emptyPhase = closesObject ? "keyOrEnd" : "valueOrEnd";
    if (
      frame.kind !== expectedKind ||
      ![emptyPhase, "commaOrEnd"].includes(frame.phase)
    ) {
      this.invalid = true;
      return;
    }
    this.stack.pop();
    this.completeValue();
  }
  /**
   * 校验对象键之后的冒号。
   */
  private readColon(frame: Frame, character: string): void {
    if (character === ":") frame.phase = "value";
    else this.invalid = true;
  }
  /**
   * 按当前容器期待的键、值或分隔符推进状态。
   */
  private consumeFrame(frame: Frame, character: string) {
    if (frame.phase === "colon") {
      this.readColon(frame, character);
      return;
    }
    if (character === "}" || character === "]") {
      this.closeContainer(frame, character);
      return;
    }
    if (frame.phase === "keyOrEnd" || frame.phase === "key") {
      if (character === '"') this.startString("key");
      else this.invalid = true;
      return;
    }
    if (frame.phase !== "commaOrEnd") {
      this.startValue(character);
      return;
    }
    if (character === ",")
      frame.phase = frame.kind === "object" ? "key" : "value";
    else this.invalid = true;
  }
  /**
   * 向当前增量解析状态提交字符并保持语法约束。
   */
  feed(source: string) {
    for (const character of source) {
      if (this.invalid) return;
      // 数字/字面量结束的分隔符尚未消费，必须在同一轮交给容器语法处理。
      if (this.consumeToken(character)) continue;
      if (/^[ \t\r\n]$/.test(character)) continue;
      if (this.rootDone) {
        this.invalid = true;
        continue;
      }
      const frame = this.stack.at(-1);
      if (frame) this.consumeFrame(frame, character);
      else this.startValue(character);
    }
  }
  /**
   * 在输入末尾验证当前词法是否完整。
   */
  private finishToken(): void {
    if (this.token === "number" && this.numberToken?.complete()) {
      this.token = null;
      this.completeValue();
    }
    if (this.token === "literal" && this.literalIndex === this.literal.length) {
      this.token = null;
      this.completeValue();
    }
  }

  /**
   * 完成末尾词法并检查根值和容器是否完整结束。
   */
  finish(): { valid: boolean; type: string | null } {
    this.finishToken();
    const valid =
      !this.invalid &&
      this.token === null &&
      this.rootDone &&
      this.stack.length === 0;
    return { valid, type: valid && this.rootObject ? this.lastType : null };
  }
}

/**
 * 按响应字节预算组织 JSONL 行窗口和原文定位。
 */
import { budgetError, jsonBytes } from "../protocol.js";
import { jsonlFilterType } from "../conversation/index.js";
import type {
  RolloutLineRecord,
  RolloutMetadata,
  RolloutPageData,
} from "../../rollout-reader.js";

interface PageOptions {
  revision: string;
  sessionId: string;
  line: number;
  limit: number;
  maxBytes: number;
}
/**
 * 维护普通行页的预算和原文定位。
 */
class RolloutPage {
  private readonly lines: Array<RolloutLineRecord & { filterType: string }> =
    [];
  private readonly rollout: RolloutMetadata & {
    startLine: number;
    endLine: number;
    pageSize: number;
  };
  private nextLine: number | null;
  /**
   * 保存原始行页及本次返回额度，初始化继续位置。
   */
  constructor(
    metadata: RolloutMetadata,
    private readonly options: PageOptions,
  ) {
    this.rollout = {
      ...metadata,
      startLine: 0,
      endLine: 0,
      pageSize: options.limit,
    };
    this.nextLine = options.line <= metadata.totalLines ? options.line : null;
  }
  /**
   * 组装当前累计内容和继续位置的响应。
   */
  body() {
    return {
      rollout: this.rollout,
      lines: this.lines,
      nextLine: this.nextLine,
    };
  }
  /**
   * 为超出响应预算的行保留下一次读取位置。
   */
  private deferLine(lineNumber: number): false {
    this.lines.pop();
    this.rollout.endLine = this.lines.at(-1)?.lineNumber ?? 0;
    this.rollout.startLine = this.lines[0]?.lineNumber ?? 0;
    this.nextLine = lineNumber;
    if (!this.lines.length) throw budgetError();
    return false;
  }
  /**
   * 接收当前行或字段，并按预算决定是否提交进度。
   */
  consume(source: RolloutLineRecord): boolean {
    // 分类基于固定预览限制，在预算 stub 替换前完成，预算不能改变筛选叶。
    const record = {
      ...source,
      filterType: jsonlFilterType(source, this.options),
    };
    this.lines.push(record);
    this.rollout.startLine ||= record.lineNumber;
    this.rollout.endLine = record.lineNumber;
    this.nextLine =
      record.lineNumber < this.rollout.totalLines
        ? record.lineNumber + 1
        : null;
    if (jsonBytes(this.body()) > this.options.maxBytes)
      this.lines[this.lines.length - 1] = {
        lineNumber: record.lineNumber,
        byteLength: record.byteLength,
        oversized: true,
        filterType: record.filterType,
      };
    if (jsonBytes(this.body()) > this.options.maxBytes)
      return this.deferLine(record.lineNumber);
    return true;
  }
}
/**
 * 将读取窗口裁到响应预算并保留原文入口。
 */
export function boundRolloutPage(page: RolloutPageData, options: PageOptions) {
  const result = new RolloutPage(page.rollout, options);
  const selected = page.lines
    .filter((record) => record.lineNumber >= options.line)
    .slice(0, options.limit);
  for (const source of selected) {
    if (!result.consume(source)) break;
  }
  return result.body();
}

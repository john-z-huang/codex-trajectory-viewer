import test from "node:test";
import assert from "node:assert/strict";
import { filtered } from "../../src/lib/history.ts";
import { turnSummaries } from "../../src/lib/turn-summary.ts";

const user = (content) => ({ type: "userMessage", content });
const assistant = (text, phase) => ({ type: "agentMessage", text, phase });
const turn = (id, items) => ({ id, items, status: "completed" });

test("预览只取本轮用户正文和助手答复，去掉环境说明并保留附件顺序", () => {
  const rows = [
    turn("one", [
      user([
        {
          type: "text",
          text: "<environment_context>setup</environment_context>",
        },
      ]),
      user([
        { type: "image", url: "https://invalid.example/image" },
        { type: "text", text: "分析\n 这段内容" },
        { type: "localAudio", path: "/private/audio" },
      ]),
      assistant("先检查", "commentary"),
      assistant("## **已完成**", "final_answer"),
      assistant("进度更新", "commentary"),
    ]),
    turn("two", [assistant("旧版回复"), assistant("最后一条")]),
  ];
  const [first, second] = turnSummaries(rows, true);
  assert.equal(first.number, "倒数第 2 轮");
  assert.equal(first.prompt, "[图片] 分析 这段内容 [音频]");
  assert.equal(first.reply, "已完成");
  assert.equal(first.final, true);
  assert.equal(second.number, "最新一轮");
  assert.equal(second.final, false);
  assert.equal(second.title, "最后一条");
  assert.equal(turnSummaries(rows, false)[1].number, "第 2 轮");
});

test("整轮构成不随搜索裁剪，改动文件按成功记录去重，保留未知活动", () => {
  const changes = [{ path: "a.ts" }, { path: "b.ts" }];
  const row = turn("work", [
    { type: "commandExecution", command: "echo test", status: "completed" },
    { type: "fileChange", status: "completed", changes },
    { type: "fileChange", status: "completed", changes },
    {
      type: "fileChange",
      status: "failed",
      changes: [{ path: "not-written" }],
    },
    { type: "futureActivity" },
  ]);
  const [summary] = turnSummaries([row], false);
  assert.deepEqual(summary.paths, ["a.ts", "b.ts"]);
  assert.equal(summary.counts.get("文件改动"), 3);
  assert.equal(summary.counts.get("futureActivity"), 1);
  assert.equal(summary.failed, 1);
  assert.match(summary.option, /echo test/);
  assert.equal(filtered([row], "test", "commandExecution")[0].items.length, 1);
  assert.equal(summary.turn.items.length, 5);
});

test("空轮次和错误仍可按 ID 精确找到，短关键词不会误匹配轮次 ID", () => {
  const failed = {
    ...turn("failed-id", []),
    status: "failed",
    error: { message: "合成错误" },
  };
  const empty = { ...turn("empty", []), status: "interrupted" };
  const rows = [failed, empty, turn("last-id", [assistant("回答")])];
  const summaries = turnSummaries(rows, false);
  assert.match(summaries[0].option, /合成错误.*失败/);
  assert.match(summaries[1].option, /未记录活动.*已中断/);
  assert.deepEqual(filtered(rows, "FAILED-ID", ""), [failed]);
  assert.deepEqual(filtered(rows, "id", ""), []);
  assert.deepEqual(filtered(rows, "last-id", "commandExecution"), []);
});

#!/usr/bin/env node
// 仅供合成测试使用，未知调用和非标准启动方式会立即令测试失败。
import { createInterface } from "node:readline";
import { history, thread } from "./history.js";
import { appendFileSync, existsSync } from "node:fs";
if (process.argv[2] !== "app-server" || process.argv[3] !== "--stdio")
  throw Error("意外启动方式");
const api = history([
  thread("example", { preview: "synthetic production startup" }),
]);
let initialized = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  if (existsSync("capture")) appendFileSync("capture", method + "\n");
  if (existsSync("timeout")) continue;
  if (existsSync("broken")) {
    console.log("broken");
    break;
  }
  if (method === "initialize") {
    const result = existsSync("invalid-init") ? {} : { userAgent: "synthetic" };
    const reply = JSON.stringify({ id, result });
    process.stdout.write(reply.slice(0, 5));
    await new Promise((resolve) => setTimeout(resolve, 5));
    console.log(reply.slice(5));
    continue;
  }
  if (method === "initialized") {
    initialized = true;
    continue;
  }
  if (!initialized) throw Error("未握手");
  if (existsSync("interrupted")) process.exit(1);
  console.log(
    JSON.stringify({ id, result: await api.request(method, params) }),
  );
}

import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { parseArgs } from "../browser/arguments.js";

test("浏览器 CLI 参数默认选择两种提供方和两个目标页面", () => {
  assert.deepEqual(parseArgs([], { artifactRoot: "/tmp/browser-artifacts" }), {
    provider: "all",
    target: "all",
    artifactRoot: "/tmp/browser-artifacts",
    serve: false,
  });
});

test("浏览器 CLI 同时接受独立参数值与等号内联参数值", () => {
  assert.deepEqual(
    parseArgs(
      [
        "--provider",
        "playwright",
        "--target=logs",
        "--artifact-dir",
        "artifacts",
      ],
      { artifactRoot: "/tmp/default-artifacts" },
    ),
    {
      provider: "playwright",
      target: "logs",
      artifactRoot: path.resolve("artifacts"),
      serve: false,
    },
  );
});

test("浏览器 CLI 拒绝缺失值、非法选项和不兼容的 serve 参数", () => {
  const invalidArguments = [
    [["--provider"], /--provider requires a value/],
    [["--target", "--serve"], /--target requires a value/],
    [["--artifact-dir", "--serve"], /--artifact-dir requires a value/],
    [["--provider=other"], /--provider must be all, playwright, or devtools/],
    [["--target=unknown"], /--target must be all, main, or logs/],
    [["--unknown"], /Unknown argument: --unknown/],
    [["--serve", "--serve"], /--serve may only be supplied once/],
    [
      ["--serve", "--provider=playwright"],
      /--serve cannot be combined with --provider/,
    ],
  ];

  for (const [argumentsList, expectedError] of invalidArguments) {
    assert.throws(() => parseArgs(argumentsList), expectedError);
  }
});

test("浏览器 CLI 帮助在解析运行选项前直接返回", () => {
  assert.deepEqual(parseArgs(["--help", "--invalid"]), { help: true });
  assert.deepEqual(parseArgs(["-h"]), { help: true });
});

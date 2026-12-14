# 跨项目集成测试

在根目录完成 `npm run install:all` 后运行 `npm run test:integration`。该入口先构建轨迹 Server 和 MCP，再验证真实开发代理、跨服务/页面的子代理身份行为，以及编译后 MCP/HTTP 的合成会话读取契约；各项目自身的单元测试分别归所属子包。仅使用隔离合成数据，不读取真实 Codex 会话或数据库行。

[逻辑轨迹回归](../../integration-tests/test/logical-trajectory.test.js) 使用隔离的 JSONL 和 SQLite 通过本机 HTTP 服务跨页读取同一次调用，核对 Web 模型中的稳定身份、独立证据、原文与搜索位置，并比较读取前后的源文件。

MCP 跨包场景位于 `test/mcp/`，按 analysis、filters、classification、lifecycle、真实入口安全与捕获等行为分文件，复用的合成数据准备位于 `test/mcp/fixtures/`。集成包显式发现 `test/*.test.js` 和 `test/mcp/*.test.js`，不递归发现 fixtures 或真实 suite。测试保持 JavaScript，通过各包的编译产物和公开入口验证协议与数据流。

## 显式手工 MCP 真实数据验收

`test:mcp:real` 是独立真实数据回归入口，`test:mcp:local` 是同一套完整回归的兼容命令；默认 `npm test`、`test:integration` 和 CI 均不调用。原有 mock 用例按协议、HTTP、rollout 与 SQLite 职责放在 `trajectory-mcp/test/trajectory/`，默认入口保留；真实 suite 独立位于 `trajectory-mcp/test/live/`。它需要 Node.js >=24，以使用 Node 权限模型；缺少 `--allow-real-data`、目标配置、至少一个子代理目标，或在 CI 中运行时均拒绝执行，不访问真实来源。

此验收仅用于明确授权的开发机已有 Root 会话及其直接子代理记录。本次授权针对当前开发机的特定会话，不能把示例配置复制到另一台机器后直接运行。换机器必须使用该机已有的真实 session/thread ID，并核对 `CODEX_HOME`、`CODEX_SQLITE_HOME`；两者默认沿用 Server 的源目录规则。Session ID 与 Thread ID 分别填写并由脚本核对，不假设它们始终相同。不要把真实 ID、配置或报告提交到 Git。

在源目录之外，例如 `/private/tmp/ctv-mcp-local-targets.json`，准备如下配置。占位符必须替换为授权的本机 UUID，提供 1–16 个直接子代理；Session/Thread 两字段均必填，不同目标的 ID 不可重复，没有内置默认目标：

```json
{
  "root": {
    "sessionId": "<本机 Root Session UUID>",
    "threadId": "<本机 Root Thread UUID>"
  },
  "subagents": [
    {
      "sessionId": "<本机子代理 Session UUID>",
      "threadId": "<本机子代理 Thread UUID>"
    }
  ]
}
```

在仓库根执行：

```sh
npm run build:server
npm run build:mcp
npm run test:mcp:real -- --allow-real-data --targets /private/tmp/ctv-mcp-local-targets.json
```

`npm run test:mcp:local -- --allow-real-data --targets /private/tmp/ctv-mcp-local-targets.json` 兼容运行同一 suite，运行前仍需完成上述构建。

入口先只读验证目标配置位于源目录之外，再创建自身专属临时目录，以 `--permission` 重启自身 Node，使文件写权限仅覆盖该临时目录，源目录无写权限；MCP 子进程也只有只读文件权限。脚本自行创建不注入 logger 的 `createAppServer({ home, sqliteHome })`，只监听 `127.0.0.1` 随机端口，不要求已有 Server，不干预真实 Codex runtime，只关闭自身实例。源数据写入禁令、固定三库范围和私有只读 SQLite 快照机制不变，不上传数据。

运行结束清理临时运行数据及副本，完整运行的脱敏 JSON 报告仅留在私有 `/tmp` 目录；前置检查、捕获失败或中断时可能只有固定错误状态，没有完整 case 报告。stdout 只输出固定状态、计数、耗时和报告路径，不输出正文、搜索词、cwd、版本 token 或原始错误。报告中的每项检查分别标记 `PASS`、`FAIL`、`SKIP`；缺库、空来源或没有可用字段明确标记 `SKIP`，不能当作功能通过。来源版本过期会有限刷新，耗尽后标记 `FAIL`。

总结果 `PASS` 表示没有失败或跳过，退出码为 `0`；没有失败但有跳过时为 `PARTIAL`，退出码为 `2`；存在失败时为 `FAIL`，退出码为 `1`。不能把 `PARTIAL` 当作全部功能通过，也不能因另一次运行通过而改写此前失败的记录。

suite 将原有九个 mock 测试的契约拆成可独立报告的细项，覆盖初始化指引、筛选校验、工具发现与读取、身份/版本、URL 校验、重定向/超时/取消、POST 大小、本地并发队列及预算/编码续读。报告的 `originalCases` 保留原测试到细项的映射，`expectedCoverage` 列出每个目标应执行的 case、模式及前提；未执行的预期用例记为失败。

每个细项明确区分 `real_backend`（真实记录读取）、`fault_injection`（只在本机回环代理注入传输故障）和 `local_validation`（不依赖真实记录的客户端参数/边界检查）。不伪造或写入真实记录来凑齐 BLOB、重复自然 ID、坏行等场景；真实数据未满足前提时标记 `SKIP`。采样内未观察到某类记录，只能说明 `not_observed_within_sample`，不能推断整个来源不存在。报告的 `limits` 记录有界采样、分页、分块、完整值和重试额度；版本重试耗尽及业务异常属于失败，不用 `SKIP` 掩盖。

真实数据读取 suite 显式使用外部服务模式，将 MCP 指向测试创建的回环 Server/代理，不因调用数据工具另起托管进程；托管服务的启动、所有权和停止另由隔离合成测试验证。

### 可选固定 SQLite 输入

默认直接针对活跃来源运行，报告 `sourceMode: "live"`。若需要在同一轮回归中稳定 SQLite 输入，可显式增加：

```sh
npm run test:mcp:real -- --allow-real-data --targets /private/tmp/ctv-mcp-local-targets.json --snapshot-sqlite
```

该模式仍直接读取原始 JSONL；仅将固定的 `state_5.sqlite`、`thread_history_1.sqlite`、`goals_1.sqlite` 通过既有快照 helper 逐库捕获主文件及 WAL，作为整轮复用的私有临时 SQLite 来源。每次捕获尝试在 helper 完成最终一致性校验后才发布；库文件设为 `0400`、来源目录设为 `0500`。捕获阶段和回归阶段在不同 Node 权限进程中执行，写授权目录分离；回归只能读取固定来源，报告另记 `frozenSourceWritePermission: false`。不修改真实源文件，不上传副本。

报告标记 `sourceMode: "frozen_sqlite"`，并用 `sqliteCapture` 记录 `startedAt`、`finishedAt`、逐库 `database` / `status` / `code`。真正缺失的源库为 `SKIP` / `database_missing`；成功捕获为 `PASS` / `captured`。繁忙、权限或其他捕获错误为 `FAIL` / `snapshot_capture_failed`，不会启动 suite，也不能解释为该库功能通过。此时 CLI 可能只返回固定错误而没有完整报告。正常结束、捕获失败或受支持的中断清理临时原始副本和运行目录；中断时不保证已有报告。

`sqliteCapture.consistency` 为 `per_database_capture_not_atomic_across_databases_or_jsonl`：逐库捕获不是跨库或与 JSONL 的原子快照。固定输入能降低整轮读取期间 SQLite 并发变化的影响，但捕获本身仍可能繁忙失败，JSONL 仍可能追加或过期。live 模式观察到的 busy/stale 与固定输入下的兼容性覆盖是不同证据；固定模式的结果不追溯改写此前 live 模式的失败。

活跃 Root 及子代理可能被真实 Codex runtime 继续追加。报告的 source stat 变化只是一项观察，不能据此归因 MCP 写入，也不能据未变化证明全部只读属性。合成测试的完整内容/哈希只读断言仍独立保留；手工验收补充真实数据兼容性证据。此文档说明运行方法，不代表该机各项检查已经通过。

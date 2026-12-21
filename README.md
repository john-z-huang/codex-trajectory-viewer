# Codex Trajectory Viewer

在本机浏览已有的 Codex 会话。Node.js 服务通过独立的 Codex App Server 子进程读取本地历史，React 页面提供两个视图。

- **会话轨迹**按轮次显示用户消息、助手回复、工具结果、命令、文件改动和其他协议条目。支持类型筛选、跨页查找、查看及复制协议 JSON。
- **会话树**按轮次展开活动，显示工具状态、耗时、并发区间和有证据的父子关联。节点可跳回对应活动。详见[分析口径](docs/trajectory-analysis.md)与[用量限制](docs/token-usage.md)。

侧栏按完整工作目录分组，支持归档会话、子代理、多标签和刷新。首次打开只请求列表。历史内容以 App Server 的响应为准。旧版历史可能缺少部分命令、推理或用量记录，查看器不会自行打开 JSONL 或 SQLite 补齐。

## 安装与运行

建议使用 Node.js 24，工作区固定 pnpm 10.18.3，依赖使用根锁文件。安装时使用 pnpm 的冻结锁文件选项。还需安装 Codex CLI，当前协议和真实隔离测试使用 **0.179.0**。可通过 `CODEX_BIN` 指定可执行文件的绝对路径，默认从 PATH 解析 `codex`。

从根目录运行下列 package.json 脚本。开发用 `dev`，生产依次使用 `build` 和 `start`。开发模式访问终端打印的 Vite 地址，默认是 <http://127.0.0.1:5173>。生产模式由 API 服务托管编译好的页面，默认是 <http://127.0.0.1:4317>。可通过 `PORT` 覆盖 API 端口。Ctrl-C 关闭当前服务及其管理的子进程。

## 数据边界

`CODEX_HOME` 默认为用户目录下的 `.codex`。设置了 `CODEX_SQLITE_HOME` 时将它传给官方服务。查看器仅通过 stdio 握手和查询本地历史，不创建、恢复、派生线程，不发起轮次、调用模型或执行历史中的命令。**官方服务可能自行维护索引和数据库**。查看器不会连接已有的 App Server 实例，也没有通用 RPC 转发路由。

Web 与 API 只监听本机回环地址。浏览器不请求消息内的图片，Markdown 禁用原始 HTML 和危险链接。子进程关闭分析和遥测导出，使用受限环境。它仍是用户安装的本机程序，进程配置不提供操作系统级断网隔离。

## HTTP API

| GET 路径                      | 返回内容                                                     |
| ----------------------------- | ------------------------------------------------------------ |
| `/api/sessions`               | 当前与归档线程的摘要数组                                     |
| `/api/sessions/{id}`          | 已发现会话的摘要、线程、可用目标、最近 20 个轮次和上一页游标 |
| `/api/sessions/{id}?cursor=…` | 更早一页，轮次按时间正序排列                                 |

仅使用列表返回的不透明 ID。接口拒绝任意文件路径、旧来源选择、原始文件下载以及写操作。服务失败时页面提供重试。

## 工作区

| 模块                                                   | 职责                                                     |
| ------------------------------------------------------ | -------------------------------------------------------- |
| [Server](apps/server/README.md)                        | Node.js HTTP 服务、协议实现、只读查询组合与 Effect 4.2.0 |
| [Web](apps/web/README.md)                              | React、Vite、标签工作区、会话轨迹和会话树                |
| [协议包](packages/codex-app-server-protocol/README.md) | 固定版本的官方 TypeScript 类型和许可                     |
| [预览包](packages/rollout-preview/README.md)           | 共用预览文本处理                                         |
| [集成测试](integration-tests/README.md)                | 真实隔离服务与 Vite 代理验证                             |
| [工具](tooling/README.md)                              | ESLint 和 Prettier 配置及依赖                            |

旧日志和 MCP 服务见[归档说明](archive/README.md)，不参与当前构建。

### 常用命令

以下均为根目录脚本名。

| 脚本                                  | 用途                                    |
| ------------------------------------- | --------------------------------------- |
| `dev:server`、`dev:web`               | 分开启动 API 或 Vite                    |
| `build:server`、`build:web`           | 独立构建一个应用                        |
| `check`、`format`                     | 检查代码质量、格式化本次改动            |
| `typecheck`、`test`、`build`          | 工作区类型、自动化测试、生产构建        |
| `test:integration`、`test:app-server` | 合成集成测试、显式启用官方 CLI 隔离测试 |
| `test:isolation`、`test:types`        | 独立部署与编译监听、HTTP 和协议类型契约 |
| `protocol:check`、`protocol:update`   | 校验、重新生成固定版本协议              |
| `test:browser`                        | 执行两套浏览器验收                      |

## 通过 CLI 验证真实页面

需要安装 `playwright-cli`、`chrome-devtools` 和 Chrome。可用 `PLAYWRIGHT_CLI_PATH`、`CHROME_DEVTOOLS_CLI_PATH`、`BROWSER_CHROME_PATH` 指定已有程序。脚本只使用隔离的临时资料、合成协议响应和回环服务，检查手动打开、跨页查找、两个视图、子代理跳转、控制台和网络。验证后清理本次实例，证据保存在忽略的 `.browser-artifacts/`。

用 `test:browser:playwright` 或 `test:browser:devtools` 单独排查。需要保留页面时使用 `browser:serve`，按打印的 URL 和 manual.json 中的隔离会话信息操作，结束时关闭本次 CLI 会话并按 Ctrl-C。可用 `BROWSER_ARTIFACT_DIR` 指向 Codex 数据目录之外的证据目录。

# 安装到 Codex

本项目以本地 stdio MCP 进程向 Codex 提供轨迹读取工具，再通过回环 HTTP 调用轨迹 Server。无需构建或启动 Web；Codex 不直接把轨迹 Server 的 HTTP 地址当作 MCP 地址。

在仓库根运行 `npm run install:mcp:codex`，完成后重新启动 Codex 或打开新会话，即可直接使用轨迹工具；必需的轨迹 Server 会按需启动，无需先手动运行 `npm start`。

## 前置条件

- 本机已安装 Node.js、npm 和 Codex CLI，`codex` 在当前终端的 `PATH` 中可用。Node.js 版本要求见各包 `package.json`；推荐使用 Node.js 24 以兼容完整开发工具和手工验收入口。
- 已取得本仓库的完整本地目录，包含相邻 `shared/`、`trajectory-server/`、`trajectory-mcp/`。后续保持安装路径可用，Codex 将通过绝对路径启动编译产物。
- 注册到预期的本机 Codex 配置环境；CLI、桌面端和 IDE 在同一 Codex host 共享 MCP 配置。参考 [OpenAI 官方 MCP 配置说明](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。

## 一步安装并登记

在仓库根执行：

```sh
npm run install:mcp:codex
```

脚本独立安装 `shared/`、`trajectory-server/` 和 `trajectory-mcp/` 的锁定依赖，构建 Server（含共享包）和 MCP，再调用官方 `codex mcp add` 登记名为 `codex-trajectory` 的 stdio 服务。启动命令使用本次 Node 可执行文件的绝对路径，参数使用 `trajectory-mcp/dist/index.js` 的绝对路径，环境变量 `CTV_MCP_SERVER_URL` 默认设为 `http://127.0.0.1:4317`，并登记 `CTV_MCP_MANAGE_SERVER=1` 启用按需托管。

执行安装脚本会通过官方 CLI 有意写入 MCP 配置；它不会修改已有 Codex 执行记录。会话读取仍遵守 JSONL、数据库及伴随文件只读边界。脚本不在后台启动 HTTP Server。

Codex 按登记命令启动 MCP stdio 进程；第一次数据调用按需启动默认监听 `127.0.0.1:4317` 的专用轨迹 Server，或复用已有外部服务。不要另将 `npm run start:mcp` 作为协议命令，其 npm 输出可能混入 stdout。安装脚本本身不会立即或在后台启动 HTTP Server。

Codex 也可显式调用 `start_trajectory_server({})`、`status_trajectory_server({})`、`stop_trajectory_server({})`。状态查询不启动服务；停止仅作用于当前 MCP 自己启动的 child，不能终止复用的外部服务。MCP 退出时回收自己的服务。此功能只管理轨迹 Server，不启动或管理 Web、日志 API 或日志 Web；专用宿主不写应用日志。缺少编译产物时需重新构建，不会在工具调用时自动编译。

## 自定义与重复安装

```sh
# 使用自定义名称和 HTTP Server 端口
npm run install:mcp:codex -- --name my-trajectory --server-url http://127.0.0.1:4327
```

托管模式会使用登记的端口。若希望自行启动并维护已有 HTTP Server，可改用外部模式 `CTV_MCP_MANAGE_SERVER=0`，在另一个终端运行对应端口的 `npm start`；外部模式仅提供八个数据工具，不提供三个生命周期工具，详见 [模式与所有权](trajectory-mcp/README.md#按需服务与所有权)。

| 参数               | 作用                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------- |
| `--name NAME`      | 默认 `codex-trajectory`；最多 64 个字符，以 ASCII 字母/数字开头，可包含字母、数字、`_`、`-` |
| `--server-url URL` | 指定轨迹 Server 的 `http://127.0.0.1:PORT` 地址；无凭据、路径、查询或片段                   |
| `--skip-setup`     | 跳过依赖安装与构建，核对已有编译入口后登记；需自行先准备依赖和产物                          |
| `--dry-run`        | 只输出计划，不调用 npm/Codex，也不读取 Codex 配置                                           |

脚本仅查询指定名称的登记：command、args、env 相同且正常启用、使用默认限制时，重复运行视为成功；同名不同配置会拒绝覆盖。登记后通过 `codex mcp get NAME --json` 回读确认。需要更换名称、端口、Node 或仓库路径时，使用新名称，或先按下述卸载命令移除旧登记后重新安装。脚本不会静默覆盖已有 MCP 配置；缺少 CLI、构建失败或登记失败时返回非零状态。

登记命令失败或登记后回读失败时，配置可能已部分写入；先用 `codex mcp get NAME --json` 检查。脚本不自动回滚配置，也不打印原始配置或外部命令错误内容。`--dry-run` 可先检查计划，不会执行真实登记。

## 确认加载与使用

```sh
codex mcp get codex-trajectory --json
codex mcp list
```

自定义名称时替换命令中的 `codex-trajectory`。检查登记的 stdio command、绝对入口路径、Server URL 与托管环境变量是否正确。重新启动 Codex 或打开新会话，再通过 `/mcp` 查看连接状态；不依赖配置热重载。CLI 的 `get` / `list` 确认配置存在；实际调用会验证数据访问，托管模式按需启动 HTTP Server。

可以请 Codex：“使用 codex-trajectory 查找指定 Session ID 的概览，再读取 JSONL 中的用户消息和助手消息。”工具参数、分页、类型筛选和错误恢复见 [MCP 使用说明](trajectory-mcp/README.md)。MCP 不内置分析模型 API，也不需要单独配置 API key。

## 手工等价登记

若依赖和构建产物已准备好，也可直接使用官方 CLI。把以下路径替换为本机 Node 可执行文件和本仓库编译入口的绝对路径：

```sh
codex mcp add codex-trajectory \
  --env CTV_MCP_SERVER_URL=http://127.0.0.1:4317 \
  --env CTV_MCP_MANAGE_SERVER=1 \
  -- /absolute/path/to/node /absolute/path/to/codex-trajectory-viewer/trajectory-mcp/dist/index.js
```

这是 stdio 登记，`--` 后跟本地进程命令；不要使用 `--url http://127.0.0.1:4317`，该地址是 MCP 进程内部访问的轨迹 HTTP API，不提供 MCP Streamable HTTP。官方语法与管理入口见 [OpenAI MCP 文档](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。

## 卸载与迁移

```sh
codex mcp remove codex-trajectory
```

此命令仅删除指定名称的 MCP 配置，不删除会话记录、数据库、仓库或构建产物；已经运行的 MCP 可先调用停止工具并退出，外部 HTTP Server 仍由其所有者管理。迁移机器或移动仓库后需在新路径重新构建和登记，并核对 Server 端口及 `CODEX_HOME` / `CODEX_SQLITE_HOME`；不要沿用失效的绝对路径。

默认测试和 CI 继续只使用合成数据。独立 `test:mcp:real` 真实回归必须显式授权并提供本机已有目标，方法见 [独立真实回归说明](integration-tests/README.md#显式手工-mcp-真实数据验收)；登记配置本身不代表各工具已经通过真实数据验收，缺少真实样本前提的子场景应如实标记 `SKIP`。

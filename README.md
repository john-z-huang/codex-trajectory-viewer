# Codex Trajectory Viewer

在本机浏览已有的 Codex 会话。Node.js 服务通过独立的 Codex App Server 子进程读取本地历史，React 页面提供两个视图。

- **会话轨迹**按轮次显示用户消息、助手回复、工具结果、命令、文件改动和其他协议条目。支持类型筛选、跨页查找、查看及复制协议 JSON。
- **会话树**按轮次展开活动，显示工具状态、耗时、并发区间和有证据的父子关联。节点可跳回对应活动。详见[分析口径](docs/trajectory-analysis.md)与[用量限制](docs/token-usage.md)。

侧栏按完整工作目录分组，支持归档会话、子代理、多标签和刷新。首次打开只加载置顶项目的会话列表，点击会话后才读取轮次。历史以 App Server 响应为主。默认还会只读加载当前线程的本地 JSONL（含 Zstandard 压缩历史），补充注入指令、工具发现和运行上下文等历史记录。设置 `VIEWER_HISTORY_COMPAT=0` 并重启服务可关闭补充。

## 浏览全部项目

点击侧栏的「浏览全部项目」，按最近活动顺序查看本地项目、完整工作目录和根会话数。在下拉框顶部输入项目名或路径片段即可筛选，匹配时忽略大小写。仅有一个匹配项目时可按 Enter 选中。清空输入或重新打开下拉框可恢复全部项目。

下拉框、「置顶项目列表」和「项目会话」中项目名称右侧的数字只统计活动和归档的主会话（Root Agent）。每个会话组的数量包含该会话及其所有下级会话，包括子代理和 Guardian 审查会话。

选中项目后，会话与置顶项目列表一样按根会话分组。展开会话组后，点击具体会话打开轨迹。按标题或线程 ID 筛选时会保留父级。切换项目或点击「返回置顶」都会保留已打开的标签。点击刷新可重新读取目录和当前项目。

项目来自 Codex App Server 能发现的会话，包含活动和归档线程。按完整工作目录区分同名项目，子代理按已确认的父级归入根项目，缺少目录的会话显示在「项目未知」。没有可发现会话的目录不会出现在下拉框中。

## 置顶项目

首次打开时自动创建 `~/.config/codex-trajectory-viewer/pinned-projects.json`。默认列表为空，此时不查询 Codex。点击侧栏「置顶项目列表」旁的「修改」，可以输入完整项目路径，也可以从当前搜索结果中添加项目。点击保存后列表立即更新。移除置顶只修改查看器配置，保留本地 Codex 历史。

```json
{
  "pinnedProjects": ["/Users/me/projects/example", "/Users/me/work/demo"]
}
```

配置按路径顺序展示，手动编辑后可点击刷新。点击项目标题折叠或展开整个项目。搜索框同时筛选置顶会话和查找未置顶项目。完整绝对路径按目录精确查询，其他关键词在用户输入后按需匹配 App Server 的本地索引元数据，再加载命中目录的会话。清空搜索会收起临时结果，保留已打开的标签。

## 安装与运行

项目固定使用 Node.js 24.21.0，工作区固定 pnpm 10.18.3，依赖使用根锁文件。安装时使用 pnpm 的冻结锁文件选项。还需安装 Codex CLI，当前协议和真实隔离测试使用 **0.179.0**。可通过 `CODEX_BIN` 指定可执行文件的绝对路径，默认从 PATH 解析 `codex`。

从根目录运行下列 package.json 脚本。开发用 `dev`，生产依次使用 `build` 和 `start`。开发模式访问终端打印的 Vite 地址，默认是 <http://127.0.0.1:5173>。生产模式由 API 服务托管编译好的页面，默认是 <http://127.0.0.1:4317>。可通过 `PORT` 覆盖 API 端口。Ctrl-C 关闭当前服务及其管理的子进程。

## 数据边界

`CODEX_HOME` 默认为用户目录下的 `.codex`。设置了 `CODEX_SQLITE_HOME` 时将它传给官方服务。查看器通过 stdio 握手和查询本地历史，官方路径缺失时可从本地 SQLite 索引只读定位文件，不创建、恢复、派生线程，不发起轮次、调用模型或执行历史中的命令。**官方服务可能自行维护索引和数据库**。查看器不会连接已有的 App Server 实例，也没有通用 RPC 转发路由。

Web 与 API 只监听本机回环地址。浏览器不请求消息内的图片，Markdown 禁用原始 HTML 和危险链接。子进程关闭分析和遥测导出，使用受限环境。它仍是用户安装的本机程序，进程配置不提供操作系统级断网隔离。

## HTTP API

| GET 路径                      | 返回内容                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `/api/projects`               | 全部已发现项目，含 `id`、`name`、`cwd`、`sessionCount` 和 `rootSessionCount` |
| `/api/projects/{id}/sessions` | 指定项目的会话摘要，含名称 `title`、线程 ID `threadId` 和详情 ID `id`        |
| `/api/pinned-projects`        | 置顶项目的完整目录列表                                                       |
| `/api/sessions`               | 置顶项目的当前与归档线程摘要                                                 |
| `/api/sessions?q=…`           | 关键词或完整目录命中的未置顶项目会话摘要                                     |
| `/api/sessions/{id}`          | 已发现会话的摘要、线程、可用目标、最近 20 个轮次和上一页游标                 |
| `/api/sessions/{id}?cursor=…` | 更早一页，轮次按时间正序排列                                                 |

先用 `/api/projects` 获取项目 ID，再按 ID 取会话列表。`rootSessionCount` 是下拉框显示的根会话数，`sessionCount` 是包含代理的全部线程数。项目计数和列表使用最近一次成功读取的目录。服务重启或项目消失后，旧 ID 返回 404，可重新查询目录。摘要中的 `sessionId` 和 `threadId` 均为线程 ID，`treeId` 是同树线程可共享的协议会话 ID。

详情只接受会话列表或已核实的关联会话返回的不透明 ID。子代理按直接父级归入根项目，即使工作目录不同也可在侧栏和两个视图顶部打开。若列表遗漏代理，读取到对应轮次时会按活动记录补查代理元数据。历史接口拒绝任意文件路径、原始文件下载及写操作。唯一的写入接口为 `PUT /api/pinned-projects`，只接受本机同源 JSON，按上面的格式替换固定位置的置顶配置。

## 工作区

| 模块                                                   | 职责                                                     |
| ------------------------------------------------------ | -------------------------------------------------------- |
| [Server](apps/server/README.md)                        | Node.js HTTP 服务、协议实现、只读查询组合与 Effect 4.2.0 |
| [Web](apps/web/README.md)                              | React、Vite、标签工作区、会话轨迹和会话树                |
| [协议包](packages/codex-app-server-protocol/README.md) | 固定版本的官方 TypeScript 类型和许可                     |
| [会话预览包](packages/session-preview/README.md)       | 会话标题和轮次摘要的共用文本处理                         |
| [集成测试](integration-tests/README.md)                | 真实隔离服务与 Vite 代理验证                             |
| [工具](tooling/README.md)                              | ESLint 和 Prettier 配置及依赖                            |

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

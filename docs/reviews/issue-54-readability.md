# Issue #54 可读性与模块边界审核

本记录针对 Issue #54 的读取能力、托管服务及其验证代码。Source 基线为 `e88a200`，PR base 为 `e2bae337`；审核依据为当前 `CODE_SPECIFICATION.md` 及同语义的全局 TS/JS 规范，重点覆盖第 11 节功能模块化，以及新增代码的复杂度和人工评审要求。不记录真实会话内容、目标配置或私有回归报告。

## 职责与依赖方向

| 位置                                           | 职责与评审入口                                                                                           |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `trajectory-mcp/src/index.ts`、`mcp-server.ts` | stdio 生命周期与 SDK Server 组合，连接两个功能模块                                                       |
| `trajectory-mcp/src/trajectory/`               | 会话身份、JSONL 与 SQLite 工具，独立 DTO、类型筛选、HTTP 读取及预览预算；`index.ts` 暴露组合所需接口     |
| `trajectory-mcp/src/lifecycle/`                | 身份探测、托管进程创建/回收及生命周期工具；`index.ts` 暴露服务与注册入口                                 |
| `trajectory-mcp/src/shared/`                   | 跨功能复用的错误、回环 URL 校验、JSON 对象收窄、结果编码与预算边界                                       |
| `trajectory-server/server/analysis/`           | MCP 数据 API、会话概览、JSONL 有界读取、SQLite 表/字段读取及类型分类                                     |
| `scripts/mcp-install/`                         | 安装计划、目标配置比较、官方 CLI 调用；根脚本保留可执行命令入口                                          |
| `scripts/dev/`                                 | 开发会话就绪顺序与子进程清理，根 `dev.js` 保留命令和公开启动入口                                         |
| `scripts/browser/`                             | 参数、CLI 命令/输出、providers、手工模式、信号和清理；harness 内聚 workspace、合成数据、运行服务与所有权 |
| `scripts/isolation/`                           | 独立构建、编译产物运行、包依赖、MCP stdio 与日志代理验收                                                 |
| `scripts/type-pipeline/`                       | shared watch 与 Node 重启、HTTP/DTO 契约、客户端类型断言三个阶段                                         |

组合层依赖功能模块的公共接口，功能模块按需依赖 `shared`；`shared` 不反向导入功能模块。轨迹 HTTP 读取和托管进程通过组合层的启动回调协调，避免两个功能模块互相引用。模块内部直接导入本功能文件，不经自身公共入口绕行。对外采用具名导出，公共入口不聚合全部内部实现。

Server analysis 的协调层为 `api`、`query`、`http`、`protocol` 和 `sqlite-view`；下层按 `sessions`、`rollout`、`conversation`、`sqlite` 分责，增量 JSON 状态机内聚在 `sqlite/json`。`analysis/index.ts` 仅暴露两个路由处理器和 `AnalysisApiOptions`。SQLite 路由适配位于协调层，依赖 `sqlite/index.ts`，SQLite 能力不回导 HTTP 适配器；因此读取接口中的类型依赖也保持单向。Server 主入口保留 `createAppServer`、`discoverSessions`，并显式导出只读捕获公共能力 `withSQLiteSnapshot`。

文件按会话、rollout、SQLite、HTTP 请求、进程与安装流程等实际职责分组。模块化变更量较大，适合按 MCP 数据读取、Server 数据边界、生命周期、安装编排、测试能力分批评审；每批沿输入、状态变化、输出与错误恢复追踪。目录和函数拆分应帮助理解上述流程，不能仅以文件变短作为可读性证明。

脚本保留根命令入口，`dev/session` 协调就绪与退出，`dev/process` 管理进程；浏览器执行由 `smoke-execution` 组合 provider 与证据检查，harness 内分开临时工作区、合成数据、服务启动和资源所有权。隔离验证按构建、编译运行、包检查及日志代理分责；类型验证入口顺序调用三个具名阶段。此次迁移跨越产品数据契约与验收入口，按这些可验证能力审查大 diff，避免把格式、目录数量或函数数量作为重构价值本身。

## 兼容例外与渐进治理

MCP 根目录保留两个兼容转发入口：`src/api-client.ts` 和 `src/server-lifecycle.ts`。二者仅具名导出原公开能力，现有编译后导入路径继续可用；`src/mcp-server.ts` 则承担实际组合职责。没有为所有旧内部文件建立转发层。

七个公开位置参数签名超过三参数建议，按现有调用契约保留：

| 公开签名                            | 参数数 | 保留理由                                                 |
| ----------------------------------- | ------ | -------------------------------------------------------- |
| `McpClientError.constructor`        | 4      | 保留 code、message、recovery、details 的既有错误构造契约 |
| `TrajectoryApiClient.rolloutPage`   | 7      | 兼容既有行窗口、预算、取消与筛选调用                     |
| `TrajectoryApiClient.rolloutRaw`    | 6      | 兼容原始行及行内字节偏移读取                             |
| `TrajectoryApiClient.rolloutSearch` | 6      | 兼容原始位置上的搜索与筛选                               |
| `TrajectoryApiClient.sqlitePage`    | 8      | 兼容表版本、分页、预算、取消及筛选调用                   |
| `TrajectoryApiClient.sqliteValue`   | 8      | 兼容签名行引用、列名及原始字节续读                       |
| `TrajectoryApiClient.historySearch` | 6      | 兼容表版本、搜索位置及筛选调用                           |

脚本另保留一个独立兼容例外：`assertNetworkOutput(output, origin, label, apiPath)` 的四参数公开调用，分别对应 CLI 输出、允许来源、诊断标签和 API 路径；保留已有调用点与断言契约。例外合计八个签名，不放宽其他函数的参数限制。内部新增协调逻辑使用职责明确的请求或状态对象，继续遵守复杂度要求。未修改的 Web、日志应用及历史大函数沿用渐进治理；本次不为目录一致性迁移无关历史模块，也不把存量阈值问题计为新增能力已解决。

本次修改到的 `scanWindow` 使用扫描请求对象与访问者两参数，将索引窗口读取、逐行进度提交、当前物理行的字面匹配分开。`defer` 保留当前行给下一请求，`stop` 提交当前行后停止；超长行搜索限定本物理行边界，避免借用后一行的匹配。八个独立合成用例明确覆盖延后、停止、扫描上限、EOF、超大行跨块搜索及已取消请求。这些阶段沿用同一请求和进度上下文，拆分依据扫描状态变化与 I/O 边界。

## 测试组织与发现

测试继续使用项目既有的包内 `test/`，以功能子目录对应源码：MCP 的 `test/trajectory/`、`test/lifecycle/`，Server 的 analysis 能力测试，以及独立 `integration-tests/` 和 `scripts/test/`。这样保留 JavaScript、Node 内置测试和编译后 JS 的边界，无需为规范示例创建新的模板目录。

MCP 默认 `test` 显式发现 `test/trajectory/*.test.js`、`test/lifecycle/*.test.js` 和 `test/live/guards/*.test.js`。真实 suite 与其运行环境留在 `test/live/`，不由默认 glob 递归执行。真实记录的覆盖映射、前提跳过和脱敏报告规则见 [集成测试说明](../../integration-tests/README.md)。

`test/live/` 内按 `cases`、`config`、`sources`、`runtime`、`guards` 分责；运行协调进一步区分权限启动、执行和报告，固定 case 清单仍能直接映射原九个契约。跨包 `integration-tests/test/mcp/` 保留独立的正常/错误场景和明确断言，fixtures 只隐藏合成来源与子进程准备。六个真实入口的合成端到端场景在局部明确检查：live/frozen 的结果与源哈希、错误 Thread ID、缺少身份依据、捕获失败零工具调用，以及中断清理。真实来源仍须经过显式 opt-in，只有通过前置校验后才动态加载 Server 公共入口。

## 评审重点与证据边界

- 身份解析不得静默选择重复自然 ID；JSONL 与 SQLite 版本、游标和行引用不能混用。
- 响应预算、扫描窗和字段续读应保持前进性，空结果与同一行续字段不能导致漏读。
- 托管服务只回收自身 child；错误、取消、端口竞争和 MCP 退出都应保留所有权边界。
- 安装配置写入必须显式且只作用于指定服务；既有执行记录及 SQLite 源文件保持只读。
- 默认测试发现不能误启动真实 suite；真实样本缺前提时如实跳过，不能伪造记录。

最终静态依赖核查覆盖 309 个维护 TS/JS 文件、634 条边，包含 type-only 导入及本地 shared 包映射；169 个 type-import 语法项纳入统计，八处计算式导入另行人工核对。其中 Server 为 49 个 TypeScript 文件、162 条相对依赖边。没有发现缺失依赖、循环、`export *`、shared 反向依赖或子能力间违规深层导入。人工审查同时核对了公共入口、兼容签名、版本与预算状态、资源回收及关键断言的局部可读性；依赖结构与运行结果分别验收。

## 规模、注释与验证结果

规模核查使用有效代码行数，排除纯空行及纯注释行；七项指标为文件行数、函数行数、圈复杂度、控制流深度、参数数、语句数和回调嵌套。脚本 52 文件仅保留上述一个四参例外，MCP 生产 30 文件仅保留七个旧多参签名；新增 analysis、MCP 测试与跨包 MCP 场景的对应核查没有超限。全仓规模快照仍有 461 条历史及例外告警，含八个批准签名；普通 lint 通过不等于这些存量问题全部消除。

认知复杂度没有混入上述七项自动指标。本次人工审查沿输入校验、版本与预算状态、资源所有权、异常收尾和断言结果追踪控制流，检查 helper 是否有独立职责、关键操作能否在局部理解，以及公共接口是否减少跳转；不声称得到了全仓认知复杂度数值。

中文注释阶段覆盖 85 个 Server 维护文件、317 个具名函数声明、90 个具名函数 helper、111 个方法/访问器、14 个类、11 个构造器和 149 个测试调用点（含动态标题）。经同名符号语义校准后，独立复核确认注释阶段 85/85 文件去注释 AST 等价。随后单独翻译改动范围内的测试展示描述及必要名称引用；逐节点与嵌入 JS 解析确认，仅这些元数据变化，固定 ID、触发输入、fixture 和断言逻辑保留。最终 49 个生产 TS 文件仍与注释前 AST 等价；测试标题的有意变化单独核验，不混称最新 85 文件完全相同。

最终中文标题版本的独立验证结果：

| 检查                          | 已核结果与范围                                                                                                                          |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 默认 `npm test`               | 435/435，零失败、跳过与取消；shared 1、Server 169、Web 92、integration 58、orchestration 41、log-server 9、log-web 12、MCP 53           |
| ESLint / Prettier             | 231 个代码文件 / 240 个代码与配置文件，均无告警或失败                                                                                   |
| `build:all`                   | 五个独立应用构建成功                                                                                                                    |
| `test:isolation`              | 依赖路径修复后的完整独立安装、构建及运行验收成功                                                                                        |
| `test:types`                  | 原命令在沙箱外成功，保留 watch 与重启断言；MCP 契约 9/9                                                                                 |
| 双 CLI 浏览器                 | 主 Web/日志 Web × Playwright/DevTools 共 4/4 成功；核对 DOM、激活来源、console、network、预期非零故障及资源清理，合成来源不变           |
| 实际 Codex CLI 安装器隔离验收 | Codex CLI 0.166.0，14/14 成功；隔离配置下验证安装/登记、幂等与冲突、11 工具、按需启动/停止/重启、EOF 回收及合成源哈希不变，未写真实配置 |

类型验证的沙箱内 EMFILE/EPIPE、浏览器沙箱内 Chrome 权限阻断及修复前日志 Playwright context 失败均保留为失败证据。类型原命令和修复后 fresh 四路线浏览器验收在获准的沙箱外完成，没有删除 watch 断言或将受限环境中的失败改记为成功。

本记录只汇总代码事实和合成验证；不包含真实会话、机器目标配置或私有报告内容。最终结果由独立验证与总体验收提供，文档维护不将未执行的检查写为通过。

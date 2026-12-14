# 轨迹 Server

独立的本机 HTTP API，使用 Node.js 内置 SQLite 和编译后的 TypeScript ESM。Node.js 版本要求见 `package.json`；编译器固定为 TypeScript 6.0.3。

## 安装与运行

从仓库根目录安装依赖后，可独立运行服务端。

```bash
/bin/bash -c 'pnpm install --frozen-lockfile'
/bin/bash -c 'pnpm dev:server'
```

开发入口依次等待共享预览包与 Server 首次编译，再监听编译后的 ESM。根命令 `pnpm typecheck:server`、`pnpm test:server` 和 `pnpm build:server` 均先准备 [rollout-preview](../../packages/rollout-preview/README.md) 的 JS 和声明，再调用本包工具。只启动已有编译产物可在根目录运行 `pnpm start`。

`start` 直接运行 `server-dist/index.js`，不使用 TypeScript loader。生产运行需要本包的已编译 JavaScript，以及已安装的 `@codex-trajectory/rollout-preview` 包公开的 `dist/` JavaScript；不需要 React 或前端源码。部署复制依赖时必须保留该本地包的 `package.json` 与 `dist/`，不能留下指向缺失共享目录的链接。

Server 默认只监听 `127.0.0.1:4317`，可通过 `PORT` 指定端口。端口已占用时会显示具体地址并以非零状态退出，不终止已有服务或自动换端口。默认静态目录是相邻的 `../web/dist/`；生产页面需先构建 Web。`createAppServer({ root })` 仍可显式覆盖包含 `dist/` 的 Web 根目录，API 运行不要求静态页面存在。

## 轨迹定位

会话列表只在 JSONL 开头 128 KiB 内检查前 64 行。回退文件名中的 `<线程 UUID>_<rollout UUID>` 以前一个 UUID 标识线程。若有多条会话元数据，优先选择与文件名匹配的一条，其次取首条有 ID 的元数据。预览只取这段记录中的初始消息或首轮请求，不跨入下一段会话元数据。初始消息和用户角色的响应中，开头完整的环境或指令块会从预览中去除，原文保持不变。

[Web 逻辑轨迹模型](../web/README.md#逻辑轨迹模型) 在读取后组合轮次与活动。HTTP 请求仍使用发现列表中的会话 ID，JSONL 页、搜索和原文使用原始行号及 `revision`，SQLite 历史使用原始分页位置及 `supplementRevision`。活动 ID 仅用于展示层关联。

### 会话树的增量刷新

刷新时可向 `view=window` 传入上次的 `previousRevision`。当前版本不变时可直接保留已读行。版本变化时，服务端核对文件身份、旧字节长度和该范围内的 SHA-256，验证通过才返回 `rollout.continuation`。其中 `revision` 标识可接续的旧版本，`recheckLastLine` 表示文件增长前末行没有换行符，客户端需从该行重新读取。旧版本无效时仍返回最新窗口。

会话树用新版本请求 `view=page&exact=1`，从 `line` 指定的物理行读到本页末尾。省略 `exact` 时仍返回该行所在的整页。SQLite 历史独立按 `supplementRevision` 校验。

### 会话树的继承历史

当选定的 `session_meta` 含有 `history_base` 时，`view=window` 增加可选的 `treeHistory`。[历史链解析](server/session-api/history-base.ts)用文件名的最后一个 UUID 匹配 `history_base.thread_id`，只在已发现的活动和归档 JSONL 中查询。双 UUID 文件的第一个 UUID 仍标识逻辑线程。只沿继承范围内的元数据向前追溯。

`prefixes` 从最早的文件开始排列。每段返回来源摘要 `source`、该文件的分页元数据 `rollout`、原始字节截止位置 `endByteOffset` 和最后一个保留的物理行号 `lineLimit`。截止位置不含该位置上的字节，按 UTF-8 字节和原换行符计算。偏移为零时不继承任何行。客户端按原文件 ID 和版本分页，最后一页可能跨过截止位置，投影前须裁掉多余的行。

每条链最多继承 12 个文件，累计截止偏移最多 64 MiB。该限制针对继承部分，建立原文件分页索引时仍可能扫描整份文件。当前发现范围仅含未压缩的 `.jsonl`。若基准缺失、重复、循环、无法读取、偏移越界或超限，保留已验证片段并返回 `treeHistory.warning`。当前文件仍可浏览。

### 聚合轨迹的 SQLite 降级

发现活动及归档会话时，保留 `session_meta.parent_thread_id` 中的明确父线程 ID，即使该记录没有代理角色、昵称或路径。Guardian 仍使用独立身份。父线程关系与身份字段相互冲突时，聚合页会提示并停止自动关联。

签发 SQLite 子线程读取令牌前，服务会核对历史行、活动内容和轮次归属中的线程、轮次、条目、调用及目标代理标识。若同一标识的多个字段值不一致，该记录不会产生令牌。委派事件自己的 `id` 与历史条目的 `item_id` 分别处理。

`view=window` 在已有的私有只读快照中查找 `threads.parent_thread_id` 或序列化 `source` 中明确指向当前线程的 `thread_spawn.parent_thread_id`，只附带直接后代的 ID（最多 257 个，供前端识别上限）。父线程 rollout 或历史页中的明确子代理活动也可提供关联。窗口和历史页可返回 `agentHistory`，其中每个缺失 rollout 的子线程对应一个由本进程签发的令牌。

读取时使用已发现祖先的 `/api/sessions/:id?view=history&agentToken=…`，首个响应提供子线程 ID、独立的 `supplementRevision`、补充来源和下一层关联。后续页须携带该版本和 `historyPage`。令牌绑定来源目录、祖先会话和直接父子线程，不能用任意线程 ID 或文件路径请求数据。身份冲突、令牌失效或已发现对应 rollout 时返回 409，刷新窗口后重新解析。只读范围仍限原有三个数据库。

## 数据边界

`CODEX_HOME` 默认为 `~/.codex`，`CODEX_SQLITE_HOME` 未设置时沿用它。仅发现允许的会话目录和明确列出的 SQLite 文件，源 JSONL、数据库及伴随文件均保持只读。SQLite 查询在本机私有临时快照上执行，不对源数据库执行迁移、修复或 checkpoint。

本包自动测试只使用临时合成 JSONL 和 SQLite，不读取真实用户记录。`test/runtime/compiled-loading.test.js` 将编译后的 Server 与共享包复制到独立临时运行目录，确认不需要前端、TypeScript 源码、loader 或 React 即可读取 API。

## 测试目录

`pnpm test` 编译 Server 后，通过带引号的 `test/**/*.test.js` 递归发现用例；仅执行 `.test.js` 文件，不把 fixtures 当作测试入口。新增用例应放入对应功能目录，模块专用的合成数据及辅助函数放在该目录的 `fixtures/`。

| 目录             | 覆盖范围                                          |
| ---------------- | ------------------------------------------------- |
| `test/sessions/` | 会话发现、标题、子代理关联、详情、下载与路由校验  |
| `test/rollout/`  | JSONL 读取、索引、扫描、版本及 HTTP 分页边界      |
| `test/sqlite/`   | 元数据与历史投影、schema 降级、只读快照及容量边界 |
| `test/runtime/`  | 编译产物独立运行、端口与进程启动                  |

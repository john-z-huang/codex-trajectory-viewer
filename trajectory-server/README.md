# 轨迹 Server

独立的本机 HTTP API，使用 Node.js 内置 SQLite 和编译后的 TypeScript ESM。Node.js 版本要求见 `package.json`；编译器固定为 TypeScript 6.0.3。

## 安装与运行

在仓库根目录执行：

```sh
npm --prefix shared ci
npm --prefix trajectory-server ci
npm --prefix trajectory-server run dev
```

本包显式依赖相邻的 `shared/` 本地包，不依赖仓库根目录的 `node_modules`。`build`、`typecheck` 和 `test` 先编译已安装依赖的 `shared/`，再使用本包的 TypeScript。开发启动统一由仓库根编排：本包 `dev` 委托根的 Server-only 协调器，顺序监听共享与 Server 编译，再启动 Node；因此开发需保留完整仓库和 `scripts/`。根 `npm run dev` 还会启动 Web。独立构建、测试及生产 `start` 不依赖根编排工具或根 node_modules。

```sh
npm --prefix trajectory-server run typecheck
npm --prefix trajectory-server test
npm --prefix trajectory-server run build
npm --prefix trajectory-server start
```

`start` 直接运行 `server-dist/index.js`，不使用 TypeScript loader。生产运行需要本包的已编译 JavaScript，以及已安装的 `@codex-trajectory/rollout-preview` 包公开的 `dist/` JavaScript；不需要 React 或前端源码。部署复制依赖时必须保留该本地包的 `package.json` 与 `dist/`，不能留下指向缺失共享目录的链接。

Server 默认只监听 `127.0.0.1:4317`，可通过 `PORT` 指定端口。端口已占用时会显示具体地址并以非零状态退出，不终止已有服务或自动换端口。默认静态目录是相邻的 `trajectory-web/dist/`；生产页面需先构建 Web。`createAppServer({ root })` 仍可显式覆盖包含 `dist/` 的 Web 根目录，API 运行不要求静态页面存在。

## 数据边界

`CODEX_HOME` 默认为 `~/.codex`，`CODEX_SQLITE_HOME` 未设置时沿用它。仅发现允许的会话目录和明确列出的 SQLite 文件，源 JSONL、数据库及伴随文件均保持只读。SQLite 查询在本机私有临时快照上执行，不对源数据库执行迁移、修复或 checkpoint。

查看器自己的诊断日志使用 `CTV_LOG_ROOT`；未设置时位于 `~/.local/state/codex-trajectory-viewer/logs`。日志目录不得与 Codex 源目录重叠。写锁使用永久的私有协调文件和 SQLite 内存日志模式，进程异常退出后由操作系统释放锁，不按 PID 或过期时间删除锁。旧 `.codex-trajectory-viewer.lock` 原样保留；升级后应重启全部旧版写入进程，再共用日志目录。

测试只使用临时合成 JSONL、SQLite 和日志，不读取真实用户记录。`test/compiled-loading.test.js` 将编译后的 Server 与共享包复制到独立临时运行目录，确认不需要前端、TypeScript 源码、loader 或 React 即可读取 API。

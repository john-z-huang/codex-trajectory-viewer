# Codex 日志 API

独立的本机只读日志服务，读取轨迹查看器生成的 `server`、`http`、`browser` JSONL 日志。此包仅提供 HTTP API，不托管 Web 页面，不导入主应用或日志 Web 的源码、依赖与构建产物。轨迹服务与日志 Web 停机时，仍可独立读取已有日志。

## 安装、开发与运行

需要 Node.js `^22.13.0` 或 `>=23.0.0`。在本目录运行：

```sh
npm ci
npm run dev
```

`dev` 先编译服务端，再同时监听 TypeScript 源码与编译后的 JavaScript。TypeScript 固定为 `6.0.3`，使用独立的 `tsconfig.server.json` 和 NodeNext ESM；编译范围仅为 `server/`，产物仅写入本目录的 `server-dist/`。

```sh
npm run typecheck
npm test
npm run build
CTV_LOG_ROOT=/absolute/path/to/logs npm start
```

`npm start` 运行 `server-dist/index.js`，固定监听 `127.0.0.1`，默认端口为 `4318`。`typecheck:server` 与 `build:server` 分别是本包类型检查、构建的别名。测试保留 JavaScript 和 Node 内置 `node:test`，执行前先构建服务端。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `CTV_LOG_ROOT` | `~/.local/state/codex-trajectory-viewer/logs` | 唯一日志根目录，请求不能指定磁盘路径 |
| `CTV_LOG_VIEWER_PORT` | `4318` | API 端口，接受 `0`–`65535` 的整数；`0` 使用临时端口 |

```sh
CTV_LOG_ROOT=/absolute/path/to/logs CTV_LOG_VIEWER_PORT=4328 npm start
```

日志页面由独立的 `log-web` 包提供，开发和生产宿主均通过本机代理访问本 API。页面默认端口为 `5174`，与主应用 Web/API 的 `5173`/`4317` 区分。更改 API 端口时也应修改日志 Web 的 `CTV_LOG_VIEWER_PORT`。

## 独立部署

可以将此目录单独复制到同一台机器的其他位置，执行 `npm ci`、`npm run build`，再使用显式配置的 `CTV_LOG_ROOT` 启动。预构建部署只需要本包的 `package.json`、`package-lock.json` 和 `server-dist/`：

```sh
npm ci --omit=dev
CTV_LOG_ROOT=/absolute/path/to/logs npm start
```

运行时仅使用 Node 内置模块，不需要主应用、日志 Web、上级 `node_modules` 或 Codex 数据目录。应由可读取日志的本机用户运行；不提供公网监听、远程部署或日志上传。

## API 与读取边界

- `GET /api/logs` 返回文件列表和安全跳过计数。
- `GET /api/logs/:id` 返回分页；参数为 `limit`（1–100）、`afterLine`、`line`（正整数或 `last`）、`revision`、`level`、`source`、`q`、`operationId`、`requestId`。
- `GET /api/logs/:id/download?revision=...` 流式下载当前版本边界内的完整文件，保留快照下载文件名与字节数。请求关闭后取消扫描或下载。

只接受当前发现文件的不透明 ID、`GET` 和本机 Host；无写入、上传、删除、清理或任意文件读取接口。未知 API 与页面路径均返回 `404`，不启用通配 CORS。

日志根不存在时返回空列表，不创建目录。只发现真实 `YYYY-MM-DD` 目录内符合 `server|http|browser-<32位十六进制实例ID>-<分片号>.jsonl` 的日志；忽略 owner/active 侧车和未知文件，拒绝日期目录及日志文件的符号链接、硬链接和目录越界。所有文件使用只读句柄，源日志始终不修改。

分页与下载使用服务端签名的快照版本。文件追加后仍可读取旧边界；改写、截断、替换或服务重启导致快照失效时返回 `409`，由页面提示手动刷新。单文件读取上限为 `10 MiB`，超限返回 `413`；发现扫描最多处理 `20,000` 个目录项，超限返回 `503`。每页最多 `100` 个物理行，原文字面查询最多 `256` 字符，单行预览最多 `64 KiB`。坏行、空行、未知 JSON 与原始行号均保留；过长行的完整文本仍参与字面查找。

API/reader 测试全部使用临时合成日志，覆盖分页与筛选、快照追加/改写冲突、未知与坏行、UTF-8 长行、取消、路径/链接安全、上限和源文件哈希不变。旧静态文件、安全路径及 CSP 断言归属 `log-web` 的生产宿主测试。测试不读取真实本机日志、Codex transcripts 或 SQLite rows；手工验证也应显式配置临时合成 `CTV_LOG_ROOT`。

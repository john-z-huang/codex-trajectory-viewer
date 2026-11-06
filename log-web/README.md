# Codex 日志 Web

独立的 React 日志页面与本机静态宿主。此包只通过 HTTP 访问日志 Server，不读取日志目录、Codex 数据或其他包的源码与构建产物。页面源码使用 TS/TSX，独立严格检查；生产宿主使用 TypeScript 6.0.3、NodeNext，编译后由 Node 运行。

## 安装与运行

需要 Node.js `^22.13.0` 或 `>=23.0.0`。

```sh
npm ci
npm run typecheck
npm test
npm run build
npm start
```

生产页面默认是 `http://127.0.0.1:5174`，通过同源 `/api/logs` 请求独立的 `http://127.0.0.1:4318` 日志 Server。先在日志 Server 包中独立构建并启动 API；轨迹服务可以保持停止。API 未启动时页面仍可访问，并显示连接错误。

开发使用 `npm run dev`，由 Vite 在同一 Web 端口提供页面，并将相同日志路由代理至独立 API。开发与生产均固定监听回环地址，端口占用直接报错。

| 配置 | 默认值 | 用途 |
| --- | --- | --- |
| `CTV_LOG_WEB_PORT` | `5174` | 日志 Web 的开发或生产端口 |
| `CTV_LOG_VIEWER_PORT` | `4318` | 独立日志 API 的本机端口，沿用既有名称 |

端口只接受 1–65535 之间的整数，Web 与 API 不能使用相同端口。代理目标固定为 `127.0.0.1`；请求不能指定代理目标或磁盘路径。若修改 API 端口，日志 Server 与日志 Web 应使用相同的 `CTV_LOG_VIEWER_PORT`。

```sh
CTV_LOG_WEB_PORT=5324 CTV_LOG_VIEWER_PORT=4428 npm start
```

## 构建与部署

`npm run build:host` 仅编译 `host/` 到 `host-dist/`；`npm run build:client` 先执行客户端类型检查，再将页面构建到 `dist/`；`npm run build` 执行两者。`npm run typecheck` 聚合宿主与客户端检查，也可单独运行 `typecheck:host`、`typecheck:client`。客户端配置使用 `strict`、`noEmit`、DOM 与 Bundler 解析，覆盖全部 `src/` TS/TSX，不启用 `allowJs`。HTTP DTO 在客户端本地维护，不导入日志 Server 的实现或文件系统内部类型；任意日志字段保留为 `unknown`，坏行与原文继续展示。

测试使用 JS、Node 内置 `node:test` 和隔离合成数据。直接导入 TS 由本包精确声明的 `tsx` loader 加载，React TSX 仍通过 Vite SSR 加载；生产启动只运行编译后的 JavaScript，不依赖 loader。

包可独立复制到同一机器的其他目录，执行上述安装、检查、测试、构建和启动命令，无需父项目、日志 Server 的源码/产物或它们的 `node_modules`。API 运行时只需通过本机 HTTP 可达。预构建部署需要本包 `package.json`、`package-lock.json`、`host-dist/`、`dist/`；静态宿主只使用 Node 内置模块。

宿主仅代理 `/api/logs`、`/api/logs/:id` 和 `/api/logs/:id/download`，透传现有查询、状态码及 JSON 错误，包括保留可见内容所依赖的 `409`。快照下载流式传输，保留长度、类型和文件名；浏览器断开会取消上游请求及下载。页面继续使用相对 URL，无需开放 CORS。

生产宿主只接受本机 Host 与 GET，保留 CSP、nosniff、静态路径和符号链接边界。日志仅按文本展示，未知 JSON 与损坏行的展示、标签、筛选、分页、手动刷新、复制和快照语义保持既有行为。本包没有日志写入、上传或清理能力。

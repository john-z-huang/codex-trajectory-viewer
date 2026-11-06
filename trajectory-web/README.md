# 轨迹 Web

React + Vite 展示端，独立维护依赖、类型检查、测试及静态构建。会话数据通过本机轨迹 API 读取；本包不直接打开 Codex 文件或 SQLite 数据库。

在本目录执行：

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

`dev` 默认显示 `http://127.0.0.1:5173/`，端口被占用时以 Vite 实际输出为准。先启动独立的 `trajectory-server`；Web 使用相对 `/api` URL，代理目标为 `http://127.0.0.1:4317`，设置 `PORT` 时与轨迹 API 使用同一目标端口。代理保留浏览器 Host，供日志接收端校验同源请求。

`build` 先检查完整 `src/` 的严格类型，再将静态文件输出到本包 `dist/`。`npm run preview` 可在本机预览构建结果。共享预览逻辑来自 `@codex-trajectory/rollout-preview` 的 `./source` 导出，安装需要同一仓库的 `../shared`；构建 Web 不需要轨迹 Server、日志 Server/Web 的源码或构建产物。

测试保留 JavaScript、`node:test` 和 Vite SSR，以 `tsx` 加载 TypeScript helper，只使用隔离的合成输入。真实浏览器 CLI 验证由仓库根目录编排，证据写入忽略的 `.browser-artifacts/`。手动启动 API 时应遵守仓库的只读与合成数据验收约束。

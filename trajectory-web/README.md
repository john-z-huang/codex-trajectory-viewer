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

## 测试目录

`npm test` 通过带引号的 `test/**/*.test.js` 递归发现用例，保留串行执行，避免 UI 测试的全局 DOM 环境相互干扰。仅执行 `.test.js` 文件，不把 fixtures 当作测试入口。

| 目录                      | 覆盖范围                                          |
| ------------------------- | ------------------------------------------------- |
| `test/session-list/`      | 项目分组、父会话聚合与侧栏搜索                    |
| `test/session-workspace/` | 会话标签、启动、刷新、详情生命周期及来源切换      |
| `test/timeline/`          | 时间线控件、分页游标、阅读状态与搜索生命周期      |
| `test/virtual-window/`    | 虚拟布局、列表测量、滚动锚点与侧栏窗口            |
| `test/rollout/`           | JSONL 投影、页面缓存与详情请求调度                |
| `test/sqlite/`            | 历史投影、搜索、会话操作与补充来源界面            |
| `test/content/`           | Markdown、文本片段与对话类型筛选                  |
| `test/logging/`           | 浏览器日志字段、队列和交付生命周期                |
| `test/runtime/`           | Vite API 代理配置与请求转发                       |
| `test/fixtures/`          | 跨时间线、SQLite 与虚拟列表测试复用的合成 UI 环境 |

模块专用 fixtures 与用例就近维护，例如 `test/session-workspace/fixtures/` 和 `test/virtual-window/fixtures/`。新增测试应归入对应功能目录；单独运行时，可使用 `node --import tsx --test --test-concurrency=1 "test/session-list/*.test.js"`。

# 共享会话预览

`@codex-trajectory/session-preview` 是仅包含预览纯函数的私有工作区包。`withoutSetupBlocks` 去掉开头连续且完整的上下文块，保留正文中的引用和缺少结束标记的片段。服务端用它生成会话标题，Web 用它提取轮次摘要。两个应用都通过 `workspace:*` 显式依赖它。

在根目录执行 `pnpm install --frozen-lockfile`，再运行 `pnpm build:shared`。默认入口向服务端提供 `dist/` 中的 ESM JavaScript 与声明，`/source` 子入口向 Web 提供 TypeScript 源码。`pnpm test:shared` 使用合成输入。

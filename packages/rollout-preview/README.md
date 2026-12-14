# 共享轨迹预览

`@codex-trajectory/rollout-preview` 是仅包含预览纯函数的私有工作区包。两个应用都通过 `workspace:*` 显式依赖它。

在根目录执行 `pnpm install --frozen-lockfile`，再运行 `pnpm build:shared`。默认入口向服务端提供 `dist/` 中的 ESM JavaScript 与声明，`/source` 子入口向 Web 提供 TypeScript 源码。`pnpm test:shared` 使用合成输入。

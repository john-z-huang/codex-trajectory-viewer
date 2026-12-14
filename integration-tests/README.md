# 跨应用集成测试

在仓库根执行 `pnpm run test:integration`。入口先构建 Server 和共享预览包，再运行本包的 JavaScript 测试。测试通过 `workspace:*` 依赖引用编译后的 Server、Web 的 TypeScript 模型和合成数据辅助函数。

[逻辑轨迹回归](test/logical-trajectory.test.js) 通过本机 HTTP 跨页读取一次调用，核对 Web 模型中的稳定身份、独立证据、原文与搜索位置，并比较读取前后的合成文件。其他用例覆盖 Vite 代理下载、子代理身份、聚合与分页。只运行 `test/*.test.js`，不接入真实 Codex 数据。

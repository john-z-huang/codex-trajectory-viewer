# 跨项目集成测试

在根目录完成 `npm run install:all` 后运行 `npm run test:integration`。该入口先构建轨迹 Server 和 MCP，再验证真实开发代理、跨服务/页面的子代理身份行为，以及编译后 MCP/HTTP 的合成会话读取契约；各项目自身的单元测试分别归所属子包。仅使用隔离合成数据，不读取真实 Codex 会话或数据库行。

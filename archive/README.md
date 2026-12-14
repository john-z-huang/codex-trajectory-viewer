# 已归档的日志与 MCP 模块

迁移前的完整版本是 `4df998978599d65a3fb7719b5c946f5acec714b4`。本目录保留独立源码、原始 npm 清单和锁文件、专用测试与安装说明，供查阅和恢复。这里的文档和命令适用于旧版本。主工作区的 pnpm 安装、构建、测试、清理和格式化均排除此目录。

| 原功能 | 留存位置 |
| --- | --- |
| 独立日志 API 和页面 | [log-server](log-server/README.md)、[log-web](log-web/README.md) |
| 日志写入、锁、接收与浏览器上报 | [运行日志说明](docs/logging.md)、`trajectory-server/server/log*`、`trajectory-web/src/lib/logger*` 和相关测试 |
| MCP stdio、托管进程和查询 | [trajectory-mcp](trajectory-mcp/README.md)、[原服务端接口](trajectory-server/README.md)、`trajectory-server/server/analysis/`、`mcp-host.ts` |
| MCP 安装、测试和隔离检查 | [安装说明](INSTALL.md)、[集成测试](integration-tests/README.md)、`scripts/`、[模块评审](docs/reviews/issue-54-readability.md) |

## 恢复完整版本

主应用中的旧路由、采集调用和混合编排脚本在上面的提交中保留。要运行旧模块，请从仓库根目录把该提交导出到新的临时目录，再查看导出目录中的 README。只复制单个归档目录会缺少旧版宿主和依赖。

```bash
/bin/bash -c 'set -eo pipefail
destination=$(mktemp -d "${TMPDIR:-/tmp}/ctv-legacy.XXXXXXXX")
git archive 4df998978599d65a3fb7719b5c946f5acec714b4 | tar -x -C "$destination"
printf "%s\n" "$destination"'
```

导出只写临时目录。当前工作区不会启动旧进程、变更 Codex 的 MCP 注册或迁移已有日志。原有只读和合成测试要求继续适用。

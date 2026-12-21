# Codex App Server TypeScript 协议

由 OpenAI Codex CLI 0.179.0 的稳定协议导出，来源为 [openai/codex](https://github.com/openai/codex) 的 app-server-protocol。保留完整生成树、Apache-2.0 许可和 NOTICE。生成文件逐字保留，通过包的 CommonJS 类型解析兼容无扩展名的导入。应用只通过 import type 使用。

升级时先确定受支持的官方 CLI 版本，同步更新本包 version 和此处记录，检查许可变更。根脚本 protocol:update 在隔离目录校验 CLI 版本并重新生成 src，protocol:check 校验一致性。可用 CODEX_BIN 指定二进制文件。检查差异并运行类型、协议和真实隔离服务测试后再提交。普通安装和编译无需生成协议。

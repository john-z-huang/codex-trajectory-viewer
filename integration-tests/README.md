# 跨应用集成测试

根脚本 `test:integration` 使用合成协议响应和回环 Vite 代理验证大文本、未知条目及旧下载路由拒绝行为。

`test:app-server` 额外要求本机安装 Codex CLI。它使用临时 HOME、CODEX_HOME 和 CODEX_SQLITE_HOME 构造独立历史，验证用户消息、exec_command 工具输出和助手回复。还会验证无预览的子代理、跨工作目录的子代理和 Guardian review 的直接父级与详情。前后检查已加载线程、启动通知、回环模型请求和执行标记，并逐项比对查看器 HTTP 响应。测试退出时关闭本次进程并清理合成目录。

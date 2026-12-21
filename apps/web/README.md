# Web

React + Vite 展示本地只读轨迹。[HTTP 类型](src/types/api.ts) 独立于服务端内部类型。详情通过 [useSessionDetail](src/hooks/useSessionDetail.ts) 加载，每个标签保留阅读位置，刷新和关闭会中止旧请求。调度器限制同时读取的详情响应体数量。

## 会话轨迹

[会话详情](src/components/session-detail/SessionDetail.tsx) 提供活动类型筛选和文本查找。向前查找会逐页读取，遇到匹配页、结束或用户取消时停止。历史版本变化或重复游标会提示刷新。原始协议 JSON 可展开或复制。消息使用安全 Markdown，命令、输出、参数、diff 和未知条目保持纯文本。

## 会话树

[会话树](src/components/session-tree/SessionTree.tsx) 以轮次和活动组织记录，支持查看工具耗时、重叠区间和有明确 ID 的关联线程。两种视图共享筛选条件，按轮次和条目 ID 互相定位。[分析规则](../../docs/trajectory-analysis.md) 说明缺失指标及过滤范围。

### T3 Code 代码来源

参考 T3 Code `ed917ee4b86d` 的 `packages/client-runtime/src/work-log/threadFeed.ts`、`apps/web/src/components/chat/` 和 `packages/shared/src/turnFoldReplies.ts` 中的活动展示与文本处理。[MIT 许可](public/third-party/t3code-LICENSE.txt) 随静态构建提供。运行时无需访问同级仓库。

## 测试

[test](test/) 使用合成协议数据。真实 Vite 页面验收见[浏览器验证](../../README.md#通过-cli-验证真实页面)。

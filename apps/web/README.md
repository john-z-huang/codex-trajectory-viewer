# Web

React + Vite 展示本地只读轨迹。[HTTP 类型](src/types/api.ts) 独立于服务端内部类型。详情通过 [useSessionDetail](src/hooks/useSessionDetail.ts) 加载，每个标签保留阅读位置，刷新和关闭会中止旧请求。调度器限制同时读取的详情响应体数量。

## 置顶项目与搜索

侧栏按配置顺序列出置顶项目，每个项目可整体收起，内部会话的展开状态保留。通过「修改」添加完整工作目录或从搜索结果中选取，保存后只刷新列表。配置格式见[置顶项目](../../README.md#置顶项目)。

输入时先筛选已加载项目，停顿 300 毫秒后查询其他项目，并取消过期请求。临时搜索结果拥有独立的虚拟列表，清空搜索不会关闭已打开的会话。

## 会话轨迹

[会话详情](src/components/session-detail/SessionDetail.tsx) 的“全部轮次”下拉框按时间顺序列出已加载的轮次。选择一轮后可以前后切换，也能结合活动类型与文本查找。输入完整轮次 ID 可定位该轮。展开“轮次详情”查看轮次 ID、起止时间、改动文件和协议元数据。

历史尚未读完时，轮次按距最新一轮的位置显示。加载更早的记录后仍按 ID 保留选择，读完后显示从第 1 轮开始的序号。选中单轮时，每次只加载一页更早记录。选择全部轮次后，向前查找会逐页读取，遇到匹配页、结束或用户取消时停止。历史版本变化或重复游标会提示刷新。原始协议 JSON 可展开或复制。消息使用安全 Markdown，命令、输出、参数、diff 和未知条目保持纯文本。

每轮按协议条目的先后顺序显示[活动组](src/lib/activity-groups.ts)。点击组标题可折叠或展开原始记录。筛选后组号不变，多项组会标出本组匹配数量。

## 会话树

[会话树](src/components/session-tree/SessionTree.tsx) 按轮次、活动组和条目展示记录，支持查看工具耗时、重叠区间和有明确 ID 的关联线程。两种视图共享分组与筛选条件，按轮次和条目 ID 互相定位。[分析规则](../../docs/trajectory-analysis.md) 说明分组边界、缺失指标及过滤范围。

在代理活动下点击“查看关联会话”，子代理详情只显示与点击位置属于同一根轮次的记录。也可以先在会话树中选择一轮，再点击顶部的“子代理会话”。直接从侧栏或未选轮次的顶部入口打开会话时，不会新增轮次筛选。

仅匹配一轮时自动选中该轮，多轮时可以从“关联轮次”中继续选择。查找会自动向前翻页，可以取消或继续。点击“清除筛选”恢复所有已加载的轮次。

### T3 Code 代码来源

参考 T3 Code `ed917ee4b86d` 的 `packages/client-runtime/src/work-log/threadFeed.ts`、`apps/web/src/components/chat/` 和 `packages/shared/src/turnFoldReplies.ts` 中的活动展示与文本处理。轮次预览参考其中的 `apps/web/src/components/chat/timelineMinimapItems.ts`，以用户消息和助手答复识别轮次。[MIT 许可](public/third-party/t3code-LICENSE.txt) 随静态构建提供。运行时无需访问同级仓库。

## 测试

[test](test/) 使用合成协议数据。真实 Vite 页面验收见[浏览器验证](../../README.md#通过-cli-验证真实页面)。

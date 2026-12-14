// 原九个契约仍对应完整 live 用例；这里明确列出拆分后的独立合成测试。
export const MOCK_TEST_FILES = [
  "mcp-stdio.test.js",
  "mcp-rollout.test.js",
  "mcp-sqlite.test.js",
  "mcp-http.test.js",
];
export const MOCK_CONTRACT_TESTS = [
  {
    original: 1,
    tests: ["SDK 初始化提供有界操作说明，且不读取 HTTP 数据"],
  },
  {
    original: 2,
    tests: [
      "筛选工具拒绝服务端静默忽略筛选条件的响应",
      "非法 rollout 筛选条件在发送 HTTP 请求前被拒绝",
    ],
  },
  {
    original: 3,
    tests: [
      "SDK 列出八个工具，且均提供只读注解和输出 schema",
      "SDK 搜索 schema 限制字面查询长度",
      "SDK 输入 schema 限制来源字符串长度，并仅允许列出的 SQLite 表",
      "list_sessions 的短查询使用 GET",
      "list_sessions 的较长 cwd 通过 JSON POST 封装传递",
      "get_session 解析自然 ID 与不透明引用，并返回两个来源的版本",
      "rollout 分页保留 keyed 与 discriminator 身份、损坏 JSON 和空行",
      "大型 rollout 页面为满足 MCP 预算降低请求行数并省略原文",
      "缩减后的 rollout 页面保留定位信息，并从下一物理行继续读取",
      "rollout 字面搜索返回命中后到达 EOF，不循环搜索",
      "原始 UTF-8 读取遵守预算，并在完整字符边界续读",
      "小块原文按字节偏移续读，可重建完整 UTF-8 来源",
      "SQLite 页面提供行引用和截断字段预览",
      "SQLite 历史搜索提供可直接读取的行索引",
      "SQLite 字段续读返回完整 UTF-8 正文",
      "较长 SQLite 列名通过 POST 查询封装传递，且不会截断",
      "SQLite BLOB 分块按 base64 源字节偏移重建完整内容",
      "工具 schema 拒绝 SQLite 表名注入",
    ],
  },
  {
    original: 4,
    tests: [
      "过期 rollout 错误提供重新调用 get_session 的恢复指引",
      "自然 ID 不存在时返回 not_found",
      "自然 ID 有歧义时返回两个候选会话",
    ],
  },
  {
    original: 5,
    tests: ["HTTP 基础 URL 拒绝远程地址、凭据、路径和非法端口"],
  },
  {
    original: 6,
    tests: [
      "POST 查询拒绝重定向，且不会跟随到其他来源",
      "POST 查询预算错误保留 budget_too_small 错误码",
      "POST 响应正文持续不完整时，读取按时超时",
      "取消 POST 正文读取会中断尚未完成的响应",
    ],
  },
  {
    original: 7,
    tests: ["超过上限的 POST 正文在发送任何 HTTP 请求前被拒绝"],
  },
  {
    original: 8,
    tests: ["HTTP 读取遵守有限并发上限和有界等待队列"],
  },
  {
    original: 9,
    tests: [
      "最小原文预算仍须前进，否则返回 budget_too_small",
      "最小 SQLite 字段预算仍须前进，否则返回 budget_too_small",
      "最小 SQLite 页面预算仍保留规范的 BLOB 预览前缀",
    ],
  },
];

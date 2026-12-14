/**
 * 准备 analysis API 测试的隔离数据、回环请求与资源清理。
 */
/**
 * 创建固定只读 POST 查询的合成客户端。
 */
export function createPostClient(base) {
  /**
   * 提交本次合成查询并保留原始状态供断言。
   */
  const post = async (
    body,
    {
      type = "application/json",
      route = "/api/mcp/query",
      method = "POST",
    } = {},
  ) => {
    const response = await fetch(base + route, {
      method,
      headers: { "content-type": type },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, text: await response.text() };
  };
  return post;
}

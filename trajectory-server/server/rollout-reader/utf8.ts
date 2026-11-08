/**
 * 识别 UTF-8 后续字节，避免错误切片。
 */
export function isUtf8Continuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/**
 * 根据首字节确定 UTF-8 序列长度。
 */
export function utf8SequenceLength(lead: number): number {
  if (lead <= 0x7f) return 1;
  if (lead >= 0xc2 && lead <= 0xdf) return 2;
  if (lead >= 0xe0 && lead <= 0xef) return 3;
  if (lead >= 0xf0 && lead <= 0xf4) return 4;
  return 1;
}

/**
 * 在字节预算内寻找完整字符前缀。
 */
export function safeUtf8PrefixLength(
  buffer: Buffer,
  maxLength: number,
): number {
  const end = Math.min(buffer.length, maxLength);
  let cursor = end;
  while (cursor > 0 && isUtf8Continuation(buffer[cursor - 1]!)) cursor -= 1;
  const leadIndex = cursor - 1;
  if (leadIndex < 0) return end;
  const expectedLength = utf8SequenceLength(buffer[leadIndex]!);
  if (expectedLength > end - leadIndex) return leadIndex;
  return end;
}

/**
 * 检查偏移是否位于完整 UTF-8 字符边界。
 */
export function isUtf8Boundary(buffer: Buffer, offset: number): boolean {
  if (offset <= 0 || offset >= buffer.length) return true;
  return !isUtf8Continuation(buffer[offset]!);
}

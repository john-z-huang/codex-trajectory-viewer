/*!
 * Adapted from T3 Code, AgentSessionScanner.ts (ed917ee4b86d).
 * MIT License
 *
 * Copyright (c) 2026 T3 Tools Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { isJsonRecord, type Session } from "../types.js";
import type { RolloutContext } from "./context.js";
import { mergeThreadSummary } from "../session-discovery.js";

const CODEX_ROLLOUT_ID_PATTERN =
  /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?\.jsonl(?:\.zst)?$/i;

const MAX_HISTORY_BYTES = 64 * 1024 * 1024;
const MAX_HISTORY_DEPTH = 12;

// A rewound rollout references the physical ID of its predecessor, not the
// logical thread shared by the two files. Never interpret an ID as a path.
function indexCodexRollouts(sessions: Session[]) {
  const paths = new Map<string, Session | null>();
  for (const session of sessions) {
    const match = CODEX_ROLLOUT_ID_PATTERN.exec(session.filename);
    const id = (match?.[2] ?? match?.[1])?.toLowerCase();
    if (id) paths.set(id, paths.has(id) ? null : session);
  }
  return paths;
}

function codexHistoryBase(base: unknown) {
  if (!isJsonRecord(base) || typeof base.thread_id !== "string") return;
  const offset = base.end_byte_offset;
  if (typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0)
    return { id: base.thread_id.toLowerCase(), offset };
}

async function prefix(
  context: RolloutContext,
  source: Session,
  offset: number,
) {
  const data = await context.reader.readHistoryPrefix(
    source._path,
    offset,
    context.signal,
  );
  if (!data) return;
  // Discovery may have picked the first prompt from the discarded suffix.
  const summary = {
    ...mergeThreadSummary(source),
    title: source.filename,
    preview: "",
  };
  return { source: summary, endByteOffset: offset, ...data };
}

type Prefix = NonNullable<Awaited<ReturnType<typeof prefix>>>;

async function readPrefix(
  context: RolloutContext,
  base: { source: Session; offset: number },
) {
  try {
    return await prefix(context, base.source, base.offset);
  } catch (error) {
    if (context.signal.aborted) throw error;
  }
}

function resolveBase(
  index: Map<string, Session | null>,
  value: unknown,
  visited: Set<string>,
) {
  const base = codexHistoryBase(value);
  if (!base) return { warning: "历史基准字段无效。" } as const;
  const source = index.get(base.id);
  if (source === null) return { warning: "历史基准文件不唯一。" } as const;
  if (!source) return { warning: "未发现历史基准 JSONL 文件。" } as const;
  if (visited.has(source.id))
    return { warning: "历史基准存在循环引用。" } as const;
  return { source, offset: base.offset } as const;
}

// Oldest first, like readCodexHistoryBase. Return independent versioned
// descriptors so the viewer keeps the original file and physical line numbers.
export async function readCodexHistoryBase(context: RolloutContext) {
  if (context.session._historyBase == null) return;
  return walk(context, indexCodexRollouts(context.sessions));
}

async function walk(
  context: RolloutContext,
  index: Map<string, Session | null>,
) {
  let value = context.session._historyBase?.value;
  const visited = new Set([context.session.id]);
  const prefixes: Prefix[] = [];
  let remaining = MAX_HISTORY_BYTES;
  while (value != null) {
    const base = resolveBase(index, value, visited);
    if ("warning" in base) return { prefixes, warning: base.warning };
    if (prefixes.length >= MAX_HISTORY_DEPTH || base.offset > remaining)
      return { prefixes, warning: "继承历史超过读取范围。" };
    visited.add(base.source.id);
    const part = await readPrefix(context, base);
    if (!part)
      return {
        prefixes,
        warning: "历史基准无法读取，或字节偏移不在完整行边界。",
      };
    prefixes.unshift(part);
    remaining -= base.offset;
    value = inheritedMetadata(base.source, part.lineLimit);
  }
  return { prefixes };
}

// A later session_meta in the discarded branch cannot extend this chain.
function inheritedMetadata(source: Session, lineLimit: number) {
  const base = source._historyBase;
  return base && base.line <= lineLimit ? base.value : undefined;
}

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent, MouseEvent, ReactNode, SyntheticEvent } from "react";
import type { TimelineDisplayFields, BodyCursor } from "../types/timeline.ts";
import type { RolloutRawChunkDto } from "../types/api.ts";
import type { ScheduledRequest } from "../lib/detail-request-scheduler.ts";
import { createPortal } from "react-dom";
import { formatDate } from "../lib/formatters.ts";
import { parseRolloutText } from "../lib/rollout.ts";
import {
  enqueueSessionView,
  sessionViewUrl,
  SessionViewError,
  STALE_SESSION_RESPONSE,
} from "../lib/session-view-requests.ts";
import {
  getTextFragment,
  getTextFragmentCount,
} from "../lib/text-fragments.ts";
import { browserLogger, createLogId } from "../lib/logger.ts";
import MarkdownContent from "./MarkdownContent.tsx";
import { ConversationControls } from "./ConversationControls.tsx";

export type RevisionStaleHandler = (
  line: number,
  revision?: string | number,
) => unknown;
export type RawOffsetMode = "push" | "back";
interface ErrorLike {
  name?: string;
  message?: string;
  status?: number;
  code?: unknown;
}
interface ContentSummary {
  visibleParts: number;
  characters: number;
  pageCount: number;
  hasMarkdown: boolean;
  paged: boolean;
}
interface FragmentControlsProps {
  label: string;
  index: number;
  count: number;
  onPrevious: () => void;
  onNext: () => void;
}
interface EventContentProps {
  entry: TimelineDisplayFields;
  entryId: string;
  summary: ContentSummary;
  cursor: BodyCursor;
  onBodyCursorChange?: (id: string, cursor: BodyCursor) => void;
  full?: boolean;
}
interface PendingRequest {
  controller: AbortController;
  task: ScheduledRequest<unknown>;
  token: symbol;
}
interface RawContentProps {
  entry: TimelineDisplayFields;
  sessionId?: string;
  tabId?: string;
  dataSource?: "jsonl" | "history";
  operationId?: string | null;
  offset: number;
  offsetHistory: readonly number[];
  onOffsetChange: (
    line: number,
    offset: number,
    mode: RawOffsetMode,
    operationId: string,
  ) => void;
  onRevisionStale?: RevisionStaleHandler;
  active?: boolean;
}
interface TimelineEventCardProps {
  entry: TimelineDisplayFields;
  entryId: string;
  readingKey: number;
  entryIndex: number;
  lineIndex: number;
  totalEntries: number;
  sessionId?: string;
  tabId?: string;
  dataSource?: "jsonl" | "history";
  active?: boolean;
  isLast?: boolean;
  collapsed: boolean;
  rawExpanded: boolean;
  bodyCursor: BodyCursor;
  rawOffset?: number;
  rawOffsetHistory?: readonly number[];
  controlsVisible: boolean;
  registerItem: (key: string, node: HTMLElement | null) => void;
  onToggleCollapse: (
    line: number,
    collapsed: boolean,
    body: HTMLElement | null,
    eventId: string,
  ) => void;
  onRawExpandedChange: (line: number, expanded: boolean) => void;
  onBodyCursorChange: (line: number, cursor: BodyCursor) => void;
  onRawOffsetChange: (
    line: number,
    offset: number,
    mode: RawOffsetMode,
  ) => void;
  onScrollToEntry: (
    event: MouseEvent<HTMLButtonElement>,
    edge: "first" | "last",
  ) => void;
  onRevisionStale?: RevisionStaleHandler;
}

const MAX_VISIBLE_CONTENT_PARTS = 32;
const MAX_VISIBLE_CONTENT_CHARS = 16 * 1024;
function renderedText(element: HTMLElement | null | undefined): string {
  return element?.innerText ?? element?.textContent ?? "";
}

function partCount(entry: TimelineDisplayFields): number {
  return (
    entry.contentParts?.length ||
    (entry.text == null || entry.text === "" ? 0 : 1)
  );
}

function partAt(entry: TimelineDisplayFields, index: number) {
  if (entry.contentParts?.length) {
    const part = entry.contentParts[index];
    if (!part) return null;
    return {
      key: `part-${index}`,
      text: typeof part.text === "string" ? part.text : String(part.text ?? ""),
      markdown: part.kind === "markdown",
      label: part.label,
    };
  }
  if (index !== 0 || entry.text == null || entry.text === "") return null;
  return {
    key: "text",
    text:
      typeof entry.text === "string"
        ? entry.text
        : JSON.stringify(entry.text, null, 2),
    markdown: Boolean(entry.markdown),
  };
}

function contentSummary(entry: TimelineDisplayFields): ContentSummary {
  let visibleParts = 0;
  let characters = 0;
  let pageCount = 0;
  let hasMarkdown = false;
  const count = partCount(entry);
  for (let index = 0; index < count; index += 1) {
    const part = partAt(entry, index);
    if (!part?.text) continue;
    if (visibleParts) characters += 1; // Keep a separator between separate tool content items.
    visibleParts += 1;
    characters += part.text.length;
    pageCount += getTextFragmentCount(part.text);
    hasMarkdown ||= part.markdown;
  }
  return {
    visibleParts,
    characters,
    pageCount: Math.max(1, pageCount),
    hasMarkdown,
    paged:
      characters > MAX_VISIBLE_CONTENT_CHARS ||
      visibleParts > MAX_VISIBLE_CONTENT_PARTS,
  };
}

function normalizedCursor(
  entry: TimelineDisplayFields,
  cursor?: Partial<BodyCursor>,
) {
  const count = partCount(entry);
  let index = Math.max(
    0,
    Math.min(
      count - 1,
      Number.isInteger(cursor?.partIndex) ? cursor!.partIndex! : 0,
    ),
  );
  while (index < count) {
    const part = partAt(entry, index);
    if (part?.text) {
      const fragments = getTextFragmentCount(part.text);
      const fragmentIndex = Math.max(
        0,
        Math.min(
          fragments - 1,
          Number.isInteger(cursor?.fragmentIndex) ? cursor!.fragmentIndex! : 0,
        ),
      );
      return {
        pageIndex: Math.max(
          0,
          Number.isInteger(cursor?.pageIndex) ? cursor!.pageIndex! : 0,
        ),
        partIndex: index,
        fragmentIndex,
        part,
      };
    }
    index += 1;
  }
  return { pageIndex: 0, partIndex: 0, fragmentIndex: 0, part: null };
}

function moveContentCursor(
  entry: TimelineDisplayFields,
  cursor: BodyCursor,
  direction: number,
): BodyCursor {
  const current = normalizedCursor(entry, cursor);
  if (!current.part) return current;
  const partFragments = getTextFragmentCount(current.part.text);
  if (direction > 0) {
    if (current.fragmentIndex + 1 < partFragments) {
      return {
        pageIndex: current.pageIndex + 1,
        partIndex: current.partIndex,
        fragmentIndex: current.fragmentIndex + 1,
      };
    }
    for (
      let index = current.partIndex + 1;
      index < partCount(entry);
      index += 1
    ) {
      const part = partAt(entry, index);
      if (part?.text)
        return {
          pageIndex: current.pageIndex + 1,
          partIndex: index,
          fragmentIndex: 0,
        };
    }
    return current;
  }
  if (current.fragmentIndex > 0) {
    return {
      pageIndex: Math.max(0, current.pageIndex - 1),
      partIndex: current.partIndex,
      fragmentIndex: current.fragmentIndex - 1,
    };
  }
  for (let index = current.partIndex - 1; index >= 0; index -= 1) {
    const part = partAt(entry, index);
    if (part?.text) {
      return {
        pageIndex: Math.max(0, current.pageIndex - 1),
        partIndex: index,
        fragmentIndex: getTextFragmentCount(part.text) - 1,
      };
    }
  }
  return current;
}

function FragmentControls({
  label,
  index,
  count,
  onPrevious,
  onNext,
}: FragmentControlsProps) {
  if (count < 2) return null;
  return (
    <nav className="event-fragment-controls" aria-label={label}>
      <span>
        第 {index + 1} / {count} 段
      </span>
      <button
        type="button"
        onClick={onPrevious}
        disabled={index <= 0}
        aria-label="查看上一段"
      >
        上一段
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={index >= count - 1}
        aria-label="查看下一段"
      >
        下一段
      </button>
    </nav>
  );
}

function EventContent({
  entry,
  entryId,
  summary,
  cursor,
  onBodyCursorChange,
  full = false,
}: EventContentProps) {
  if (!summary.visibleParts) return null;

  if (summary.paged && !full) {
    const current = normalizedCursor(entry, cursor);
    const page = current.part
      ? getTextFragment(current.part.text, current.fragmentIndex)
      : "";
    return (
      <div className="event-content">
        {summary.hasMarkdown && (
          <small className="event-fragment-note">
            长记录按纯文本分段显示；每段最多 {MAX_VISIBLE_CONTENT_CHARS} 个
            UTF-16 代码单元（代理对边界可多 1 个），复制对话会处理完整
            Markdown。
          </small>
        )}
        <pre className="event-text event-text-fragment">{page}</pre>
        <FragmentControls
          label={`第 ${entry.lineNumber} 条记录内容分段`}
          index={current.pageIndex}
          count={summary.pageCount}
          onPrevious={() =>
            onBodyCursorChange!(entryId, moveContentCursor(entry, current, -1))
          }
          onNext={() =>
            onBodyCursorChange!(entryId, moveContentCursor(entry, current, 1))
          }
        />
      </div>
    );
  }

  const count = partCount(entry);
  const blocks = [];
  for (let index = 0; index < count; index += 1) {
    const part = partAt(entry, index);
    if (!part?.text) continue;
    blocks.push(
      <div className="event-content-block" key={part.key}>
        {part.label && <h4>{part.label}</h4>}
        {part.markdown ? (
          <MarkdownContent>{part.text}</MarkdownContent>
        ) : (
          <pre className="event-text tool-output-plain">{part.text}</pre>
        )}
      </div>,
    );
  }
  return <div className="event-content">{blocks}</div>;
}

function copyableEntry(
  entry: TimelineDisplayFields | null | undefined,
): TimelineDisplayFields | null {
  if (!entry || typeof entry !== "object") return null;
  const result: TimelineDisplayFields = {
    lineNumber: entry.lineNumber,
    timestamp: entry.timestamp ?? null,
    kind: typeof entry.kind === "string" ? entry.kind : "event",
    title: typeof entry.title === "string" ? entry.title : "记录",
  };
  if (typeof entry.text === "string") result.text = entry.text;
  if (typeof entry.markdown === "boolean") result.markdown = entry.markdown;
  if (Array.isArray(entry.contentParts)) {
    result.contentParts = entry.contentParts
      .filter((part) => part && typeof part.text === "string")
      .map((part) => ({
        ...(typeof part.kind === "string" ? { kind: part.kind } : {}),
        ...(typeof part.label === "string" ? { label: part.label } : {}),
        text: part.text,
      }));
  }
  return result;
}

function isStaleRevision(error: ErrorLike | null | undefined) {
  return (
    error instanceof SessionViewError &&
    (error.status === 409 || error.code === "stale_revision")
  );
}

function RawContent({
  entry,
  sessionId,
  tabId,
  dataSource = "jsonl",
  operationId,
  offset,
  offsetHistory,
  onOffsetChange,
  onRevisionStale,
  active = true,
}: RawContentProps) {
  const [chunk, setChunk] = useState<Omit<
    RolloutRawChunkDto,
    "revision" | "lineNumber"
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [manualOffset, setManualOffset] = useState(String(offset));
  const requestRef = useRef<PendingRequest | null>(null);
  const downloadRequestRef = useRef<PendingRequest | null>(null);
  const [checkingDownload, setCheckingDownload] = useState(false);
  const locator = entry.originalLocator;
  const local = Object.hasOwn(entry, "rawValue");
  const localBytes = useMemo(
    () =>
      local
        ? new TextEncoder().encode(JSON.stringify(entry.rawValue, null, 2))
        : null,
    [local, entry.rawValue],
  );
  const [downloadUrl, setDownloadUrl] = useState("");
  const rawOffsetInputId = `raw-offset-${useId()}`;

  useEffect(() => {
    if (!localBytes || typeof URL.createObjectURL !== "function")
      return undefined;
    const url = URL.createObjectURL(
      new Blob([localBytes], { type: "application/json" }),
    );
    setDownloadUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [localBytes]);

  useEffect(() => {
    setManualOffset(String(offset));
    setChunk(null);
    setLoading(true);
    setError("");
    if (localBytes) {
      let start = Math.min(offset, localBytes.length);
      while (start < localBytes.length && (localBytes[start] & 0xc0) === 0x80)
        start += 1;
      let end = Math.min(start + 64 * 1024, localBytes.length);
      while (end < localBytes.length && (localBytes[end] & 0xc0) === 0x80)
        end -= 1;
      setChunk({
        offset: start,
        nextOffset: end,
        byteLength: localBytes.length,
        done: end === localBytes.length,
        raw: new TextDecoder().decode(localBytes.subarray(start, end)),
      });
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    const token = Symbol("raw chunk");
    const isCurrent = () =>
      !controller.signal.aborted && requestRef.current?.token === token;
    const task = enqueueSessionView(
      sessionId!,
      {
        view: "raw",
        revision: locator?.revision,
        line: entry.lineNumber,
        offset,
      },
      {
        signal: controller.signal,
        priority: active ? 1 : 0,
        isCurrent,
        operationId: operationId ?? createLogId(),
        tabId,
      },
    );
    requestRef.current = { controller, task, token };
    task.promise
      .then((value) => {
        if (isCurrent() && value !== STALE_SESSION_RESPONSE) setChunk(value);
      })
      .catch((reason: ErrorLike | null | undefined) => {
        if (!isCurrent() || reason?.name === "AbortError") return;
        if (isStaleRevision(reason)) {
          setError("轨迹版本已变化，请点击「刷新」后重新打开原文。");
          void onRevisionStale?.(entry.lineNumber, locator?.revision);
        } else if (reason?.status === 416) {
          setError(`${reason.message} 可返回原文起点后重试。`);
        } else {
          setError(reason?.message || "原文读取失败");
        }
      })
      .finally(() => {
        if (!isCurrent()) return;
        requestRef.current = null;
        setLoading(false);
      });
    return () => {
      if (requestRef.current?.token === token) requestRef.current = null;
      controller.abort();
      task.cancel();
    };
  }, [
    entry.lineNumber,
    locator?.revision,
    offset,
    onRevisionStale,
    sessionId,
    localBytes,
    operationId,
    tabId,
  ]);

  useLayoutEffect(() => {
    requestRef.current?.task?.setPriority(active ? 1 : 0);
    downloadRequestRef.current?.task?.setPriority(active ? 1 : 0);
  }, [active]);

  useLayoutEffect(() => {
    setCheckingDownload(false);
    return () => {
      const pending = downloadRequestRef.current;
      downloadRequestRef.current = null;
      pending?.controller.abort();
      pending?.task.cancel();
    };
  }, [sessionId, entry.lineNumber, locator?.revision, localBytes]);

  async function downloadOriginal(event: MouseEvent<HTMLAnchorElement>) {
    const operationId = createLogId();
    if (local) {
      browserLogger.log(
        "browser_download",
        {
          action: "local_dispatch",
          data_source: dataSource,
          line: entry.lineNumber,
          offset,
          outcome: "dispatched",
          operation_id: operationId,
        },
        { operation_id: operationId, tab_id: tabId },
      );
      return;
    }
    event.preventDefault();
    if (downloadRequestRef.current) return;
    browserLogger.log(
      "browser_download",
      {
        action: "precheck",
        data_source: dataSource,
        line: entry.lineNumber,
        offset: 0,
        outcome: "dispatched",
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    const href = event.currentTarget.getAttribute("href");
    const filename = event.currentTarget.download;
    const controller = new AbortController();
    const token = Symbol("download check");
    const isCurrent = () =>
      !controller.signal.aborted && downloadRequestRef.current?.token === token;
    setError("");
    setCheckingDownload(true);
    const task = enqueueSessionView(
      sessionId!,
      {
        view: "raw",
        revision: locator!.revision,
        line: entry.lineNumber,
        offset: 0,
      },
      {
        signal: controller.signal,
        priority: active ? 1 : 0,
        isCurrent,
        operationId,
        tabId,
      },
    );
    downloadRequestRef.current = { controller, task, token };
    try {
      const value = await task.promise;
      if (!isCurrent() || value === STALE_SESSION_RESPONSE) return;
      // Validate with a bounded read; leave the full response to the browser.
      const link = document.createElement("a");
      const downloadUrl = new URL(
        href!,
        globalThis.location?.href ?? document.baseURI,
      );
      downloadUrl.searchParams.set("operation_id", operationId);
      link.href = `${downloadUrl.pathname}${downloadUrl.search}`;
      link.download = filename;
      document.body.append(link);
      link.click();
      link.remove();
      browserLogger.log(
        "browser_download",
        {
          action: "dispatch",
          data_source: dataSource,
          line: entry.lineNumber,
          offset: 0,
          outcome: "dispatched",
          operation_id: operationId,
        },
        { operation_id: operationId, tab_id: tabId },
      );
    } catch (caught) {
      const reason = caught as ErrorLike | null | undefined;
      if (!isCurrent() || reason?.name === "AbortError") {
        browserLogger.log(
          "browser_download",
          {
            action: "cancel",
            data_source: dataSource,
            line: entry.lineNumber,
            offset: 0,
            outcome: "cancelled",
            operation_id: operationId,
          },
          { operation_id: operationId, tab_id: tabId },
        );
        return;
      }
      browserLogger.log(
        "browser_download",
        {
          action: "failure",
          data_source: dataSource,
          line: entry.lineNumber,
          offset: 0,
          outcome: isStaleRevision(reason) ? "stale" : "failure",
          operation_id: operationId,
        },
        { operation_id: operationId, tab_id: tabId },
      );
      if (isStaleRevision(reason)) {
        setError("轨迹版本已变化，请点击「刷新」后重新下载原文。");
        void onRevisionStale?.(entry.lineNumber, locator!.revision);
      } else {
        setError(reason?.message || "原文下载检查失败，请重试。");
      }
    } finally {
      if (isCurrent()) {
        downloadRequestRef.current = null;
        setCheckingDownload(false);
      }
    }
  }

  function submitOffset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextOffset = Number(manualOffset);
    if (
      !Number.isSafeInteger(nextOffset) ||
      nextOffset < 0 ||
      nextOffset > (chunk?.byteLength ?? 0)
    ) {
      const operationId = createLogId();
      browserLogger.log(
        "browser_raw",
        {
          action: "fragment",
          data_source: dataSource,
          line: entry.lineNumber,
          outcome: "failure",
          operation_id: operationId,
        },
        { operation_id: operationId, tab_id: tabId },
      );
      setError("请输入当前原文行范围内的非负字节偏移。");
      return;
    }
    setError("");
    const nextOperationId = createLogId();
    browserLogger.log(
      "browser_raw",
      {
        action: "fragment",
        data_source: dataSource,
        line: entry.lineNumber,
        page: chunk?.byteLength
          ? Math.floor(nextOffset / (64 * 1024)) + 1
          : undefined,
        offset: nextOffset,
        outcome: "dispatched",
        operation_id: nextOperationId,
      },
      { operation_id: nextOperationId, tab_id: tabId },
    );
    onOffsetChange(entry.lineNumber, nextOffset, "push", nextOperationId);
  }

  function goPrevious() {
    if (!offsetHistory.length) return;
    const nextOffset = offsetHistory.at(-1)!;
    const operationId = createLogId();
    browserLogger.log(
      "browser_raw",
      {
        action: "fragment",
        data_source: dataSource,
        line: entry.lineNumber,
        page: chunk?.byteLength
          ? Math.floor(nextOffset / (64 * 1024)) + 1
          : undefined,
        offset: nextOffset,
        outcome: "dispatched",
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    onOffsetChange(entry.lineNumber, nextOffset, "back", operationId);
  }

  if (!local && (!locator?.revision || !sessionId))
    return <p className="warning">缺少原文定位信息。</p>;
  return (
    <div className="event-raw-view">
      <div className="event-raw-toolbar">
        <span>
          {chunk
            ? `${chunk.offset}–${chunk.nextOffset} / ${chunk.byteLength} 字节`
            : "原始 JSON 分段"}
        </span>
        <form className="event-raw-offset" onSubmit={submitOffset}>
          <label htmlFor={rawOffsetInputId}>字节偏移</label>
          <input
            id={rawOffsetInputId}
            type="number"
            min="0"
            max={chunk?.byteLength ?? 0}
            value={manualOffset}
            onChange={(event) => setManualOffset(event.target.value)}
          />
          <button type="submit" disabled={loading}>
            跳转
          </button>
        </form>
        <button
          type="button"
          onClick={goPrevious}
          disabled={loading || offsetHistory.length === 0}
        >
          上一片
        </button>
        <button
          type="button"
          onClick={() => {
            if (!chunk || chunk.done) return;
            const operationId = createLogId();
            browserLogger.log(
              "browser_raw",
              {
                action: "fragment",
                data_source: dataSource,
                line: entry.lineNumber,
                page: Math.floor(chunk.nextOffset / (64 * 1024)) + 1,
                offset: chunk.nextOffset,
                outcome: "dispatched",
                operation_id: operationId,
              },
              { operation_id: operationId, tab_id: tabId },
            );
            onOffsetChange(
              entry.lineNumber,
              chunk.nextOffset,
              "push",
              operationId,
            );
          }}
          disabled={loading || !chunk || chunk.done}
        >
          下一片
        </button>
        <span className="event-raw-download-note">
          轨迹版本变化时，请刷新后重试。
        </span>
        {(!local || downloadUrl) && (
          <a
            href={
              local
                ? downloadUrl
                : sessionViewUrl(sessionId!, {
                    view: "download",
                    revision: locator!.revision,
                    line: entry.lineNumber,
                  })
            }
            download={
              local
                ? `sqlite-record-${entry.lineNumber}.json`
                : `rollout-line-${entry.lineNumber}.txt`
            }
            onClick={downloadOriginal}
            aria-disabled={checkingDownload || undefined}
          >
            {checkingDownload ? "正在检查下载…" : "下载完整原文"}
          </a>
        )}
      </div>
      {loading && <p role="status">正在读取原文片段…</p>}
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      {chunk && <pre>{chunk.raw}</pre>}
    </div>
  );
}

export const TimelineEventCard = memo(function TimelineEventCard({
  entry,
  entryId,
  readingKey,
  entryIndex,
  lineIndex,
  totalEntries,
  sessionId,
  tabId,
  dataSource = "jsonl",
  active = true,
  isLast = false,
  collapsed,
  rawExpanded,
  bodyCursor,
  rawOffset = 0,
  rawOffsetHistory = [],
  controlsVisible,
  registerItem,
  onToggleCollapse,
  onRawExpandedChange,
  onBodyCursorChange,
  onRawOffsetChange,
  onScrollToEntry,
  onRevisionStale,
}: TimelineEventCardProps) {
  const unit = entry.source === "sqlite" ? "条" : "行";
  const sourceLabel = entry.source === "sqlite" ? "SQLite" : "JSONL";
  const [copyStatus, setCopyStatus] = useState("");
  const [highlighted, setHighlighted] = useState(false);
  const [copySourceEntry, setCopySourceEntry] = useState<
    (TimelineDisplayFields & { copyToken: number }) | null
  >(null);
  const copyPending = useRef(false);
  const copyControllerRef = useRef<AbortController | null>(null);
  const copyTaskRef = useRef<ScheduledRequest<unknown> | null>(null);
  const rawOperationIdRef = useRef<string | null>(null);
  const copyOperationIdRef = useRef<string | null>(null);
  const copySequenceRef = useRef(0);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const copySourceRef = useRef<HTMLDivElement | null>(null);
  const summary = useMemo(() => contentSummary(entry), [entry]);
  const copySummary = useMemo(
    () => (copySourceEntry ? contentSummary(copySourceEntry) : null),
    [copySourceEntry],
  );
  const safeCursor = normalizedCursor(entry, bodyCursor);
  const virtualRef = useCallback(
    (node: HTMLElement | null) => registerItem(entryId, node),
    [entryId, registerItem],
  );
  const handleBodyCursorChange = useCallback(
    (_entryId: string, cursor: BodyCursor) => {
      const operationId = createLogId();
      browserLogger.log(
        "browser_navigation",
        {
          action: "fragment",
          data_source: dataSource,
          line: entry.lineNumber,
          page: Number.isSafeInteger(cursor?.pageIndex)
            ? cursor.pageIndex + 1
            : undefined,
          offset: Number.isSafeInteger(cursor?.fragmentIndex)
            ? cursor.fragmentIndex
            : undefined,
          count: summary.pageCount,
          outcome: "success",
          operation_id: operationId,
        },
        { operation_id: operationId, tab_id: tabId },
      );
      onBodyCursorChange(readingKey, cursor);
    },
    [
      dataSource,
      entry.lineNumber,
      onBodyCursorChange,
      readingKey,
      summary.pageCount,
      tabId,
    ],
  );

  function recordCopy(
    action: string,
    outcome: string,
    count?: number,
    token = copySequenceRef.current,
  ) {
    if (token !== copySequenceRef.current) return;
    const operationId = copyOperationIdRef.current;
    if (!operationId) return;
    browserLogger.log(
      "browser_copy",
      {
        action,
        data_source: dataSource,
        count,
        outcome,
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    if (action !== "start") copyOperationIdRef.current = null;
  }

  useEffect(
    () => () => {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
      recordCopy("cancel", "cancelled");
      copySequenceRef.current += 1;
      copyControllerRef.current?.abort();
      copyTaskRef.current?.cancel();
      copyControllerRef.current = null;
      copyTaskRef.current = null;
      copyPending.current = false;
    },
    [],
  );

  useLayoutEffect(() => {
    copyTaskRef.current?.setPriority(active ? 1 : 0);
  }, [active]);

  async function writeCopy(text: string, token: number) {
    if (copySequenceRef.current !== token) return;
    const normalized = text.replace(/\n{3,}/g, "\n\n").trim();
    if (!normalized) {
      recordCopy("failure", "failure", 0);
      setCopyStatus("没有可复制内容");
      copyPending.current = false;
      return;
    }
    try {
      const clipboard = globalThis.navigator?.clipboard;
      if (!clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await clipboard.writeText(normalized);
      if (copySequenceRef.current === token) {
        recordCopy("success", "success", normalized.length);
        setCopyStatus("已复制");
      }
    } catch {
      if (copySequenceRef.current === token) {
        recordCopy("failure", "failure");
        setCopyStatus("复制失败");
      }
    } finally {
      if (copySequenceRef.current === token) copyPending.current = false;
    }
  }

  useLayoutEffect(() => {
    if (!copySourceEntry) return;
    const text = renderedText(
      copySourceRef.current?.querySelector<HTMLElement>(".event-content"),
    );
    setCopySourceEntry(null);
    void writeCopy(text, copySourceEntry.copyToken);
  }, [copySourceEntry]);

  function cancelCopy() {
    recordCopy("cancel", "cancelled");
    copySequenceRef.current += 1;
    copyControllerRef.current?.abort();
    copyTaskRef.current?.cancel();
    copyControllerRef.current = null;
    copyTaskRef.current = null;
    setCopySourceEntry(null);
    copyPending.current = false;
    setCopyStatus("已取消复制");
  }

  function copyEntryContent() {
    if (copyPending.current) return;
    copyPending.current = true;
    setCopyStatus("");
    const token = ++copySequenceRef.current;
    copyOperationIdRef.current = createLogId();
    recordCopy("start", "dispatched");
    if (entry.kind !== "oversized" && !entry.projectionLimited) {
      const source = copyableEntry(entry);
      if (!source) {
        recordCopy("failure", "failure", 0);
        copyPending.current = false;
        setCopyStatus("没有可复制内容");
        return;
      }
      setCopySourceEntry({ ...source, copyToken: token });
      return;
    }

    const locator = entry.originalLocator;
    if (!locator?.revision || !sessionId) {
      recordCopy("failure", "failure");
      copyPending.current = false;
      setCopyStatus("缺少原文定位信息");
      return;
    }
    const controller = new AbortController();
    const isCurrent = () =>
      !controller.signal.aborted && copySequenceRef.current === token;
    const task = enqueueSessionView(
      sessionId!,
      {
        view: "download",
        revision: locator!.revision,
        line: entry.lineNumber,
      },
      {
        signal: controller.signal,
        priority: active ? 1 : 0,
        responseType: "text",
        isCurrent,
        operationId: copyOperationIdRef.current,
        tabId,
      },
    );
    copyControllerRef.current = controller;
    copyTaskRef.current = task;
    setCopyStatus("正在读取完整记录…");
    task.promise
      .then((raw) => {
        if (!isCurrent() || raw === STALE_SESSION_RESPONSE) return;
        const parsed = parseRolloutText(raw)[0];
        const source = copyableEntry(parsed);
        if (source)
          setCopySourceEntry({
            ...source,
            lineNumber: entry.lineNumber,
            copyToken: token,
          });
        else {
          recordCopy("failure", "failure", 0);
          copyPending.current = false;
          setCopyStatus("没有可复制内容");
        }
      })
      .catch((reason: ErrorLike | null | undefined) => {
        if (!isCurrent() || reason?.name === "AbortError") {
          recordCopy("cancel", "cancelled", undefined, token);
          return;
        }
        recordCopy("failure", isStaleRevision(reason) ? "stale" : "failure");
        copyPending.current = false;
        if (isStaleRevision(reason)) {
          setCopyStatus("轨迹版本已变化，请点击「刷新」后重试复制");
          void onRevisionStale?.(entry.lineNumber, locator!.revision);
        } else setCopyStatus(reason?.message || "完整记录读取失败");
      })
      .finally(() => {
        if (copySequenceRef.current === token) {
          copyControllerRef.current = null;
          copyTaskRef.current = null;
        }
      });
  }

  function toggleCollapse() {
    const nextCollapsed = !collapsed;
    const operationId = createLogId();
    browserLogger.log(
      "browser_navigation",
      {
        action: nextCollapsed ? "collapse" : "expand",
        data_source: dataSource,
        line: entry.lineNumber,
        outcome: "success",
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    if (nextCollapsed) {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
      setHighlighted(true);
      highlightTimer.current = setTimeout(() => {
        highlightTimer.current = null;
        setHighlighted(false);
      }, 3000);
    }
    if (rawExpanded) onRawExpandedChange(readingKey, false);
    onToggleCollapse(readingKey, nextCollapsed, bodyRef.current, entryId);
  }

  function onRawToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const open = event.currentTarget.open;
    if (open === Boolean(rawExpanded)) return;
    const operationId = createLogId();
    rawOperationIdRef.current = operationId;
    browserLogger.log(
      "browser_raw",
      {
        action: open ? "expand" : "collapse",
        data_source: dataSource,
        line: entry.lineNumber,
        offset: rawOffset,
        outcome: "success",
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: tabId },
    );
    onRawExpandedChange(readingKey, open);
  }

  return (
    <article
      ref={virtualRef}
      className={`event-card ${entry.kind} ${isLast ? "is-last" : ""}`}
      role="listitem"
      aria-posinset={lineIndex + 1}
      aria-setsize={totalEntries}
      tabIndex={-1}
      data-event-key={entryId}
      data-virtual-key={entryId}
      data-virtual-index={entryIndex}
      data-entry-index={entryIndex}
      data-line-number={entry.lineNumber}
    >
      <div className="event-rail">
        <span className="event-marker" />
      </div>
      <div
        ref={bodyRef}
        className={`event-body ${collapsed ? "collapsed" : ""} ${highlighted ? "collapse-highlight" : ""}`}
      >
        <div className="event-meta">
          <span
            className="event-title"
            title={
              entry.titleTruncated
                ? "标题预览已省略；完整记录可在原始 JSON 中查看。"
                : undefined
            }
          >
            {entry.title as ReactNode}
          </span>
          <time>{formatDate(entry.timestamp) as ReactNode}</time>
          <span className="line-number">
            第 {entry.lineNumber} {unit}
          </span>
        </div>
        {!!entry.fields?.length && (
          <dl className="sqlite-history-fields">
            {entry.fields.map((field, index) => (
              <div key={index}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {entry.warning && (
          <p className="warning">{entry.warning}；原始数据仍可查看。</p>
        )}
        <ConversationControls
          controlsVisible={controlsVisible}
          controlsLabel={`第 ${entry.lineNumber} ${unit} ${sourceLabel} 对象操作`}
          collapsed={collapsed}
          collapsedActionLabel={`收起第 ${entry.lineNumber} ${unit} ${sourceLabel} 对象`}
          expandedActionLabel={`展开第 ${entry.lineNumber} ${unit} ${sourceLabel} 对象`}
          onCopy={copyEntryContent}
          onCancelCopy={cancelCopy}
          copyPending={copyPending.current}
          copyStatus={copyStatus}
          onToggleCollapse={toggleCollapse}
          onNavigateFirst={(event) => onScrollToEntry(event, "first")}
          onNavigateLast={(event) => onScrollToEntry(event, "last")}
        />
        {!collapsed && (
          <EventContent
            entry={entry}
            entryId={entryId}
            summary={summary}
            cursor={safeCursor}
            onBodyCursorChange={handleBodyCursorChange}
          />
        )}
        {!collapsed && entry.kind === "invalid" && (
          <p className="warning">该行不是有效 JSON，原文仍保留在下方。</p>
        )}
        {!collapsed && (
          <details open={rawExpanded} onToggle={onRawToggle}>
            <summary>原始 JSON</summary>
            {rawExpanded && (
              <RawContent
                entry={entry}
                sessionId={sessionId}
                tabId={tabId}
                dataSource={dataSource}
                operationId={rawOperationIdRef.current}
                offset={rawOffset}
                offsetHistory={rawOffsetHistory}
                onOffsetChange={(key, offset, mode, operationId) => {
                  rawOperationIdRef.current = operationId;
                  onRawOffsetChange(key, offset, mode);
                }}
                onRevisionStale={onRevisionStale}
                active={active}
              />
            )}
          </details>
        )}
        {copySourceEntry &&
          copySummary &&
          globalThis.document?.body &&
          createPortal(
            <div
              className="event-copy-source"
              aria-hidden="true"
              ref={copySourceRef}
            >
              <EventContent
                entry={copySourceEntry}
                entryId={entryId}
                summary={copySummary}
                cursor={safeCursor}
                full
              />
            </div>,
            globalThis.document.body,
            `${entryId}:copy-source`,
          )}
      </div>
    </article>
  );
});

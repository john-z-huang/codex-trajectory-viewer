import { useId } from "react";
import type { FormEvent } from "react";
import { sessionViewUrl } from "../../../lib/session-view-requests.ts";
import { browserLogger, createLogId } from "../../../lib/logger.ts";
import type { RawContentProps, RawOffsetMode } from "../model.ts";
import { useLocalRaw, useRawChunk, type RawChunk } from "./useRawChunk.ts";
import { useRawDownload } from "./useRawDownload.ts";

type Resource = ReturnType<typeof useRawChunk>;
type LocalSource = ReturnType<typeof useLocalRaw>;
type Download = ReturnType<typeof useRawDownload>;
interface RawViewContext {
  props: RawContentProps;
  resource: Resource;
  local: LocalSource;
  download: Download;
}

function moveRaw(
  props: RawContentProps,
  chunk: RawChunk | null,
  move: { offset: number; mode: RawOffsetMode },
): void {
  const operationId = createLogId();
  browserLogger.log(
    "browser_raw",
    {
      action: "fragment",
      data_source: props.dataSource ?? "jsonl",
      line: props.entry.lineNumber,
      page: chunk?.byteLength
        ? Math.floor(move.offset / (64 * 1024)) + 1
        : undefined,
      offset: move.offset,
      outcome: "dispatched",
      operation_id: operationId,
    },
    { operation_id: operationId, tab_id: props.tabId },
  );
  props.onOffsetChange({
    line: props.entry.lineNumber,
    offset: move.offset,
    mode: move.mode,
    operationId,
  });
}

function submitOffset(
  context: RawViewContext,
  event: FormEvent<HTMLFormElement>,
): void {
  event.preventDefault();
  const { props, resource } = context;
  const offset = Number(resource.manualOffset);
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > (resource.chunk?.byteLength ?? 0)
  ) {
    const operationId = createLogId();
    browserLogger.log(
      "browser_raw",
      {
        action: "fragment",
        data_source: props.dataSource ?? "jsonl",
        line: props.entry.lineNumber,
        outcome: "failure",
        operation_id: operationId,
      },
      { operation_id: operationId, tab_id: props.tabId },
    );
    resource.setError("请输入当前原文行范围内的非负字节偏移。");
    return;
  }
  resource.setError("");
  moveRaw(props, resource.chunk, { offset, mode: "push" });
}

function RawOffsetForm({ context }: { context: RawViewContext }) {
  const id = `raw-offset-${useId()}`;
  const { resource } = context;
  return (
    <form
      className="event-raw-offset"
      onSubmit={(event) => submitOffset(context, event)}
    >
      <label htmlFor={id}>字节偏移</label>
      <input
        id={id}
        type="number"
        min="0"
        max={resource.chunk?.byteLength ?? 0}
        value={resource.manualOffset}
        onChange={(event) => resource.setManualOffset(event.target.value)}
      />
      <button type="submit" disabled={resource.loading}>
        跳转
      </button>
    </form>
  );
}

function RawPagingButtons({ context }: { context: RawViewContext }) {
  const { props, resource } = context;
  return (
    <>
      <button
        type="button"
        disabled={resource.loading || props.offsetHistory.length === 0}
        onClick={() => {
          if (props.offsetHistory.length)
            moveRaw(props, resource.chunk, {
              offset: props.offsetHistory.at(-1)!,
              mode: "back",
            });
        }}
      >
        上一片
      </button>
      <button
        type="button"
        disabled={resource.loading || !resource.chunk || resource.chunk.done}
        onClick={() => {
          if (resource.chunk && !resource.chunk.done)
            moveRaw(props, resource.chunk, {
              offset: resource.chunk.nextOffset,
              mode: "push",
            });
        }}
      >
        下一片
      </button>
    </>
  );
}

function RawDownloadLink({ context }: { context: RawViewContext }) {
  const { props, local, download } = context;
  if (local.local && !local.downloadUrl) return null;
  const href = local.local
    ? local.downloadUrl
    : sessionViewUrl(props.sessionId!, {
        view: "download",
        revision: props.entry.originalLocator!.revision,
        line: props.entry.lineNumber,
      });
  return (
    <a
      href={href}
      download={
        local.local
          ? `sqlite-record-${props.entry.lineNumber}.json`
          : `rollout-line-${props.entry.lineNumber}.txt`
      }
      onClick={download.downloadOriginal}
      aria-disabled={download.checkingDownload || undefined}
    >
      {download.checkingDownload ? "正在检查下载…" : "下载完整原文"}
    </a>
  );
}

function RawToolbar({ context }: { context: RawViewContext }) {
  const chunk = context.resource.chunk;
  return (
    <div className="event-raw-toolbar">
      <span>
        {chunk
          ? `${chunk.offset}–${chunk.nextOffset} / ${chunk.byteLength} 字节`
          : "原始 JSON 分段"}
      </span>
      <RawOffsetForm context={context} />
      <RawPagingButtons context={context} />
      <span className="event-raw-download-note">
        轨迹版本变化时，请刷新后重试。
      </span>
      <RawDownloadLink context={context} />
    </div>
  );
}

export function RawContent(props: RawContentProps) {
  const local = useLocalRaw(props.entry);
  const resource = useRawChunk(props, local.localBytes);
  const download = useRawDownload(props, local.localBytes, resource.setError);
  if (
    !local.local &&
    (!props.entry.originalLocator?.revision || !props.sessionId)
  )
    return <p className="warning">缺少原文定位信息。</p>;
  return (
    <div className="event-raw-view">
      <RawToolbar context={{ props, resource, local, download }} />
      {resource.loading && <p role="status">正在读取原文片段…</p>}
      {resource.error && (
        <p className="warning" role="alert">
          {resource.error}
        </p>
      )}
      {resource.chunk && <pre>{resource.chunk.raw}</pre>}
    </div>
  );
}

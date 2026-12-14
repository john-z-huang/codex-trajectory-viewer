import {
  discriminated,
  keyed,
  longRolloutRevision,
  longSource,
  rolloutRevision,
  summary,
  tableStatus,
  utf8Chunk,
} from "./mcp-records.js";

export function overviewResponse() {
  return {
    session: summary,
    rollout: {
      revision: rolloutRevision,
      totalLines: 4,
      totalBytes: 256,
      summaryComplete: true,
      warnings: [],
    },
    sqlite: ["threads", "thread_turns", "thread_items", "thread_goals"].map(
      tableStatus,
    ),
    subagents: [],
    subagentsTotal: 0,
    subagentsComplete: true,
  };
}

function largeLine(lineNumber) {
  const raw = JSON.stringify({
    type: "event_msg",
    payload: {
      type: "assistant_message",
      turn_id: `turn-${lineNumber}`,
      call_id: `call-${lineNumber}`,
    },
    padding: "x".repeat(55),
  });
  return {
    lineNumber,
    byteLength: Buffer.byteLength(raw, "utf8"),
    raw,
    oversized: false,
  };
}

export function rolloutPageResponse(params, mode) {
  const startLine = Number(params.get("line") ?? "1");
  const large = mode === "largePage";
  const requestedLimit = Number(params.get("limit") ?? (large ? "32" : "8"));
  const totalLines = large ? 65 : 4;
  const lines = rolloutLines(startLine, requestedLimit, large);
  const endLine = lines.at(-1)?.lineNumber ?? startLine - 1;
  return {
    rollout: {
      revision: large ? longRolloutRevision : rolloutRevision,
      totalLines,
      totalBytes: large ? 7800 : 256,
      startLine,
      endLine,
      pageSize: lines.length,
    },
    lines,
    nextLine: endLine < totalLines ? endLine + 1 : null,
  };
}

export function rawResponse(params, mode) {
  const offset = Number(params.get("offset") ?? "0");
  if (mode === "zeroRaw") {
    const raw = "😀".repeat(10);
    return {
      revision: "r".repeat(100),
      lineNumber: 1,
      byteLength: 40,
      offset,
      nextOffset: offset + Buffer.byteLength(raw),
      done: true,
      raw,
    };
  }
  const chunk = utf8Chunk(
    longSource,
    offset,
    Number(params.get("maxBytes") ?? "2048"),
  );
  return {
    revision: rolloutRevision,
    lineNumber: Number(params.get("line") ?? "1"),
    byteLength: Buffer.byteLength(longSource, "utf8"),
    offset,
    nextOffset: chunk.nextOffset,
    done: chunk.done,
    raw: chunk.selected,
  };
}

function rolloutLines(startLine, requestedLimit, large) {
  return large
    ? Array.from(
        { length: Math.min(requestedLimit, 65 - startLine + 1) },
        (_, index) => largeLine(startLine + index),
      )
    : [keyed, discriminated, "{bad json", ""]
        .slice(startLine - 1, startLine - 1 + requestedLimit)
        .map((raw, index) => ({
          lineNumber: startLine + index,
          byteLength: Buffer.byteLength(raw, "utf8"),
          raw,
          oversized: false,
        }));
}

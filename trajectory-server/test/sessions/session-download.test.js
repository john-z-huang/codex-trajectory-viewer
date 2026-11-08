import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { sendLineDownload } from "../../server-dist/session-api/download.js";
import { RolloutReaderError } from "../../server-dist/rollout-reader.js";

class DownloadResponse extends EventEmitter {
  chunks = [];
  headersSent = false;
  destroyed = false;
  writableEnded = false;
  writableNeedDrain = false;

  writeHead(status, headers) {
    this.status = status;
    this.headers = headers;
    this.headersSent = true;
  }

  write(chunk) {
    this.chunks.push(chunk);
    return !this.writableNeedDrain;
  }

  end(body) {
    this.body = body;
    this.writableEnded = true;
  }

  destroy(error) {
    this.destroyed = true;
    this.error = error;
  }
}

function downloadContext(streamLine) {
  const controller = new AbortController();
  const response = new DownloadResponse();
  const context = {
    response,
    signal: controller.signal,
    reader: { streamLine },
    session: { _path: "/synthetic/rollout.jsonl" },
    route: "sessions_download",
  };
  return { context, response, controller };
}

test("下载遇到背压时停止读取后续块，drain 后继续并清理监听", async () => {
  let reads = 0;
  const { context, response } = downloadContext(async function* () {
    reads += 1;
    yield Buffer.from("first");
    reads += 1;
    yield Buffer.from("second");
  });
  response.writableNeedDrain = true;
  const download = sendLineDownload(context, "synthetic-revision", 2);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reads, 1);
  assert.equal(response.writableEnded, false);
  response.writableNeedDrain = false;
  response.emit("drain");
  await download;
  assert.equal(reads, 2);
  assert.equal(Buffer.concat(response.chunks).toString(), "firstsecond");
  assert.equal(response.writableEnded, true);
  assert.deepEqual(response.eventNames(), []);
});

test("背压等待期间取消下载会关闭生成器和响应，不继续读取", async () => {
  let finalized = false;
  let resumed = false;
  const { context, response, controller } = downloadContext(async function* () {
    try {
      yield Buffer.from("first");
      resumed = true;
      yield Buffer.from("second");
    } finally {
      finalized = true;
    }
  });
  response.writableNeedDrain = true;
  const download = sendLineDownload(context, "synthetic-revision", 2);
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  await download;
  assert.equal(resumed, false);
  assert.equal(finalized, true);
  assert.equal(response.destroyed, true);
  assert.equal(response.error.name, "AbortError");
  assert.deepEqual(response.eventNames(), []);
});

test("下载首块前的来源版本错误返回 JSON 409，不发送附件头", async () => {
  const { context, response } = downloadContext(async function* () {
    yield await Promise.reject(
      new RolloutReaderError(409, "stale_revision", "Source changed"),
    );
  });
  await sendLineDownload(context, "synthetic-revision", 2);
  assert.equal(response.status, 409);
  assert.equal(
    response.headers["Content-Type"],
    "application/json; charset=utf-8",
  );
  assert.equal(response.headers["Content-Disposition"], undefined);
  assert.deepEqual(JSON.parse(response.body), {
    error: "Source changed",
    code: "stale_revision",
  });
  assert.equal(response.destroyed, false);
});

test("下载已发送附件头后失败会断开响应，不追加 JSON 错误正文", async () => {
  const failure = new Error("synthetic stream failure");
  const { context, response } = downloadContext(async function* () {
    yield Buffer.from("first");
    throw failure;
  });
  await sendLineDownload(context, "synthetic-revision", 2);
  assert.equal(response.status, 200);
  assert.equal(response.headers["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(response.destroyed, true);
  assert.equal(response.error, failure);
  assert.equal(response.body, undefined);
  assert.equal(response.writableEnded, false);
});

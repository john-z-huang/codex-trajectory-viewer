import assert from "node:assert/strict";
import { test } from "node:test";
import { createAppLogger } from "../../server-dist/logger.js";

const CLIENT_ID = "123e4567-e89b-42d3-a456-426614174000";
const EVENT = {
  event: "browser_tab",
  action: "open",
  client_id: CLIENT_ID,
  event_id: "123e4567-e89b-42d3-a456-426614174001",
};

test("浏览器事件写入失败后允许重试，成功后才作为重复事件接纳", async (t) => {
  let writes = 0;
  const logger = createAppLogger({
    sink: {
      async write() {
        if (++writes === 1) throw new Error("synthetic write failure");
      },
    },
    stderr: () => undefined,
  });
  t.after(() => logger.close());

  assert.deepEqual(await logger.acceptBrowserBatch([EVENT]), {
    accepted: 0,
    duplicate: 0,
    rejected: 1,
  });
  assert.deepEqual(await logger.acceptBrowserBatch([EVENT]), {
    accepted: 1,
    duplicate: 0,
    rejected: 0,
  });
  assert.deepEqual(await logger.acceptBrowserBatch([EVENT]), {
    accepted: 0,
    duplicate: 1,
    rejected: 0,
  });
});

test("客户端限流窗口在六十秒边界重新接纳此前被拒绝的新事件", async (t) => {
  let now = 0;
  const logger = createAppLogger({
    sink: { async write() {} },
    monotonicNow: () => now,
  });
  t.after(() => logger.close());
  const events = Array.from({ length: 301 }, (_, index) => ({
    ...EVENT,
    event_id: `123e4567-e89b-42d3-a456-${String(index).padStart(12, "0")}`,
  }));
  for (let offset = 0; offset < 300; offset += 50) {
    assert.deepEqual(
      await logger.acceptBrowserBatch(events.slice(offset, offset + 50)),
      { accepted: 50, duplicate: 0, rejected: 0 },
    );
  }

  assert.deepEqual(await logger.acceptBrowserBatch([events[300]]), {
    accepted: 0,
    duplicate: 0,
    rejected: 1,
  });
  now = 60_000;
  assert.deepEqual(await logger.acceptBrowserBatch([events[300]]), {
    accepted: 1,
    duplicate: 0,
    rejected: 0,
  });
});

test("成功浏览器事件在十分钟去重边界前保留身份，到期后可再次写入", async (t) => {
  let now = 0;
  const records = [];
  const logger = createAppLogger({
    sink: {
      async write(record) {
        records.push(record);
      },
    },
    monotonicNow: () => now,
  });
  t.after(() => logger.close());

  assert.deepEqual(await logger.acceptBrowserBatch([EVENT]), {
    accepted: 1,
    duplicate: 0,
    rejected: 0,
  });
  now = 10 * 60_000 - 1;
  assert.deepEqual(await logger.acceptBrowserBatch([EVENT]), {
    accepted: 0,
    duplicate: 1,
    rejected: 0,
  });
  now += 1;
  assert.deepEqual(await logger.acceptBrowserBatch([EVENT]), {
    accepted: 1,
    duplicate: 0,
    rejected: 0,
  });
  assert.deepEqual(
    records.map((record) => record.seq),
    [1, 2],
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { toRequestError } from "../src/api.ts";

test("the request error boundary preserves cross-realm errors and structured HTTP and abort failures", () => {
  const crossRealmError = runInNewContext('new Error("synthetic cross-realm failure")');
  const conflict = { name: "HttpFailure", message: "synthetic snapshot changed", status: 409, code: "stale_revision" };
  const abort = { name: "AbortError", message: "synthetic request cancelled" };
  assert.equal(crossRealmError instanceof Error, false);
  for (const failure of [crossRealmError, conflict, abort]) {
    const requestError = toRequestError(failure);
    assert.equal(requestError, failure);
    assert.equal(requestError.name, failure.name);
    assert.equal(requestError.message, failure.message);
    assert.equal(requestError.status, failure.status);
    assert.equal(requestError.code, failure.code);
  }
});

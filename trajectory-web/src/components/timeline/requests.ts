import { property } from "../../lib/json-fields.ts";
import { SessionViewError } from "../../lib/session-view-requests.ts";
import type { PendingRequest } from "./model.ts";
import type { RefObject } from "react";

export function isStaleRevision(reason: unknown): reason is SessionViewError {
  return (
    reason instanceof SessionViewError &&
    (reason.status === 409 || reason.code === "stale_revision")
  );
}

export function requestError(reason: unknown) {
  const message = property(reason, "message");
  return {
    aborted: property(reason, "name") === "AbortError",
    stale: isStaleRevision(reason),
    status: property(reason, "status"),
    message: typeof message === "string" ? message : "",
  };
}

export function cancelPending(ref: RefObject<PendingRequest | null>): void {
  const pending = ref.current;
  ref.current = null;
  pending?.controller.abort();
  pending?.task.cancel();
}

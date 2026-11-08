import { snapshotError } from "./errors.js";
import { MAX_CONCURRENT_SNAPSHOTS, MAX_QUEUED_SNAPSHOTS } from "./model.js";
let activeSnapshotJobs = 0;
const snapshotWaiters: Array<() => void> = [];
function snapshotSlotRelease(): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSnapshotJobs -= 1;
    snapshotWaiters.shift()?.();
  };
}

/**
 * 在并发和等待预算内申请私有快照名额。
 */
export async function acquireSnapshotSlot(): Promise<() => void> {
  if (activeSnapshotJobs < MAX_CONCURRENT_SNAPSHOTS) {
    activeSnapshotJobs += 1;
    return snapshotSlotRelease();
  }
  if (snapshotWaiters.length >= MAX_QUEUED_SNAPSHOTS) {
    throw snapshotError("SQLITE_BUSY", "SQLite snapshot capacity is busy");
  }
  return new Promise((resolve) => {
    snapshotWaiters.push(() => {
      activeSnapshotJobs += 1;
      resolve(snapshotSlotRelease());
    });
  });
}

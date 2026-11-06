export interface ScheduledRequest<Value> {
  promise: Promise<Value>;
  setPriority(priority: number): void;
  cancel(): void;
}

export interface DetailRequestScheduler {
  enqueue<Value>(run: () => Value | PromiseLike<Value>, options?: { priority?: number }): ScheduledRequest<Value>;
  readonly activeCount: number;
  readonly pendingCount: number;
}

type TaskState = "queued" | "active" | "cancelled" | "resolved" | "rejected";
interface QueuedTask {
  start(): void;
  priority: number;
  sequence: number;
  reject(reason: unknown): void;
  state: TaskState;
}

function abortError(): Error {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

export function createDetailRequestScheduler(maxConcurrency = 2): DetailRequestScheduler {
  const queue: QueuedTask[] = [];
  const active = new Set<QueuedTask>();
  let sequence = 0;
  let pumpScheduled = false;

  function schedulePump(): void {
    if (pumpScheduled) return;
    pumpScheduled = true;
    queueMicrotask(() => {
      pumpScheduled = false;
      pump();
    });
  }

  function pump(): void {
    queue.sort((left, right) => right.priority - left.priority || left.sequence - right.sequence);
    while (active.size < maxConcurrency && queue.length) {
      const task = queue.shift();
      if (!task || task.state !== "queued") continue;
      task.state = "active";
      active.add(task);
      task.start();
    }
  }

  function finish(task: QueuedTask, outcome: "resolved" | "rejected", settle: () => void): void {
    if (task.state === "cancelled") {
      if (active.delete(task)) pump();
      return;
    }
    if (task.state !== "active") return;
    task.state = outcome;
    active.delete(task);
    settle();
    pump();
  }

  function enqueue<Value>(run: () => Value | PromiseLike<Value>, { priority = 0 } = {}): ScheduledRequest<Value> {
    let resolve!: (value: Value | PromiseLike<Value>) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<Value>((res, rej) => { resolve = res; reject = rej; });
    const task: QueuedTask = {
      start() {
        Promise.resolve()
          .then(() => {
            if (task.state !== "active") throw abortError();
            return run();
          })
          .then(
            (value) => finish(task, "resolved", () => resolve(value)),
            (error: unknown) => finish(task, "rejected", () => reject(error)),
          );
      },
      priority,
      sequence: sequence++,
      reject,
      state: "queued",
    };
    queue.push(task);
    schedulePump();

    return {
      promise,
      setPriority(nextPriority) {
        if (task.state !== "queued") return;
        task.priority = nextPriority;
        schedulePump();
      },
      cancel() {
        if (task.state !== "queued" && task.state !== "active") return;
        if (task.state === "queued") {
          const index = queue.indexOf(task);
          if (index >= 0) queue.splice(index, 1);
        }
        task.state = "cancelled";
        task.reject(abortError());
        if (active.has(task)) return;
        schedulePump();
      },
    };
  }

  return { enqueue, get activeCount() { return active.size; }, get pendingCount() { return queue.length; } };
}

export const detailRequestScheduler = createDetailRequestScheduler();

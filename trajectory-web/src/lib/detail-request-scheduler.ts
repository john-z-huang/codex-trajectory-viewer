export interface ScheduledRequest<Value> {
  promise: Promise<Value>;
  setPriority(priority: number): void;
  cancel(): void;
}

export interface DetailRequestScheduler {
  enqueue<Value>(
    run: () => Value | PromiseLike<Value>,
    options?: { priority?: number },
  ): ScheduledRequest<Value>;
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

class RequestScheduler {
  private readonly queue: QueuedTask[] = [];
  private readonly active = new Set<QueuedTask>();
  private sequence = 0;
  private pumpScheduled = false;
  constructor(private readonly maxConcurrency: number) {}
  get activeCount() {
    return this.active.size;
  }
  get pendingCount() {
    return this.queue.length;
  }
  private schedulePump(): void {
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    queueMicrotask(() => {
      this.pumpScheduled = false;
      this.pump();
    });
  }
  private pump(): void {
    this.queue.sort(
      (left, right) =>
        right.priority - left.priority || left.sequence - right.sequence,
    );
    while (this.active.size < this.maxConcurrency && this.queue.length) {
      const task = this.queue.shift();
      if (!task || task.state !== "queued") continue;
      task.state = "active";
      this.active.add(task);
      task.start();
    }
  }
  private finish(
    task: QueuedTask,
    outcome: "resolved" | "rejected",
    settle: () => void,
  ): void {
    if (task.state === "cancelled") {
      if (this.active.delete(task)) this.pump();
      return;
    }
    if (task.state !== "active") return;
    task.state = outcome;
    this.active.delete(task);
    settle();
    this.pump();
  }
  private createTask<Value>(
    run: () => Value | PromiseLike<Value>,
    input: {
      priority: number;
      resolve: (value: Value | PromiseLike<Value>) => void;
      reject: (reason: unknown) => void;
    },
  ): QueuedTask {
    const task: QueuedTask = {
      start: () => {
        Promise.resolve()
          .then(() => {
            if (task.state !== "active") throw abortError();
            return run();
          })
          .then(
            (value) =>
              this.finish(task, "resolved", () => input.resolve(value)),
            (error: unknown) =>
              this.finish(task, "rejected", () => input.reject(error)),
          );
      },
      priority: input.priority,
      sequence: this.sequence++,
      reject: input.reject,
      state: "queued",
    };
    return task;
  }
  private cancel(task: QueuedTask): void {
    if (task.state !== "queued" && task.state !== "active") return;
    if (task.state === "queued") {
      const index = this.queue.indexOf(task);
      if (index >= 0) this.queue.splice(index, 1);
    }
    task.state = "cancelled";
    task.reject(abortError());
    // 在途任务真正 settle 前仍占调度槽，避免取消导致 body 并发超限。
    if (!this.active.has(task)) this.schedulePump();
  }
  enqueue<Value>(
    run: () => Value | PromiseLike<Value>,
    { priority = 0 } = {},
  ): ScheduledRequest<Value> {
    let resolve!: (value: Value | PromiseLike<Value>) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<Value>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const task = this.createTask(run, { priority, resolve, reject });
    this.queue.push(task);
    this.schedulePump();
    return {
      promise,
      setPriority: (next) => {
        if (task.state !== "queued") return;
        task.priority = next;
        this.schedulePump();
      },
      cancel: () => this.cancel(task),
    };
  }
}
export function createDetailRequestScheduler(
  maxConcurrency = 2,
): DetailRequestScheduler {
  const scheduler = new RequestScheduler(maxConcurrency);
  return {
    enqueue: (run, options) => scheduler.enqueue(run, options),
    get activeCount() {
      return scheduler.activeCount;
    },
    get pendingCount() {
      return scheduler.pendingCount;
    },
  };
}
export const detailRequestScheduler = createDetailRequestScheduler();

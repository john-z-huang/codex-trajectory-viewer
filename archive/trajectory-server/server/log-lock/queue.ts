import { performance } from "node:perf_hooks";
const processTurns = new Map<string, Promise<void>>();
async function waitForTurn(
  turn: Promise<void>,
  deadline: number,
): Promise<void> {
  const remaining = deadline - performance.now();
  if (remaining <= 0) throw new Error("log_write_failed");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      turn,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("log_write_failed")),
          remaining,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function withProcessTurn<T>(
  key: string,
  deadline: number,
  work: () => Promise<T>,
): Promise<T> {
  const previous = processTurns.get(key) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const turn = previous.then(() => held);
  processTurns.set(key, turn);
  let entered = false;
  const finish = () => {
    release();
    if (processTurns.get(key) === turn) processTurns.delete(key);
  };
  try {
    await waitForTurn(previous, deadline);
    entered = true;
    return await work();
  } finally {
    if (entered) finish();
    else void previous.then(finish);
  }
}

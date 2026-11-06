export function createSignalState() {
  return {
    activeCommands: new Set(),
    abortControllers: new Set(),
    stopSignal: null,
    stopWaiters: new Set(),
  };
}

export function installSignalHandlers(state, signalSource = process) {
  const handlers = new Map();
  for (const signal of ["SIGINT", "SIGTERM"]) {
    const handler = () => stopActiveCommands(state, signal);
    handlers.set(signal, handler);
    signalSource.on(signal, handler);
  }
  return () => {
    for (const [signal, handler] of handlers) {
      signalSource.off(signal, handler);
    }
  };
}

function stopActiveCommands(state, signal) {
  if (state.stopSignal) return;
  state.stopSignal = signal;
  for (const command of state.activeCommands) command.kill("SIGTERM");
  const reason = new Error("Interrupted by " + signal);
  reason.name = "AbortError";
  for (const controller of state.abortControllers) controller.abort(reason);
  for (const resolve of state.stopWaiters) resolve(signal);
  state.stopWaiters.clear();
}

export function waitForStopSignal(state) {
  if (state.stopSignal) return Promise.resolve(state.stopSignal);
  return new Promise((resolve) => state.stopWaiters.add(resolve));
}

export function setExitCode(failureCount, stopSignal, processApi = process) {
  if (failureCount) processApi.exitCode = 1;
  if (stopSignal) processApi.exitCode = stopSignal === "SIGINT" ? 130 : 143;
}

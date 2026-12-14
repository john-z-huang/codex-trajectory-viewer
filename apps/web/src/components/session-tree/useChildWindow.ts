import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { SessionWindowDto } from "../../types/api.ts";
import {
  enqueueSessionView,
  STALE_SESSION_RESPONSE,
} from "../../lib/session-view-requests.ts";
import type { ScheduledRequest } from "../../lib/detail-request-scheduler.ts";

interface Snapshot {
  detail: SessionWindowDto | null;
  error: string;
}
interface Resource {
  snapshot: Snapshot;
  listeners: Set<() => void>;
  generation?: symbol;
  controller?: AbortController;
  task?: ScheduledRequest<SessionWindowDto | typeof STALE_SESSION_RESPONSE>;
}
type WindowCache = Map<string, Resource>;
const WindowContext = createContext<{
  cache: WindowCache;
  generation: symbol;
} | null>(null);

function resourceFor(cache: WindowCache, id: string): Resource {
  let resource = cache.get(id);
  if (!resource) {
    resource = { snapshot: { detail: null, error: "" }, listeners: new Set() };
    cache.set(id, resource);
  }
  return resource;
}

function publish(resource: Resource, snapshot: Snapshot) {
  resource.snapshot = snapshot;
  resource.listeners.forEach((notify) => notify());
}

function stopWindow(resource: Resource) {
  if (!resource.task) return;
  resource.controller?.abort();
  resource.task.cancel();
  resource.controller = undefined;
  resource.task = undefined;
  resource.generation = undefined;
}

/** 页面持有子会话窗口，树节点改变所属轮次时不取消或重复读取同一窗口。 */
export function ChildWindowsProvider({
  active,
  children,
  snapshot,
}: {
  active: boolean;
  children: ReactNode;
  snapshot: object;
}) {
  const cache = useMemo<WindowCache>(() => new Map(), []);
  const value = useMemo(
    () => ({ cache, generation: Symbol() }),
    [cache, snapshot],
  );
  useEffect(() => {
    return () => cache.forEach(stopWindow);
  }, [active, cache]);
  return createElement(WindowContext.Provider, { value }, children);
}

function startWindow(
  resource: Resource,
  sessionId: string,
  generation: symbol,
) {
  if (resource.generation === generation) return;
  stopWindow(resource);
  resource.generation = generation;
  const { detail } = resource.snapshot;
  const controller = new AbortController();
  const task = enqueueSessionView(
    sessionId,
    { view: "window", previousRevision: detail?.rollout.revision },
    {
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted,
      priority: 1,
    },
  );
  resource.controller = controller;
  resource.task = task;
  if (resource.snapshot.error) publish(resource, { detail, error: "" });
  void task.promise
    .then((value) => {
      if (!controller.signal.aborted && value !== STALE_SESSION_RESPONSE)
        publish(resource, { detail: value, error: "" });
    })
    .catch((reason: unknown) => {
      if (!controller.signal.aborted)
        publish(resource, {
          detail,
          error: reason instanceof Error ? reason.message : "子任务读取失败",
        });
    })
    .finally(() => {
      if (resource.controller === controller) {
        resource.task = undefined;
        resource.controller = undefined;
      }
    });
}

export function useChildWindow(sessionId: string, active: boolean) {
  const context = useContext(WindowContext);
  if (!context) throw new Error("会话树缺少窗口读取上下文");
  const { cache, generation } = context;
  const resource = resourceFor(cache, sessionId);
  const subscribe = useCallback(
    (notify: () => void) => {
      resource.listeners.add(notify);
      return () => {
        resource.listeners.delete(notify);
      };
    },
    [resource],
  );
  const read = useCallback(() => resource.snapshot, [resource]);
  const snapshot = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (active) startWindow(resource, sessionId, generation);
  }, [resource, sessionId, active, generation]);
  return {
    ...snapshot,
    retry: () => {
      if (!active || resource.task) return;
      resource.generation = undefined;
      startWindow(resource, sessionId, generation);
    },
  };
}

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
  controller?: AbortController;
  task?: ScheduledRequest<SessionWindowDto | typeof STALE_SESSION_RESPONSE>;
}
type WindowCache = Map<string, Resource>;
const WindowContext = createContext<WindowCache | null>(null);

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

function stopWindows(cache: WindowCache) {
  for (const resource of cache.values()) {
    resource.controller?.abort();
    resource.task?.cancel();
    resource.controller = undefined;
    resource.task = undefined;
  }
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
  const cache = useMemo<WindowCache>(() => new Map(), [snapshot]);
  useEffect(() => {
    if (!active) stopWindows(cache);
    return () => stopWindows(cache);
  }, [active, cache]);
  return createElement(WindowContext.Provider, { value: cache }, children);
}

function startWindow(resource: Resource, sessionId: string) {
  if (resource.task || resource.snapshot.detail) return;
  const controller = new AbortController();
  const task = enqueueSessionView(
    sessionId,
    { view: "window" },
    {
      signal: controller.signal,
      isCurrent: () => !controller.signal.aborted,
      priority: 1,
    },
  );
  resource.controller = controller;
  resource.task = task;
  publish(resource, { detail: null, error: "" });
  void task.promise
    .then((value) => {
      if (!controller.signal.aborted && value !== STALE_SESSION_RESPONSE)
        publish(resource, { detail: value, error: "" });
    })
    .catch((reason: unknown) => {
      if (!controller.signal.aborted)
        publish(resource, {
          detail: null,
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
  const cache = useContext(WindowContext);
  if (!cache) throw new Error("会话树缺少窗口读取上下文");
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
    if (active) startWindow(resource, sessionId);
  }, [resource, sessionId, active]);
  return {
    ...snapshot,
    retry: () => {
      if (active) startWindow(resource, sessionId);
    },
  };
}

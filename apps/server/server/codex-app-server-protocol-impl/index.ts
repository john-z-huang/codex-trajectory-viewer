import type {
  ClientRequest,
  ClientNotification,
  ServerRequest,
  ServerNotification,
  RequestId,
} from "@codex-trajectory/codex-app-server-protocol";
import type { ClientResponses, ServerResponses } from "./responses.js";
export type * from "@codex-trajectory/codex-app-server-protocol";
export type { ClientResponses, ServerResponses };

type EqualMethods<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never]
  ? true
  : false;
type Exact<T extends true> = T;
export type ClientCoverage = Exact<
  EqualMethods<ClientRequest["method"], keyof ClientResponses>
>;
export type ServerCoverage = Exact<
  EqualMethods<ServerRequest["method"], keyof ServerResponses>
>;
export type Params<M extends ClientRequest["method"]> = Extract<
  ClientRequest,
  { method: M }
>["params"];
export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}
interface Handler {
  request: (request: ServerRequest) => void;
  notification: (notification: ServerNotification) => void;
}
interface Pending {
  resolve: (response: unknown) => void;
  reject: (error: unknown) => void;
}

// 直接收发官方协议消息。调用方提供传输、连接生命周期与服务端消息处理器。
export class CodexAppServerProtocolImpl {
  private pending = new Map<RequestId, Pending>();
  constructor(
    private send: (message: object) => void,
    private handlers: Handler,
  ) {}
  request<R extends ClientRequest>(
    request: R,
  ): Promise<ClientResponses[R["method"]]> {
    if (this.pending.has(request.id))
      return Promise.reject(new Error("Duplicate request ID"));
    return new Promise((resolve, reject) => {
      this.pending.set(request.id, {
        resolve: (value) => resolve(value as ClientResponses[R["method"]]),
        reject,
      });
      try {
        this.send(request);
      } catch (error) {
        this.pending.delete(request.id);
        reject(error);
      }
    });
  }
  notify(notification: ClientNotification) {
    this.send(notification);
  }
  respond<R extends ServerRequest>(
    request: R,
    result: ServerResponses[R["method"]],
  ) {
    this.send({ id: request.id, result });
  }
  reject(request: ServerRequest, error: RpcError) {
    this.send({ id: request.id, error });
  }
  receive(message: unknown) {
    if (!message || typeof message !== "object")
      throw new Error("Invalid RPC message");
    if ("method" in message) {
      if ("id" in message) this.handlers.request(message as ServerRequest);
      else this.handlers.notification(message as ServerNotification);
      return;
    }
    if (
      !("id" in message) ||
      (typeof message.id !== "number" && typeof message.id !== "string")
    )
      throw new Error("Invalid response ID");
    this.receiveResponse(message as { id: RequestId });
  }
  private receiveResponse(message: { id: RequestId }) {
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if ("error" in message) pending.reject(message.error);
    else if ("result" in message) pending.resolve(message.result);
    else pending.reject(new Error("Missing result"));
  }
  disconnect(reason: Error) {
    for (const p of this.pending.values()) p.reject(reason);
    this.pending.clear();
  }
}

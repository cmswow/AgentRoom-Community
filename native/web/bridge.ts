import { ProviderError } from "@/engine/providers/types";
type Packet = { id: string; error?: string; result?: unknown; chunk?: string };
type Host = {
  postMessage: (data: Record<string, unknown>) => void;
  addEventListener: (
    name: string,
    handler: (evt: MessageEvent<Packet>) => void,
  ) => void;
};
declare global {
  interface Window {
    AgentRoom?: { postMessage: (message: string) => void };
    chrome?: { webview?: Host };
    agentRoomReceive: (data: Packet) => void;
    agentRoomBack: () => boolean;
  }
}
type Pending = {
  ok: (result: unknown) => void;
  fail: (reason: Error) => void;
  push?: (chunk: string) => void;
};
const waiting = new Map<string, Pending>();
const desktop = window.chrome?.webview;
export const deviceName = desktop ? "Windows" : "Android";
window.agentRoomReceive = ({ id, result, error, chunk }) => {
  const entry = waiting.get(id);
  if (!entry) return;
  if (typeof chunk === "string") {
    entry.push?.(chunk);
    return;
  }
  if (error) entry.fail(new ProviderError(error));
  else entry.ok(result);
};
desktop?.addEventListener("message", (event) =>
  window.agentRoomReceive(event.data),
);
export function call<T = unknown>(
  op: string,
  params: Record<string, unknown> = {},
  signal?: AbortSignal,
  push?: (chunk: string) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = crypto.randomUUID();
    const clear = () => {
      clearTimeout(timer);
      waiting.delete(id);
      signal?.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      clear();
      if (op === "stream") void call("cancel", { target: id }).catch(() => {});
      reject(signal?.reason ?? new ProviderError("응답 시간이 초과됐어요."));
    };
    const timer = setTimeout(
      cancel,
      op === "stream" ? 245000 : op === "export" ? 300000 : 30000,
    );
    if (signal?.aborted) {
      clear();
      reject(signal.reason);
      return;
    }
    signal?.addEventListener("abort", cancel, { once: true });
    waiting.set(id, {
      ok(value) {
        clear();
        resolve(value as T);
      },
      fail(e) {
        clear();
        reject(e);
      },
      push,
    });
    try {
      const command = { ...params, id, op };
      if (desktop) desktop.postMessage(command);
      else if (window.AgentRoom)
        window.AgentRoom.postMessage(JSON.stringify(command));
      else throw new Error();
    } catch {
      clear();
      reject(new Error("기기 연결을 시작할 수 없어요."));
    }
  });
}
export function nativeStream(
  params: Record<string, unknown>,
  signal: AbortSignal,
) {
  const encoder = new TextEncoder();
  const cancel = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      call(
        "stream",
        params,
        AbortSignal.any([cancel.signal, signal]),
        (chunk) => c.enqueue(encoder.encode(chunk)),
      )
        .then(() => {
          if (!cancel.signal.aborted) c.close();
        })
        .catch((e) => {
          if (!cancel.signal.aborted) c.error(e);
        });
    },
    cancel() {
      cancel.abort();
    },
  });
  return Promise.resolve(
    new Response(stream, { headers: { "Content-Type": "text/event-stream" } }),
  );
}

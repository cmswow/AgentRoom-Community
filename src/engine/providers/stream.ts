import { ProviderError, type ProviderRequest } from "./types";

const invalidFrame = () =>
  new ProviderError("응답 스트림의 형식을 읽을 수 없어요.");
const maxFrameLength = 4 * 1024 * 1024;

// Treat CRLF as one terminator even if it spans two network chunks.
async function* frames(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let event = "";
  let lines: string[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      pending += decoder.decode(value, { stream: !done });
      const trailingCR = !done && pending.endsWith("\r");
      const input = trailingCR ? pending.slice(0, -1) : pending;
      const rows = (done ? input + "\n\n" : input).split(/\r\n|\r|\n/);
      pending = (rows.pop() ?? "") + (trailingCR ? "\r" : "");
      if (pending.length > maxFrameLength) throw invalidFrame();
      for (const line of rows) {
        signal.throwIfAborted();
        size += line.length + 1;
        if (size > maxFrameLength) throw invalidFrame();
        if (!line) {
          if (lines.length) yield { event, data: lines.join("\n") };
          lines = [];
          event = "";
          size = 0;
        } else if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          lines.push(line.slice(5).replace(/^ /, ""));
        }
      }
      if (done) break;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

function parseData(data: string): Record<string, unknown> {
  try {
    const result: unknown = JSON.parse(data);
    if (result && typeof result === "object" && !Array.isArray(result)) {
      return result as Record<string, unknown>;
    }
  } catch {
    // JSON errors can include raw upstream content.
  }
  throw invalidFrame();
}

function citation(raw: string): string | null {
  if (typeof raw !== "string" || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return "[" + url.hostname + "](<" + url.href + ">)";
}

export async function* streamResponse(
  request: ProviderRequest,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
  onTruncated?: () => void,
) {
  try {
    signal.throwIfAborted();
    const response = await transport(request.url, {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...request.headers,
      },
      body: JSON.stringify(request.body),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const hint = [401, 403].includes(response.status)
        ? "API 키와 접근 권한을 확인해 주세요."
        : response.status === 429
          ? "호출 한도나 잔액을 확인해 주세요."
          : [400, 404].includes(response.status)
            ? "모델 이름과 지원하는 옵션을 확인해 주세요."
            : "잠시 후 다시 시도해 주세요.";
      throw new ProviderError("API 오류 (" + response.status + ") · " + hint);
    }
    if (!response.body) throw invalidFrame();
    let hasText = false;
    let complete = false;
    let truncated = false;
    const links = new Set<string>();
    for await (const frame of frames(response.body, signal)) {
      const payload = frame.data.trim();
      if (!payload) continue;
      if (payload === "[DONE]") {
        complete = true;
        break;
      }
      const data = parseData(payload);
      const event = typeof data.type === "string" ? data.type : frame.event;
      if (
        data.error ||
        frame.event === "error" ||
        event === "error" ||
        event === "response.failed"
      ) {
        throw new ProviderError("제공자가 응답을 완료하지 못했어요.");
      }
      const part = request.decode(event, data);
      if (typeof part.text === "string" && part.text) {
        hasText ||= !!part.text.trim();
        yield part.text;
      }
      for (const url of part.links ?? []) {
        const link = citation(url);
        if (link && links.size < 20) links.add(link);
      }
      complete ||= Boolean(part.complete);
      truncated ||= Boolean(part.truncated);
    }
    signal.throwIfAborted();
    if (!hasText)
      throw new ProviderError(
        truncated
          ? "답변을 시작하기 전에 길이 제한에 걸렸어요. 질문을 나눠 다시 시도해 주세요."
          : "표시할 텍스트가 없는 응답이에요.",
      );
    if (!complete) throw new ProviderError("응답을 받는 도중 연결이 끊겼어요.");
    if (truncated) onTruncated?.();
    if (links.size) yield "\n\n**출처** · " + [...links].join(" · ");
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      "API 서버에 연결할 수 없어요. 네트워크와 주소를 확인해 주세요.",
    );
  }
}

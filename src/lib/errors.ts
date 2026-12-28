import { ZodError } from "zod";
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function fail(status: number, message: string): never {
  throw new HttpError(status, message);
}
export function requireValue<T>(
  value: T | undefined | null,
  message = "항목을 찾을 수 없어요.",
): T {
  if (value == null) fail(404, message);
  return value;
}
export const json = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export function respondError(e: unknown) {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof ZodError)
    return json(
      { error: "입력값을 확인하세요. " + e.issues[0].path.join(".") },
      400,
    );
  return json(
    { error: "요청을 처리하지 못했어요. 서버 설정과 연결을 확인하세요." },
    500,
  );
}
export async function readJson(
  req: Request,
  maxBytes = 300000,
): Promise<unknown> {
  if (
    !req.headers
      .get("content-type")
      ?.toLowerCase()
      .startsWith("application/json")
  )
    fail(415, "JSON 형식만 지원해요.");
  const reader = req.body?.getReader();
  if (!reader) fail(400, "본문이 비어 있어요.");
  const decoder = new TextDecoder();
  let size = 0,
    content = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel();
      fail(413, "요청 용량을 초과했어요.");
    }
    content += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(content + decoder.decode());
  } catch {
    fail(400, "잘못된 JSON 형식이에요.");
  }
}

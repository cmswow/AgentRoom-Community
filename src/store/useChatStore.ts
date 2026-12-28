import { apiFetch } from "@/lib/device";
import { create } from "zustand";
import type {
  Agent,
  Bootstrap,
  KeyProvider,
  Message,
  Room,
  StreamData,
} from "@/types/chat";
export type Modal = "new" | "settings" | "keys" | "mcp" | "agent" | "search";
export async function request<T = unknown>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await apiFetch("/api/" + path, {
    method,
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) location.assign("/login?error=login");
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "요청에 실패했어요.");
  return result;
}
export function merge(rows: Message[], incoming: Message[]) {
  const map = new Map(rows.map((m) => [m.id, m]));
  for (const m of incoming) map.set(m.id, m);
  return [...map.values()].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
}
type State = {
  data: Bootstrap | null;
  active: string;
  modal?: Modal;
  edit?: Agent;
  provider?: KeyProvider;
  drawer: "left" | "right" | null;
  draft: string;
  reply?: Message;
  busy: boolean;
  notice: string;
  error: string;
  load: (select?: string) => Promise<void>;
  open: (modal?: Modal, edit?: Agent, provider?: KeyProvider) => void;
  select: (id: string) => void;
  put: (...incoming: Message[]) => void;
  setRows: (id: string, rows: Message[]) => void;
  mutate: (
    path: string,
    method: string,
    body?: unknown,
    select?: boolean,
  ) => Promise<void>;
  send: (text: string, regenerate?: string) => Promise<void>;
  stop: () => void;
  toast: (message: string) => void;
};
let ctrl: AbortController | undefined;
let timer: ReturnType<typeof setTimeout>;
let version = 0;
export const useChat = create<State>((set, get) => ({
  data: null,
  active: "",
  drawer: null,
  draft: "",
  busy: false,
  notice: "",
  error: "",
  async load(select) {
    const current = ++version;
    try {
      const data = await request<Bootstrap>("bootstrap");
      if (current !== version) return;
      const chosen = select ?? get().active;
      const active = data.rooms.some((r) => r.id === chosen)
        ? chosen
        : data.rooms[0]?.id || "";
      const previous = get().data?.initialMessagesByRoom[active];
      if (previous && get().busy) data.initialMessagesByRoom[active] = previous;
      else if (
        previous &&
        previous.length > 50 &&
        data.initialMessagesByRoom[active]?.length === 50
      ) {
        const recent = data.initialMessagesByRoom[active];
        if (previous.some((m) => m.id === recent[0].id))
          data.initialMessagesByRoom[active] = merge(previous, recent);
      }
      set({
        data,
        active,
        error: "",
        ...(active !== get().active ? { draft: "", reply: undefined } : {}),
      });
    } catch (e) {
      set({ error: err(e) });
      if (get().data) get().toast(err(e));
    }
  },
  open(modal, edit, provider) {
    set({ modal, edit, provider, drawer: null });
  },
  select(active) {
    set({ active, drawer: null, draft: "", reply: undefined });
  },
  setRows(id, rows) {
    const data = get().data;
    if (data)
      set({
        data: {
          ...data,
          initialMessagesByRoom: { ...data.initialMessagesByRoom, [id]: rows },
        },
      });
  },
  put(...items) {
    const id = items[0]?.room_id;
    if (id)
      get().setRows(
        id,
        merge(get().data?.initialMessagesByRoom[id] || [], items),
      );
  },
  async mutate(path, method, body, select) {
    const response = await request<{ id?: string }>(path, method, body);
    await get().load(select ? response.id : undefined);
  },
  toast(notice) {
    clearTimeout(timer);
    set({ notice });
    timer = setTimeout(() => set({ notice: "" }), 3600);
  },
  stop() {
    ctrl?.abort();
  },
  async send(text, regen) {
    const { busy, active, reply } = get();
    const content = text.trim();
    if (busy || !active || (!content && !regen)) return;
    set({ busy: true });
    ctrl = new AbortController();
    const signal = ctrl.signal;
    let initialized = false,
      done = false;
    try {
      const res = await apiFetch(
        "/api/chat/" + (regen ? "regenerate" : "send"),
        {
          method: "POST",
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            regen
              ? { messageId: regen }
              : { roomId: active, content, replyToMessageId: reply?.id },
          ),
        },
      );
      if (res.status === 401) location.assign("/login?error=login");
      if (!res.ok || !res.body)
        throw new Error((await res.json()).error || "전송에 실패했어요.");
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += chunk.value;
        const frames = buffer.split("\n\n");
        buffer = frames.pop()!;
        for (const frame of frames) {
          const [label, line] = frame.split("\n");
          const type = label.slice(7) as keyof StreamData;
          const data = JSON.parse(line.slice(6));
          if (type === "init") {
            initialized = true;
            if (data.skippedHandles?.length)
              get().toast(
                data.skippedHandles.map((h: string) => "@" + h).join(", ") +
                  " · 미연결로 이번 답변에서 제외했어요.",
              );
            if (!regen) set({ draft: "", reply: undefined });
            get().put(
              ...(data.userMessage ? [data.userMessage] : []),
              ...data.agentMessages,
            );
          } else if (type === "delta") {
            const rows = get().data!.initialMessagesByRoom[active];
            get().setRows(
              active,
              rows.map((m) =>
                m.id === data.messageId
                  ? { ...m, content: m.content + data.delta }
                  : m,
              ),
            );
          } else if (
            type === "assistant_done" ||
            type === "assistant_error" ||
            type === "assistant_queued"
          )
            get().put(data.message);
          else if (type === "error") throw new Error(data.message);
          else if (type === "done") done = true;
        }
      }
      if (!done) throw new Error("응답 연결이 끊겼어요.");
    } catch (e) {
      if (signal.aborted) {
        const rows = get().data!.initialMessagesByRoom[active];
        get().setRows(
          active,
          rows.map((m) =>
            m.status === "streaming" ? { ...m, status: "aborted" } : m,
          ),
        );
        get().toast("생성을 중지했어요.");
      } else {
        get().toast(err(e));
        if (!initialized && err(e).includes("API 키")) {
          const agent = get().data?.agents.find((a) =>
            err(e).startsWith("@" + a.handle + " "),
          );
          get().open(
            "keys",
            undefined,
            agent?.provider_type as KeyProvider | undefined,
          );
        }
      }
      if (initialized || signal.aborted)
        setTimeout(() => {
          if (!get().busy) void get().load();
        }, 600);
    } finally {
      set({ busy: false });
      ctrl = undefined;
    }
  },
}));
export const err = (e: unknown) =>
  e instanceof Error ? e.message : "오류가 발생했어요.";
export const ui = useChat.setState;
export function members(room: Room, agents: Agent[]) {
  return room.participant_ids
    .map((id) => agents.find((a) => a.id === id))
    .filter((a): a is Agent => !!a);
}
export function providerState(agent: Agent, data: Bootstrap) {
  const key = data.credentialsSummary.find(
    (k) => k.provider === agent.provider_type,
  );
  return !key
    ? "MCP"
    : key.hasDbKey || key.hasEnvKey
      ? "API"
      : data.user.demo
        ? "데모"
        : "미연결";
}

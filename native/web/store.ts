import { chat } from "@/engine/orchestrator";
import { builtIn, models } from "@/constants/defaults";
import { fail, json, requireValue, respondError } from "@/lib/errors";
import type { Database } from "@/lib/database";
import {
  keyProviders,
  type Agent,
  type Message,
  type Room,
  type Settings,
  type Bootstrap,
  type KeyProvider,
} from "@/types/chat";
import { resolveAdapter, ProviderError } from "./adapter";
import { call, deviceName } from "./bridge";
type State = {
  agents: Agent[];
  rooms: Room[];
  settings: Settings;
  messages: Message[];
};
type KeyInfo = Partial<Record<KeyProvider, string>>;
const uid = "80000000-0000-4000-8000-000000000002";
const now = () => new Date().toISOString();
const available = keyProviders.filter((p) => p !== "openai-compatible");
function room(
  name: string,
  participant_ids: string[],
  response_mode: Room["response_mode"],
): Room {
  return {
    id: crypto.randomUUID(),
    user_id: uid,
    name,
    participant_ids,
    response_mode,
    created_at: now(),
    updated_at: now(),
    type: participant_ids.length === 1 ? "direct" : "group",
    last_responder_id: null,
    unmentioned_policy: "all",
  };
}
function defaults(): State {
  const agents = [0, 1, 2].map((i) => builtIn(i, uid));
  const ids = agents.map((a) => a.id);
  return {
    agents,
    rooms: [
      room("3대 에이전트 단톡방", ids, "parallel"),
      room("에이전트 합동 토론방", ids, "sequential"),
    ],
    settings: {
      user_id: uid,
      theme: "system",
      max_context_messages: 20,
      mcp_token_prefix: null,
      initialized_at: now(),
      updated_at: now(),
    },
    messages: [],
  };
}
let db: State;
let keys: KeyInfo = {};
let initialized: Promise<void> | undefined;
let writes = Promise.resolve();
async function save() {
  const value = JSON.stringify(db);
  const result = writes.then(() => call<boolean>("save", { value }));
  writes = result.then(
    () => {},
    () => {},
  );
  if (!(await result)) fail(500, "기기에 저장할 수 없어요.");
}
async function load() {
  const stored = await call<string | null>("load");
  db = stored ? (JSON.parse(stored) as State) : defaults();
  keys = await call<KeyInfo>("keys");
  let dirty = !stored;
  for (const m of db.messages) {
    if (m.status === "streaming") {
      m.status = "aborted";
      dirty = true;
    }
  }
  if (dirty) await save();
}
function recent(roomId: string, limit = 50, before?: string, doneOnly = false) {
  return db.messages
    .filter(
      (m) =>
        m.room_id === roomId &&
        (!before || m.created_at < before) &&
        (!doneOnly || m.status === "done"),
    )
    .slice(-limit);
}
const matches = (row: object, query: Record<string, string>) =>
  Object.entries(query).every(([k, v]) => row[k as keyof typeof row] === v);
const localChat = {
  uid,
  rooms: async () => db.rooms,
  recent,
  list: async (table: string) => {
    if (table === "agents") return db.agents;
    if (table === "provider_credentials")
      return Object.keys(keys).map((provider) => ({ provider }));
    throw new Error("Unsupported list");
  },
  one: async (table: string, query: Record<string, string> = {}) => {
    if (table === "owner_settings") return db.settings;
    if (table === "messages") return db.messages.find((m) => matches(m, query));
    throw new Error("Unsupported lookup");
  },
  insert: async (table: string, rows: Message[]) => {
    if (table !== "messages") throw new Error();
    db.messages.push(...rows);
    await save();
  },
  update: async (
    table: string,
    query: Record<string, string>,
    changes: Partial<Room> | Partial<Message>,
  ) => {
    const rows = table === "chat_rooms" ? db.rooms : db.messages;
    const record = requireValue(rows.find((r) => matches(r, query)));
    Object.assign(record, changes);
    await save();
    return record;
  },
};
// Use the same orchestrator as the server. This adapter only supplies its storage operations.
function bootstrap(): Bootstrap {
  return {
    user: {
      id: uid,
      email: deviceName + " · 이 기기",
      local: true,
      device: deviceName,
    },
    settings: db.settings,
    agents: db.agents,
    rooms: db.rooms,
    credentialsSummary: available.map((provider) => ({
      provider,
      hasEnvKey: false,
      hasDbKey: !!keys[provider],
      apiKeyLast4: keys[provider] || null,
      customBaseUrl: null,
    })),
    initialMessagesByRoom: Object.fromEntries(
      db.rooms.map((r) => [r.id, recent(r.id)]),
    ),
  };
}
function verifyAgent(a: Agent, id?: string) {
  if (!available.includes(a.provider_type as (typeof available)[number]))
    fail(400, "지원하지 않는 제공사예요.");
  if (!a.name?.trim() || !a.role?.trim() || !a.model?.trim())
    fail(400, "이름과 역할, 모델 ID를 입력하세요.");
  if (!/^[\p{L}\p{N}_-]{1,24}$/u.test(a.handle) || a.handle === "전체")
    fail(400, "사용할 수 없는 핸들이에요.");
  if (db.agents.some((other) => other.handle === a.handle && other.id !== id))
    fail(409, "이미 사용 중인 핸들이에요.");
}
type Params = Partial<Agent> & {
  provider?: KeyProvider;
  apiKey?: string;
  participant_ids?: string[];
  agentId?: string;
  response_mode?: Room["response_mode"];
  unmentioned_policy?: Room["unmentioned_policy"];
  theme?: Settings["theme"];
  max_context_messages?: number;
};
async function action(path: string, opts: RequestInit) {
  await (initialized ??= load().catch((e) => {
    initialized = undefined;
    throw e;
  }));
  const url = new URL(path, location.href);
  const [group, id, sub] = url.pathname.slice(5).split("/");
  const method = opts.method || "GET";
  const input: Params = opts.body ? JSON.parse(String(opts.body)) : {};
  const { apiKey, provider, ...fields } = input;
  if (group === "bootstrap") return json(bootstrap());
  if (group === "chat") {
    return chat(
      localChat as unknown as Database,
      input,
      id === "regenerate",
      opts.signal ?? new AbortController().signal,
    );
  }
  if (group === "settings") {
    if (!id) {
      if (input.theme) db.settings.theme = input.theme;
      if (input.max_context_messages)
        db.settings.max_context_messages = Math.max(
          4,
          Math.min(50, input.max_context_messages),
        );
      db.settings.updated_at = now();
      await save();
      return json(db.settings);
    }
    if (!provider || !available.some((p) => p === provider))
      fail(400, "제공사를 확인하세요.");
    if (apiKey && !/^[!-~]{8,4096}$/.test(apiKey))
      fail(400, "API 키를 확인하세요.");
    if (id === "test") {
      const start = Date.now();
      try {
        const a = {
          ...builtIn(0, uid),
          provider_type: provider,
          model: input.model || models[provider],
        };
        const adapter = resolveAdapter(
          a,
          keys[provider] ? { provider } : undefined,
          { apiKey },
        );
        let result = "";
        for await (const part of adapter.stream(
          {
            system: "Reply with OK only.",
            messages: [{ role: "user", content: "OK" }],
          },
          AbortSignal.timeout(30000),
        ))
          result += part;
        if (!result.trim()) throw new Error();
        return json({
          ok: true,
          latencyMs: Date.now() - start,
          message: "모델이 응답했어요.",
        });
      } catch (e) {
        return json({
          ok: false,
          latencyMs: Date.now() - start,
          message:
            e instanceof ProviderError
              ? e.message
              : "연결에 실패했어요. 네트워크와 모델을 확인하세요.",
        });
      }
    }
    if (id === "credentials") {
      if (method === "DELETE") await call("deleteKey", { provider });
      else if (apiKey) await call("putKey", { provider, apiKey });
      else fail(400, "API 키를 입력하세요.");
      keys = await call<KeyInfo>("keys");
      return json({ ok: true });
    }
  }
  if (group === "rooms") {
    if (!id && method === "POST") {
      const ids = input.participant_ids || [];
      if (!input.name?.trim() || !ids.length)
        fail(400, "방 이름과 참여자를 선택하세요.");
      const created = room(
        input.name.trim(),
        ids,
        input.response_mode || "parallel",
      );
      db.rooms.push(created);
      await save();
      return json(created);
    }
    const r = requireValue(db.rooms.find((r) => r.id === id));
    if (sub === "messages") {
      if (method === "GET")
        return json(
          recent(
            id,
            Number(url.searchParams.get("limit")) || 50,
            url.searchParams.get("before") || undefined,
          ),
        );
      if (method === "DELETE") {
        db.messages = db.messages.filter((m) => m.room_id !== id);
        r.last_responder_id = null;
      }
    } else if (sub === "participants") {
      const aid = requireValue(input.agentId);
      if (!db.agents.some((a) => a.id === aid))
        fail(404, "에이전트를 확인하세요.");
      const ids = new Set(r.participant_ids);
      if (method === "POST") ids.add(aid);
      else ids.delete(aid);
      if (!ids.size) fail(400, "최소 한 명이 필요해요.");
      r.participant_ids = [...ids];
      r.type = ids.size === 1 ? "direct" : "group";
      if (r.last_responder_id && !ids.has(r.last_responder_id))
        r.last_responder_id = null;
    } else if (method === "DELETE") {
      db.rooms = db.rooms.filter((a) => a.id !== id);
      db.messages = db.messages.filter((m) => m.room_id !== id);
    } else {
      if (input.name?.trim()) r.name = input.name.trim();
      if (input.response_mode) r.response_mode = input.response_mode;
      if (input.unmentioned_policy)
        r.unmentioned_policy = input.unmentioned_policy;
    }
    r.updated_at = now();
    await save();
    return json(r);
  }
  if (group === "agents") {
    const a = id ? requireValue(db.agents.find((a) => a.id === id)) : undefined;
    if (method === "DELETE" && a) {
      if (
        a.is_built_in ||
        db.rooms.some(
          (r) =>
            r.participant_ids.includes(a.id) && r.participant_ids.length === 1,
        )
      )
        fail(409, "기본 에이전트나 단독 참여자는 삭제할 수 없어요.");
      db.agents = db.agents.filter((b) => b.id !== a.id);
      for (const r of db.rooms) {
        if (!r.participant_ids.includes(a.id)) continue;
        r.participant_ids = r.participant_ids.filter((i) => i !== a.id);
        r.type = r.participant_ids.length === 1 ? "direct" : "group";
        if (r.last_responder_id === a.id) r.last_responder_id = null;
        r.updated_at = now();
      }
      await save();
      return json({ ok: true });
    }
    const next = {
      ...builtIn(0, uid),
      is_built_in: false,
      ...a,
      ...fields,
      updated_at: now(),
    };
    verifyAgent(next, id);
    if (a) Object.assign(a, next);
    else db.agents.push(next);
    await save();
    return json(next);
  }
  fail(404, "이 기기에서는 사용할 수 없는 기능이에요.");
}
export async function deviceRequest(path: string, opts: RequestInit) {
  try {
    return await action(path, opts);
  } catch (e) {
    if (e instanceof ProviderError) return json({ error: e.message }, 400);
    return respondError(e);
  }
}

import type { Entry } from "./PairMessages";

type AI = Entry["targets"][number];
export type Status = "idle" | "invited" | "claimed" | "connected";
export type Slot = {
  agent: AI;
  status: Status;
  lastSeen: string | null;
  expiresAt: string | null;
};
export type Room = {
  agents: Slot[];
  phone: boolean;
  phoneStatus: Status;
  messages: Entry[];
  cursor?: number;
};
export type Info = { online: boolean; origin: string };
type WireRoom = Room & { after?: number; pending?: Record<string, AI[]> };
export type SyncResult = Info & { room?: WireRoom };

const idleMs = 30_000;
const invalidSync = () => new Error("대화를 다시 동기화하고 있어요.");
const isAgent = (value: unknown) =>
  value === "dot" || value === "gemini" || value === "muse";
const isList = (value: unknown) =>
  Array.isArray(value) && value.length <= 3 && value.every(isAgent);
const isStatus = (value: unknown) =>
  value === "idle" ||
  value === "invited" ||
  value === "claimed" ||
  value === "connected";

// Public installations may point to an unrelated HTTPS server. Reject malformed
// rows before rendering so the user can still reach the disconnect action.
function validRoom(data: WireRoom) {
  return (
    Array.isArray(data?.agents) &&
    data.agents.length <= 3 &&
    data.agents.every(
      (s) =>
        isAgent(s?.agent) &&
        isStatus(s.status) &&
        (s.lastSeen == null || typeof s.lastSeen === "string") &&
        (s.expiresAt == null || typeof s.expiresAt === "string"),
    ) &&
    typeof data.phone === "boolean" &&
    isStatus(data.phoneStatus) &&
    (data.cursor === undefined ||
      (Number.isSafeInteger(data.cursor) && data.cursor >= 0)) &&
    Array.isArray(data.messages) &&
    data.messages.length <= 150 &&
    data.messages.every(
      (m) =>
        typeof m?.id === "string" &&
        (m.from === "me" || isAgent(m.from)) &&
        typeof m.text === "string" &&
        typeof m.at === "string" &&
        (m.replyTo == null || typeof m.replyTo === "string") &&
        isList(m.targets) &&
        isList(m.pending),
    )
  );
}

// Keep exactly the same trailing display window as the relay. No history is
// saved or removed here. A legacy server always returns a complete snapshot.
export function mergeRoom(previous: Room | undefined, data: WireRoom): Room {
  if (!validRoom(data)) throw invalidSync();
  if (data.after === undefined) return data;
  const { after, cursor, pending, agents, phone, phoneStatus } = data;
  if (
    !previous ||
    after !== previous.cursor ||
    !after ||
    !pending ||
    typeof pending !== "object" ||
    Array.isArray(pending) ||
    !Object.values(pending).every(isList) ||
    !Number.isSafeInteger(cursor) ||
    cursor! < after ||
    (cursor === after) !== (data.messages.length === 0)
  )
    throw invalidSync();

  const old = previous.messages;
  let messages = old;
  for (let i = 0; i < old.length; i++) {
    const message = old[i];
    if (message.from !== "me") continue;
    const next = Object.hasOwn(pending, message.id) ? pending[message.id] : [];
    if (
      message.pending.length === next.length &&
      message.pending.every((agent, j) => agent === next[j])
    )
      continue;
    if (messages === old) messages = old.slice();
    messages[i] = { ...message, pending: next };
  }
  if (data.messages.length) {
    messages = messages.concat(data.messages).slice(-150);
    let size = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if ((size += messages[i].text.length) > 280_000) {
        messages = messages.slice(i + 1);
        break;
      }
    }
  }
  return { cursor, agents, phone, phoneStatus, messages };
}

// A heartbeat changes lastSeen, but should not keep a quiet room in fast mode.
function active(prev: Room | undefined, next: Room) {
  return (
    !prev ||
    next.phoneStatus !== prev.phoneStatus ||
    next.phoneStatus === "invited" ||
    next.agents.some(
      (s, i) =>
        s.status === "invited" ||
        s.status === "claimed" ||
        s.status !== prev.agents[i]?.status,
    ) ||
    next.messages.at(-1)?.id !== prev.messages.at(-1)?.id ||
    next.messages.some((message) => message.pending.length > 0)
  );
}

// Own one timer per mounted room. A mutation supersedes any older read;
// a late response must not restore a cleared room or a logged-out phone.
export function createRoomSync(
  fastMs: number,
  read: (after: number) => Promise<SyncResult>,
  update: (info: Info, room: Room | undefined) => void,
  fail: (error: unknown) => void,
) {
  let current: Room | undefined;
  let next: ReturnType<typeof setTimeout> | undefined;
  let generation = 0,
    quiet = 0,
    failures = 0;
  let paused = false,
    stopped = false,
    reading = false;
  function schedule(delay: number) {
    clearTimeout(next);
    if (!stopped && !paused && !document.hidden)
      next = setTimeout(refresh, delay);
  }
  async function refresh() {
    if (stopped || paused || reading || document.hidden) return;
    clearTimeout(next);
    reading = true;
    const id = generation;
    try {
      const result = await read(current?.cursor ?? 0);
      if (id !== generation) return;
      const room = result.online ? mergeRoom(current, result.room!) : undefined;
      quiet = room && active(current, room) ? 0 : quiet + 1;
      failures = 0;
      current = room;
      update({ online: result.online, origin: result.origin }, room);
      schedule(!room || quiet >= 2 ? idleMs : fastMs);
    } catch (error) {
      if (id !== generation) return;
      // Retry with a fresh snapshot. Keep the visible history on transient errors.
      current = undefined;
      fail(error);
      schedule(Math.min(idleMs, fastMs * 2 ** Math.min(failures++, 3)));
    } finally {
      if (id === generation) reading = false;
    }
  }
  function wake() {
    clearTimeout(next);
    if (!document.hidden) {
      quiet = 0;
      void refresh();
    }
  }
  function pause() {
    generation++;
    paused = true;
    reading = false;
    clearTimeout(next);
  }
  return {
    start() {
      document.addEventListener("visibilitychange", wake);
      window.addEventListener("online", wake);
      void refresh();
    },
    refresh,
    pause,
    resume(success: boolean, reset: boolean) {
      paused = false;
      quiet = 0;
      if (reset) current = undefined;
      if (success) return refresh();
      schedule(fastMs);
    },
    stop() {
      stopped = true;
      pause();
      current = undefined;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    },
  };
}

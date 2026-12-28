import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRoomSync,
  mergeRoom,
  type Room,
  type SyncResult,
} from "../native/web/roomSync";

const entry = (i: number, size = 10): Room["messages"][number] => ({
  id: String(i),
  from: "me",
  targets: ["dot"],
  text: "글".repeat(size),
  pending: [],
  at: "2026-12-01T00:00:00Z",
});
function state(n: number): Room {
  return {
    cursor: n,
    messages: Array.from({ length: n }, (_, i) => entry(i + 1)),
    phone: true,
    phoneStatus: "connected",
    agents: [
      { agent: "dot", status: "connected", lastSeen: null, expiresAt: null },
    ],
  };
}
const result = (room: SyncResult["room"]): SyncResult => ({
  online: true,
  origin: "https://test.invalid",
  room,
});
function delta(after: number) {
  return { ...state(0), after, cursor: after, pending: {} };
}

describe("Community room display window", () => {
  it("keeps row references on idle and updates the queue even if there is no new message", () => {
    const old = state(3);
    old.messages[1].pending = ["dot"];
    const noChange = mergeRoom(old, { ...delta(3), pending: { "2": ["dot"] } });
    expect(noChange.messages).toBe(old.messages);
    const done = mergeRoom(noChange, delta(3));
    expect(done.messages[0]).toBe(old.messages[0]);
    expect(done.messages[1].pending).toEqual([]);
    expect(old.messages[1].pending).toEqual(["dot"]);
    expect(done.messages[2]).toBe(old.messages[2]);
  });
  it("keeps only the newest 150 or 280000 UTF-16 units across multiple deltas", () => {
    const old = state(150);
    const withNew = mergeRoom(old, {
      ...delta(150),
      cursor: 153,
      messages: [entry(153)],
    });
    expect(withNew.messages).toHaveLength(150);
    expect(withNew.messages[0].id).toBe("2");
    expect(withNew.messages[149].id).toBe("153");
    const long = state(23);
    long.messages = long.messages.map((m) => ({
      ...m,
      text: "🌱".repeat(6000),
    }));
    const full = mergeRoom(long, {
      ...delta(23),
      cursor: 24,
      messages: [entry(24, 4000)],
    });
    expect(full.messages).toHaveLength(24);
    const clipped = mergeRoom(full, {
      ...delta(24),
      cursor: 25,
      messages: [entry(25, 1000)],
    });
    expect(clipped.messages[0].id).toBe("2");
    expect(clipped.messages.at(-1)?.id).toBe("25");
  });
  it("accepts a full reset or legacy response but never appends to the wrong cursor", () => {
    const old = state(2),
      legacy = state(1);
    delete legacy.cursor;
    expect(mergeRoom(old, state(0)).messages).toEqual([]);
    expect(mergeRoom(old, legacy)).toBe(legacy);
    expect(() => mergeRoom(old, delta(1))).toThrow();
    expect(() => mergeRoom(undefined, delta(2))).toThrow();
    expect(() => mergeRoom(old, { ...delta(2), cursor: 3 })).toThrow();
    expect(() =>
      mergeRoom(old, { ...delta(2), messages: [entry(3)] }),
    ).toThrow();
  });
});

describe.each([4400, 5200])("sync timer, fast %ims", (fast) => {
  let doc: EventTarget & { hidden: boolean };
  let win: EventTarget;
  beforeEach(() => {
    vi.useFakeTimers();
    doc = Object.assign(new EventTarget(), { hidden: false });
    win = new EventTarget();
    vi.stubGlobal("document", doc);
    vi.stubGlobal("window", win);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const tick = async (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  it("backs off despite AI heartbeats and pauses while hidden, resuming immediately", async () => {
    const read = vi.fn(async (after: number) => {
      const r = after ? delta(after) : state(1);
      r.agents[0].lastSeen = new Date().toISOString();
      return result(r);
    });
    const loop = createRoomSync(fast, read, vi.fn(), vi.fn());
    loop.start();
    await tick(fast * 2);
    expect(read.mock.calls).toEqual([[0], [1], [1]]);
    await tick(29999);
    expect(read).toHaveBeenCalledTimes(3);
    await tick(1);
    expect(read).toHaveBeenCalledTimes(4);
    await tick(3600_000);
    expect(read).toHaveBeenCalledTimes(124);
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    await tick(3600_000);
    expect(read).toHaveBeenCalledTimes(124);
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    await tick();
    expect(read).toHaveBeenCalledTimes(125);
    loop.stop();
    win.dispatchEvent(new Event("online"));
    await tick(60_000);
    expect(read).toHaveBeenCalledTimes(125);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["pending", "invited", "claimed", "phone"])(
    "stays fast during %s",
    async (kind) => {
      const active = state(1);
      if (kind === "pending") active.messages[0].pending = ["dot"];
      else if (kind === "phone") active.phoneStatus = "invited";
      else active.agents[0].status = kind as "claimed" | "invited";
      const read = vi.fn(async () => result(active));
      const loop = createRoomSync(fast, read, vi.fn(), vi.fn());
      loop.start();
      await tick(fast * 8);
      expect(read).toHaveBeenCalledTimes(9);
      loop.stop();
    },
  );
  it("ignores a slow pre-mutation response and coalesces overlapping wake events", async () => {
    let resolveOld!: (r: SyncResult) => void;
    const slow = new Promise<SyncResult>((resolve) => {
      resolveOld = resolve;
    });
    const update = vi.fn(),
      read = vi
        .fn(async (_after: number) => result(state(0)))
        .mockReturnValueOnce(slow);
    const loop = createRoomSync(fast, read, update, vi.fn());
    loop.start();
    win.dispatchEvent(new Event("online"));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(read).toHaveBeenCalledTimes(1);
    loop.pause();
    await tick(40_000);
    await loop.resume(true, true);
    resolveOld(result(state(10)));
    await tick();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1].messages).toEqual([]);
    expect(vi.getTimerCount()).toBe(1);
    loop.stop();
  });
  it("recovers after errors with a full snapshot and resets after a new login", async () => {
    const fail = vi.fn(),
      update = vi.fn();
    const read = vi
      .fn(async (_after: number) => result(state(3)))
      .mockResolvedValueOnce(result(state(2)))
      .mockRejectedValueOnce(Error("offline"));
    const loop = createRoomSync(fast, read, update, fail);
    loop.start();
    await tick(fast);
    expect(fail).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledOnce();
    win.dispatchEvent(new Event("online"));
    await tick();
    expect(read.mock.calls).toEqual([[0], [2], [0]]);
    loop.pause();
    await loop.resume(true, true);
    expect(read.mock.calls.at(-1)).toEqual([0]);
    loop.stop();
  });
});

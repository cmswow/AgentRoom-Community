// Exercise the relay directly with synthetic identities and an in-memory D1 stand-in.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../relay/worker.mjs";

const db = new DatabaseSync(":memory:");
db.exec("PRAGMA temp_store=MEMORY");
db.exec(
  readFileSync(
    new URL("../relay/drizzle/0000_init.sql", import.meta.url),
    "utf8",
  ),
);

// Counts result rows delivered to the worker, not physical reads or billed units.
let resultRows = 0;
function prepare(sql, args = []) {
  function execute() {
    const results = db.prepare(sql).all(...args);
    resultRows += results.length;
    const meta = db
      .prepare(
        "SELECT changes() AS changes, last_insert_rowid() AS last_row_id",
      )
      .get();
    return { success: true, results, meta };
  }
  return {
    execute,
    bind: (...values) => prepare(sql, values),
    async first(column) {
      const row = execute().results[0];
      return (column === undefined ? row : row?.[column]) ?? null;
    },
    async run() {
      return execute();
    },
    async all() {
      return execute();
    },
  };
}
const DB = {
  prepare,
  async batch(queries) {
    db.exec("BEGIN");
    try {
      const rows = queries.map((q) => q.execute());
      db.exec("COMMIT");
      return rows;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};
const owner = randomBytes(32).toString("hex");
const env = {
  DB,
  OWNER_HASH: createHash("sha256").update(owner).digest("hex"),
};

async function post(path, token, body, expected = 200) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const request = new Request("https://agentroom.invalid" + path, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const result = await worker.fetch(request, env);
  assert.equal(result.status, expected, path + " " + (body.action ?? ""));
  const data = await result.json();
  if (expected !== 200) {
    assert.equal(typeof data.error, "string");
    assert.ok(!("messages" in data || "pending" in data || "cursor" in data));
  }
  return data;
}
const manage = (action, fields = {}) =>
  post("/owner", owner, { action, ...fields });
const state = (after, token = owner) =>
  post("/owner", token, { action: "state", after });
const latest = () =>
  db.prepare("SELECT COALESCE(MAX(seq),0) AS seq FROM messages").get().seq;
const bytes = (data) => Buffer.byteLength(JSON.stringify(data));
const ids = (room) => room.messages.map((m) => m.id);
async function pair(agent) {
  const { code } = await manage("invite", { agent });
  const { token, pending } = await post("/pair", null, { agent, code });
  if (agent !== "phone") {
    await post("/reply", token, { replyTo: pending[0].id, text: "ready" });
  }
  return token;
}
async function ask(text, targets = ["muse"]) {
  const clientId = randomUUID();
  await manage("send", { clientId, text, targets });
  return clientId;
}
async function exchange(token, text, answer) {
  const replyTo = await ask(text);
  await post("/reply", token, { replyTo, text: answer });
  return replyTo;
}
function checkDelta(room, after) {
  assert.equal(room.after, after);
  assert.equal(room.cursor, latest());
  assert.deepEqual(room.agents.map((a) => a.agent).sort(), [
    "dot",
    "gemini",
    "muse",
  ]);
  assert.equal(room.phone, room.phoneStatus === "connected");
  assert.equal(typeof room.phoneStatus, "string");
  assert.ok(room.pending && !Array.isArray(room.pending));
}
function checkSnapshot(room) {
  assert.ok(!("after" in room));
  assert.equal(room.cursor, latest());
}

async function checkSync() {
  const empty = await state(0);
  checkSnapshot(empty);
  assert.equal(empty.cursor, 0);
  assert.deepEqual(empty.messages, []);

  const muse = await pair("muse");
  await pair("gemini");
  const initial = await state(0);
  checkSnapshot(initial);
  assert.equal(initial.messages.length, 2);
  const phone = await pair("phone");
  const connected = await state(initial.cursor, phone);
  checkDelta(connected, initial.cursor);
  assert.equal(connected.phoneStatus, "connected");
  assert.deepEqual(connected.messages, []);

  const proposed = await manage("invite", { agent: "dot" });
  const invited = await state(initial.cursor);
  checkDelta(invited, initial.cursor);
  const dot = invited.agents.find((a) => a.agent === "dot");
  assert.equal(dot.status, "invited");
  assert.equal(dot.expiresAt, proposed.expiresAt);
  db.exec("UPDATE peers SET expires=1 WHERE agent='dot'");
  const expired = await state(initial.cursor);
  checkDelta(expired, initial.cursor);
  assert.equal(expired.agents.find((a) => a.agent === "dot").status, "idle");
  assert.deepEqual(expired.messages, []);

  const question = await ask("질문", ["muse", "gemini"]);
  const sent = await state(initial.cursor, phone);
  checkDelta(sent, initial.cursor);
  assert.deepEqual(ids(sent), [question]);
  const [message] = sent.messages;
  assert.equal(message.from, "me");
  assert.equal(message.text, "질문");
  assert.deepEqual(message.targets, ["muse", "gemini"]);
  assert.deepEqual([...message.pending].sort(), ["gemini", "muse"]);
  assert.deepEqual(sent.pending, { [question]: message.pending });
  const legacy = await state();
  assert.ok(!("after" in legacy));
  assert.deepEqual(legacy.messages, [...initial.messages, message]);
  assert.deepEqual(legacy, await state(undefined, phone));

  // Revoking one recipient changes the queue without appending a message.
  await manage("revoke", { agent: "gemini" });
  const changed = await state(sent.cursor);
  checkDelta(changed, sent.cursor);
  assert.equal(changed.cursor, sent.cursor);
  assert.deepEqual(changed.messages, []);
  assert.deepEqual(changed.pending, { [question]: ["muse"] });
  assert.equal(changed.agents.find((a) => a.agent === "gemini").status, "idle");
  assert.deepEqual((await state()).messages.at(-1).pending, ["muse"]);

  db.exec("UPDATE peers SET seen=1 WHERE agent='muse'");
  const seen = await state(sent.cursor);
  checkDelta(seen, sent.cursor);
  assert.equal(
    seen.agents.find((a) => a.agent === "muse").lastSeen,
    new Date(1).toISOString(),
  );
  await post("/reply", muse, { replyTo: question, text: "답장" });
  const answer = await state(sent.cursor, phone);
  checkDelta(answer, sent.cursor);
  assert.deepEqual(answer.pending, {});
  assert.equal(answer.messages.length, 1);
  assert.equal(answer.messages[0].replyTo, question);
  assert.equal(answer.messages[0].from, "muse");
  assert.equal(answer.messages[0].text, "답장");
  assert.deepEqual(answer.messages[0].targets, []);
  assert.deepEqual((await state()).messages.at(-1), answer.messages[0]);

  const query = { action: "state", after: answer.cursor };
  for (const after of ["0", -1, 1.5, null, {}, Number.MAX_SAFE_INTEGER + 1])
    await post("/owner", owner, { action: "state", after }, 400);
  await post("/owner", null, query, 401);
  await post("/owner", muse, query, 403);
  await post("/owner", phone, { action: "clear" }, 403);
  await manage("revoke", { agent: "phone" });
  await post("/owner", phone, query, 401);
  const detached = await state(answer.cursor);
  checkDelta(detached, answer.cursor);
  assert.equal(detached.phone, false);
  assert.deepEqual(detached.messages, []);

  await manage("clear");
  const cleared = await state(answer.cursor);
  checkSnapshot(cleared);
  assert.equal(cleared.cursor, 0);
  assert.deepEqual(cleared.messages, []);
  const freshId = await ask("새 글");
  const fresh = await state(answer.cursor);
  checkSnapshot(fresh);
  assert.ok(fresh.cursor > answer.cursor);
  assert.deepEqual(ids(fresh), [freshId]);
  assert.deepEqual(fresh.messages[0].pending, ["muse"]);
  assert.deepEqual((await state(0)).messages, fresh.messages);
  const ahead = await state(fresh.cursor + 1);
  checkSnapshot(ahead);
  assert.deepEqual(ahead.messages, fresh.messages);

  // A retried send may reserve a sequence number even though its row is ignored.
  await manage("send", { clientId: freshId, text: "새 글", targets: ["muse"] });
  const retried = await state(fresh.cursor);
  checkDelta(retried, fresh.cursor);
  assert.deepEqual(retried.messages, []);
  assert.deepEqual(retried.pending, { [freshId]: ["muse"] });
  // Force a gap even if a future implementation skips duplicate inserts entirely.
  db.exec("UPDATE sqlite_sequence SET seq=seq+1 WHERE name='messages'");
  const another = await ask("다음 글");
  const missed = fresh.cursor + 1;
  assert.ok(latest() > missed);
  const gap = await state(missed);
  checkSnapshot(gap);
  assert.deepEqual(ids(gap), [freshId, another]);
  console.log(
    "PASS snapshots, deltas, pending changes, legacy clients, permissions and clear",
  );
  return muse;
}

async function checkLimits(muse) {
  await manage("clear");
  const short = "가".repeat(500);
  await exchange(muse, short, short);
  const base = latest();
  const expected = [];
  for (let i = 0; i < 76; i++)
    expected.push(await exchange(muse, short, short));
  resultRows = 0;
  const full = await state(0);
  const fullRows = resultRows;
  checkSnapshot(full);
  assert.equal(full.messages.length, 150);
  assert.deepEqual(
    ids(full).filter((_, i) => i % 2 === 0),
    expected.slice(-75),
  );
  assert.deepEqual((await state(base)).messages, full.messages);
  assert.deepEqual((await state()).messages, full.messages);
  resultRows = 0;
  const idle = await state(full.cursor);
  const idleRows = resultRows;
  checkDelta(idle, full.cursor);
  assert.deepEqual(idle.messages, []);
  assert.deepEqual(idle.pending, {});
  assert.ok(bytes(idle) < bytes(full) / 100);
  assert.ok(idleRows < fullRows, "Unchanged sync must reduce SQL results");
  console.log(
    `PASS 150 messages, UTF-8 JSON bytes: full=${bytes(full)}, unchanged=${bytes(idle)}`,
    `SQL result rows: full=${fullRows}, unchanged=${idleRows}`,
  );

  // 8,000 + 17 * 16,000 = 280,000 UTF-16 units. Older messages must be excluded.
  await manage("clear");
  await exchange(muse, "old", "old");
  const anchor = latest();
  await exchange(muse, "older", "older");
  const question = "문".repeat(4000);
  const first = await exchange(muse, question, "자".repeat(4000));
  const reply = "🌱".repeat(6000);
  for (let i = 0; i < 17; i++) await exchange(muse, question, reply);
  for (const after of [undefined, 0, anchor]) {
    const room = await state(after);
    assert.equal(room.messages.length, 36);
    assert.equal(room.messages[0].id, first);
    assert.equal(
      room.messages.reduce((n, m) => n + m.text.length, 0),
      280000,
    );
    assert.equal(room.messages.at(-1).text, reply);
  }
  console.log(
    "PASS 280,000 UTF-16 units on legacy, full and incremental reads",
  );
}

try {
  const muse = await checkSync();
  await checkLimits(muse);
  if (process.argv.includes("--ui")) {
    const { verifyApps } = await import("./test-sync-ui.mjs");
    await verifyApps({ manage, state, pair, post, owner, exchange });
  }
} finally {
  db.close();
}

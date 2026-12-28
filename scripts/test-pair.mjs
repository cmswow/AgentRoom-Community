// Run the real Worker against isolated in-memory SQL. No provider or public relay is contacted.
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import worker from "../relay/worker.mjs";

const sqlite = new DatabaseSync(":memory:");

// Minimal D1 surface used by the relay. One batch is a single SQL transaction.
function prepare(sql, args = []) {
  function execute() {
    const statement = sqlite.prepare(sql);
    const results = statement.all(...args);
    const meta = sqlite
      .prepare(
        "SELECT changes() AS changes, last_insert_rowid() AS last_row_id",
      )
      .get();
    return { success: true, results, meta };
  }
  return {
    bind: (...values) => prepare(sql, values),
    async first(column) {
      const row = execute().results[0];
      if (row === undefined) return null;
      return column === undefined ? row : row[column];
    },
    async run() {
      return execute();
    },
    async all() {
      return execute();
    },
    execute,
  };
}

const DB = {
  prepare,
  async batch(statements) {
    sqlite.exec("BEGIN");
    try {
      const results = statements.map((statement) => statement.execute());
      sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
};
const master = randomBytes(32).toString("hex");
const wakeKey = randomBytes(32).toString("hex");
const mcpKey = randomBytes(32).toString("hex");
const env = {
  DB,
  DOT_MCP_HASH: createHash("sha256").update(mcpKey).digest("hex"),
  OWNER_HASH: createHash("sha256").update(master).digest("hex"),
  WAKE_HASH: createHash("sha256")
    .update("agentroom/wake/" + wakeKey)
    .digest("hex"),
};
const grants = [master, wakeKey, env.WAKE_HASH];

async function call(path, token, body) {
  const headers = { "CF-Connecting-IP": "192.0.2.44" };
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const request = new Request("https://agentroom.invalid" + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const response = await worker.fetch(request, env);
  const label = path + " " + (body?.action ?? "") + " -> " + response.status;
  const data = await response.json();
  assert.ok(
    response.ok || (response.status >= 400 && response.status < 500),
    label,
  );
  if (!response.ok) assert.equal(typeof data.error, "string", label);
  return { data, status: response.status, label };
}

async function ok(request) {
  const { data, label, status } = await request;
  assert.equal(status, 200, label);
  return data;
}
async function denied(request) {
  const { status, label } = await request;
  assert.ok(status >= 400 && status < 500, label);
}
const owner = (token, action, fields = {}) =>
  call("/owner", token, { action, ...fields });
const state = (token = master) => ok(owner(token, "state"));
const send = (token, text, targets, clientId = randomUUID()) =>
  owner(token, "send", { text, targets, clientId });
const poll = async (token) => (await ok(call("/poll", token))).pending;
const reply = (token, replyTo, text) =>
  call("/reply", token, { replyTo, text });
const redeem = (agent, code) => call("/pair", null, { agent, code });
const findAgent = (snapshot, name) =>
  snapshot.agents.find((row) => row.agent === name);

async function wake() {
  const data = await ok(call("/dot-wake", wakeKey, {}));
  assert.deepEqual(Object.keys(data), ["signal"]);
  if (data.signal !== null) {
    assert.match(data.signal, /^[a-f0-9]{64}$/);
    assert.ok(!grants.includes(data.signal), "Wake signal exposed a grant");
  }
  return data.signal;
}

async function invite(agent, token = master) {
  const { code, expiresAt } = await ok(owner(token, "invite", { agent }));
  assert.ok(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/.test(code));
  assert.ok(Date.parse(expiresAt) > Date.now());
  const stored = sqlite
    .prepare("SELECT code FROM peers WHERE agent = ?")
    .get(agent).code;
  assert.ok(
    stored && ![code, code.replaceAll("-", "")].includes(stored),
    "Plaintext invitation stored",
  );
  grants.push(code);
  return code;
}

async function claim(agent, code) {
  const { token, pending } = await ok(redeem(agent, code));
  if (agent === "phone") assert.equal(pending, undefined);
  else {
    assert.equal(pending[0].test, true);
    assert.deepEqual((await ok(call("/poll", token, {}))).pending, pending);
    assert.deepEqual(await poll(token), pending);
  }
  assert.ok(typeof token === "string" && token.length >= 32);
  const stored = sqlite
    .prepare("SELECT token FROM peers WHERE agent = ?")
    .get(agent).token;
  assert.ok(stored && stored !== token, "Plaintext token stored");
  grants.push(token);
  await denied(redeem(agent, code));
  return token;
}

async function confirm(agent, code) {
  const previous = (await state()).messages.length;
  const token = await claim(agent, code);
  const snapshot = await state();
  assert.equal(findAgent(snapshot, agent).status, "claimed");
  assert.equal(snapshot.messages.length, previous);
  await denied(send(master, "Premature message", [agent]));
  await denied(owner(token, "state"));
  await denied(owner(token, "invite", { agent: "phone" }));
  const pending = await poll(token);
  assert.equal(pending.length, 1);
  assert.ok(pending[0].text && pending[0].id);
  const greeting = agent + " 연결 확인";
  await ok(reply(token, pending[0].id, greeting));
  const after = await state();
  assert.equal(findAgent(after, agent).status, "connected");
  assert.equal(after.messages.length, previous + 1);
  assert.ok(
    after.messages.some((m) => m.from === agent && m.text === greeting),
  );
  assert.deepEqual(await poll(token), []);
  return token;
}

// Only the server-specific MCP credential grants tool access.
async function rpc(user, method, params = {}) {
  const id = randomUUID();
  const headers = { "Content-Type": "application/json" };
  if (user) headers.Authorization = "Bearer " + user;
  const request = new Request("https://agentroom.invalid/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const response = await worker.fetch(request, env);
  assert.ok(response.status < 500);
  const message = await response.json();
  if (response.status === 401) {
    assert.notEqual(user, mcpKey);
    return { error: message.error };
  }
  assert.equal(message.jsonrpc, "2.0");
  assert.equal(message.id, id);
  return message;
}

async function tool(user, name, args = {}, reject = false) {
  const { result, error } = await rpc(user, "tools/call", {
    name,
    arguments: args,
  });
  if (reject) {
    assert.ok(
      error || result?.isError === true,
      "Unexpected grant for " + name,
    );
    return;
  }
  assert.ok(!error && result && !result.isError, "Tool failed: " + name);
  assert.ok(
    !/\b[a-f0-9]{64}\b|bearer /i.test(JSON.stringify(result)),
    "MCP leaked a token",
  );
  return JSON.parse(result.content[0].text);
}

async function checkMcp(dot, gemini) {
  const first = mcpKey,
    other = randomBytes(32).toString("hex");
  await denied(owner(first, "verify"));
  await denied(
    call("/mcp", master, { jsonrpc: "2.0", id: 1, method: "tools/list" }),
  );
  const link = "agentroom_link_dot",
    read = "agentroom_check_dot",
    post = "agentroom_reply_dot";
  const refuse = (user, name, args = {}) => tool(user, name, args, true);
  const discovery = await rpc(first, "server/discover");
  assert.ok(discovery.result.supportedVersions.includes("2026-07-28"));
  const list = await rpc(first, "tools/list");
  assert.deepEqual(list.result.tools.map((t) => t.name).sort(), [
    read,
    link,
    post,
  ]);

  // The separate service key does not grant access to a regular HTTP agent.
  await refuse(first, read);
  await refuse(first, link, { code: await invite("muse") });
  await ok(send(master, "기존 연결", ["dot"]));
  assert.equal(await wake(), null, "An HTTP-only Dot must not wake MCP");
  const [old] = await poll(dot);
  await refuse(first, post, { replyTo: old.id, text: "Unlinked" });
  await ok(reply(dot, old.id, "기존 답장"));
  console.log("PASS MCP discovery, tool list and existing bearer isolation");

  const code = await invite("dot");
  const before = await state();
  await refuse(null, link, { code });
  await refuse(first, link, { code, agent: "gemini" });
  await refuse(first, read);
  assert.deepEqual(await state(), before);
  const linked = await tool(first, link, { code });
  assert.equal(linked.agent, "dot");
  assert.equal(linked.token, undefined);
  assert.equal(linked.pending.length, 1);
  assert.ok(linked.pending[0].test && linked.pending[0].id);
  await refuse(other, link, { code });
  await denied(redeem("dot", code));
  await denied(call("/poll", dot));
  const confirmation = { replyTo: linked.pending[0].id, text: "닷 연결 확인" };
  for (const user of [null, other]) {
    await refuse(user, read);
    await refuse(user, post, confirmation);
  }
  await refuse(first, post, { ...confirmation, replyTo: randomUUID() });
  assert.equal(findAgent(await state(), "dot").status, "claimed");
  assert.equal(await wake(), null, "A test challenge cannot wake Dot");
  assert.deepEqual((await tool(first, read)).pending, linked.pending);
  await tool(first, post, confirmation);
  const connected = await state();
  assert.equal(findAgent(connected, "dot").status, "connected");
  assert.equal(connected.messages.length, before.messages.length + 1);
  assert.equal(connected.messages.at(-1).from, "dot");
  console.log(
    "PASS MCP single-use invitation, identity binding and confirmation",
  );

  await ok(send(master, "제미니 전용", ["gemini"]));
  assert.equal(await wake(), null);
  const [privateTask] = await poll(gemini);
  await refuse(first, read, { agent: "gemini" });
  await refuse(first, post, { replyTo: privateTask.id, text: "Unaddressed" });
  assert.deepEqual((await tool(first, read)).pending, []);
  const clientId = randomUUID();
  await ok(send(master, "닷 전용", ["dot"], clientId));
  // Age lastSeen beyond the regular poll update interval to detect hidden polls.
  sqlite.exec("UPDATE peers SET seen = 1 WHERE agent = 'dot'");
  const prior = await state();
  const signal = await wake();
  assert.ok(signal);
  await denied(reply(wakeKey, clientId, "Unauthorized"));
  await ok(send(master, "닷 전용", ["dot"], clientId));
  assert.equal(await wake(), signal);
  assert.deepEqual(await state(), prior);
  const [task] = (await tool(first, read)).pending;
  const snapshot = (await state()).messages;
  for (const paste of [master, first, wakeKey, gemini]) {
    await denied(send(master, "pasted " + paste, ["dot"]));
    await refuse(first, post, { replyTo: task.id, text: "reply " + paste });
  }
  assert.deepEqual((await state()).messages, snapshot);
  assert.deepEqual((await tool(first, read)).pending, [task]);
  console.log(
    "PASS credential pastes blocked on owner send and MCP reply, no new rows or recipients",
  );
  assert.equal(task.text, "닷 전용");
  assert.equal(await wake(), signal);
  const answer = { replyTo: task.id, text: "닷의 MCP 답장" };
  await refuse(other, post, answer);
  await refuse(first, post, { ...answer, agent: "phone" });
  await tool(first, post, answer);
  await refuse(first, post, answer);
  const replies = (await state()).messages.filter((m) => m.replyTo === task.id);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].text, answer.text);
  assert.equal(replies[0].from, "dot");
  assert.equal(await wake(), null);

  await ok(send(master, "새 질문", ["dot"]));
  const next = await wake();
  assert.ok(next && next !== signal);
  await ok(send(master, "다른 AI 질문", ["gemini"]));
  assert.equal(await wake(), next);
  await ok(send(master, "추가 질문", ["dot"]));
  const newer = await wake();
  assert.ok(newer && newer !== next);
  const pending = (await tool(first, read)).pending;
  assert.deepEqual(
    pending.map((m) => m.text),
    ["새 질문", "추가 질문"],
  );
  await tool(first, post, { replyTo: pending[0].id, text: "첫 답장" });
  assert.ok(await wake());
  await ok(owner(master, "revoke", { agent: "dot" }));
  assert.equal(await wake(), null);
  console.log(
    "PASS opaque MCP Dot wake signal, deduplication and queue isolation",
  );
  await refuse(first, read);
  await refuse(first, link, { code });
  await ok(reply(gemini, privateTask.id, "제미니의 별도 답장"));
  const [otherTask] = await poll(gemini);
  assert.equal(otherTask.text, "다른 AI 질문");
  await ok(reply(gemini, otherTask.id, "별도 답장"));
  assert.deepEqual(await poll(gemini), []);
  console.log(
    "PASS MCP scoped replies, revocation and concurrent bearer continuity",
  );
}

async function check() {
  const schema = await readFile(
    new URL("../relay/drizzle/0000_init.sql", import.meta.url),
    "utf8",
  );
  for (const sql of schema.split("--> statement-breakpoint"))
    if (sql.trim()) sqlite.exec(sql);
  const install = await worker.fetch(
    new Request("https://agentroom.invalid/install.md"),
    env,
  );
  assert.equal(install.status, 200);
  const guide = await install.text();
  for (const path of ["/pair", "/poll", "/reply"])
    assert.ok(guide.includes(path));
  assert.ok(!guide.includes(master));
  assert.ok(
    guide.includes("사용자 검토·승인") &&
      guide.includes("다른 주소나 리디렉션"),
  );
  await denied(owner(null, "state"));
  await denied(owner(randomBytes(32).toString("hex"), "state"));
  await denied(call("/poll", null));
  await denied(owner(master, "invite", { agent: "other" }));
  const initial = await state();
  assert.equal(initial.phone, false);
  assert.deepEqual(initial.agents.map((a) => a.agent).sort(), [
    "dot",
    "gemini",
    "muse",
  ]);
  assert.equal(initial.messages.length, 0);

  const expired = await invite("muse");
  sqlite.exec("UPDATE peers SET expires = 1 WHERE agent = 'muse'");
  await denied(redeem("muse", expired));
  const locked = await invite("muse");
  const incorrect = (locked.startsWith("A") ? "B" : "A") + locked.slice(1);
  for (let i = 0; i < 8; i++) await denied(redeem("muse", incorrect));
  await denied(redeem("muse", locked));
  const once = await invite("muse");
  const race = await Promise.all([redeem("muse", once), redeem("muse", once)]);
  assert.equal(race.filter((r) => r.status === 200).length, 1);
  await ok(owner(master, "revoke", { agent: "muse" }));
  console.log("PASS expiry, retry limit and simultaneous claims");

  const phoneCode = await invite("phone");
  await denied(redeem("dot", phoneCode));
  const phone = await claim("phone", phoneCode);
  assert.equal((await state(phone)).phone, true);
  for (const token of [null, master, phone, env.WAKE_HASH])
    await denied(call("/dot-wake", token, {}));
  await denied(call("/dot-wake", wakeKey));
  await denied(owner(wakeKey, "state"));
  await denied(call("/poll", wakeKey, {}));
  assert.equal(await wake(), null);
  await denied(call("/poll", phone));
  await denied(owner(phone, "invite", { agent: "phone" }));
  await denied(owner(phone, "revoke", { agent: "phone" }));
  await denied(owner(phone, "clear"));
  console.log("PASS pairing guide, protected routes and Android permissions");

  const greeting = { test: true, text: "닷 연결 확인" };
  for (const token of [null, master, phone]) {
    await denied(call("/poll", token, {}));
    await denied(call("/reply", token, greeting));
  }
  // Some clients can POST but have no authenticated GET capability.
  const fresh = await ok(redeem("dot", await invite("dot")));
  assert.equal(fresh.pending.length, 1);
  assert.ok(fresh.pending[0].test && fresh.pending[0].id);
  await denied(
    call("/reply", fresh.token, { ...greeting, replyTo: randomUUID() }),
  );
  await denied(call("/reply", fresh.token, { text: greeting.text }));
  await ok(call("/reply", fresh.token, greeting));
  await denied(call("/reply", fresh.token, greeting));
  const confirmed = await state();
  assert.equal(findAgent(confirmed, "dot").status, "connected");
  assert.equal(confirmed.messages.length, 1);
  assert.equal(confirmed.messages[0].text, greeting.text);
  await ok(owner(master, "revoke", { agent: "dot" }));
  await denied(call("/poll", fresh.token, {}));
  console.log("PASS POST-only confirmation, one-use challenge and role checks");

  const staleCode = await invite("dot");
  const dotCode = await invite("dot", phone);
  await denied(redeem("dot", staleCode));
  await denied(redeem("gemini", dotCode));
  await denied(redeem("dot", "ZZZZ-ZZZZ-ZZZZ"));
  assert.equal(findAgent(await state(), "dot").status, "invited");
  const dot = await confirm("dot", dotCode);
  const gemini = await confirm("gemini", await invite("gemini"));
  const muse = await confirm("muse", await invite("muse", phone));
  for (const token of [dot, gemini, muse])
    await denied(call("/dot-wake", token, {}));
  const snapshot = JSON.stringify(await state(phone));
  for (const secret of grants)
    assert.ok(!snapshot.includes(secret), "Credential leaked in owner state");
  console.log(
    "PASS one-use role-bound codes, challenge replies and agent permissions",
  );

  const privateQuestion = "닷에게만 보내는 질문";
  const clientId = randomUUID();
  await ok(send(phone, privateQuestion, ["dot"], clientId));
  await send(phone, privateQuestion, ["dot"], clientId);
  const tasks = await poll(dot);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].text, privateQuestion);
  await denied(call("/reply", dot, greeting));
  await denied(call("/reply", dot, { ...greeting, replyTo: tasks[0].id }));
  assert.deepEqual((await ok(call("/poll", dot, {}))).pending, tasks);
  assert.deepEqual((await ok(call("/poll", muse, {}))).pending, []);
  assert.deepEqual(await poll(dot), tasks);
  assert.deepEqual(await poll(gemini), []);
  assert.deepEqual(await poll(muse), []);
  await denied(reply(muse, tasks[0].id, "Unaddressed reply"));
  await denied(reply(dot, randomUUID(), "Unsolicited reply"));
  const answer = "닷의 답장";
  await ok(reply(dot, tasks[0].id, answer));
  // Implementations may replay a success or reject retries. Neither can append another message.
  await reply(dot, tasks[0].id, answer);
  const messages = (await state()).messages;
  assert.equal(messages.filter((m) => m.text === privateQuestion).length, 1);
  assert.deepEqual(
    messages.find((m) => m.text === privateQuestion).pending,
    [],
  );
  const answers = messages.filter((m) => m.replyTo === tasks[0].id);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].text, answer);
  assert.equal(answers[0].from, "dot");
  assert.deepEqual(await poll(dot), []);
  console.log(
    "PASS targeted queue isolation, idempotent send and duplicate reply handling",
  );

  const groupText = "모두 답장해 줘";
  await ok(send(master, groupText, ["dot", "gemini", "muse"]));
  const [dotTask, geminiTask, museTask] = await Promise.all(
    [dot, gemini, muse].map(async (t) => (await poll(t))[0]),
  );
  for (const task of [dotTask, geminiTask, museTask])
    assert.equal(task.text, groupText);
  await ok(reply(gemini, geminiTask.id, "제미니의 답장"));
  const group = (await state(phone)).messages.find(
    (row) => row.text === groupText,
  );
  assert.deepEqual(group.pending.sort(), ["dot", "muse"]);
  await ok(owner(phone, "revoke", { agent: "muse" }));
  await denied(call("/poll", muse));
  await denied(reply(muse, museTask.id, "Revoked"));
  const revoked = await state();
  assert.deepEqual(
    revoked.messages.find((row) => row.text === groupText).pending,
    ["dot"],
  );
  assert.equal(findAgent(revoked, "muse").status, "idle");
  await ok(owner(master, "revoke", { agent: "phone" }));
  await denied(owner(phone, "state"));
  assert.equal((await state()).phone, false);
  await ok(owner(master, "clear"));
  assert.deepEqual((await state()).messages, []);
  assert.deepEqual(await poll(dot), []);
  await denied(reply(dot, dotTask.id, "Stale reply"));
  assert.deepEqual((await state()).messages, []);
  console.log(
    "PASS group fan-out, revocation, PC-only clear and stale reply blocking",
  );
  await checkMcp(dot, gemini);
}

try {
  await check();
} finally {
  sqlite.close();
}

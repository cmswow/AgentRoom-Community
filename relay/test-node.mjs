// Real HTTP, CLI and on-disk SQLite. All keys, messages and rooms are synthetic.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openRoom } from "./db.mjs";
import { createRelay } from "./server.mjs";

const root = mkdtempSync(join(tmpdir(), "agentroom-test-"));
const left = join(root, "left");
const right = join(root, "right");
const running = new Set();
const hash = (key) => createHash("sha256").update(key).digest("hex");
const state = { action: "state", after: 0 };
const rpc = { id: 1, jsonrpc: "2.0", method: "tools/list" };

function command(dataDir, args, expected = 0, options = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: new URL("./", import.meta.url),
    env: {
      SystemRoot: process.env.SystemRoot,
      AGENTROOM_DATA_DIR: dataDir,
      PORT: "0",
      ...options,
    },
    encoding: "utf8",
    windowsHide: true,
    timeout: 10000,
  });
  assert.equal(result.status, expected, "CLI " + args.join(" "));
  assert.ok(!/[a-f0-9]{64}/.test(result.stderr));
  if (expected === 0) return JSON.parse(result.stdout);
  assert.equal(result.stdout, "");
}

function admin(dataDir, ...args) {
  return command(dataDir, ["admin.mjs", ...args]);
}

async function start(dataDir, origin) {
  const room = openRoom({ dataDir });
  const server = createRelay({
    origin,
    env: () => ({ DB: room.DB, ...room.credentials() }),
  });
  const handle = {
    room,
    async stop() {
      if (!running.delete(handle)) return;
      await new Promise((resolve) => server.close(resolve));
      room.close();
    },
    request(path, token, data, extra = {}) {
      const body = typeof data === "string" ? data : JSON.stringify(data);
      const headers = {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...extra,
      };
      return new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: server.address().port,
            path,
            method: body === undefined ? "GET" : "POST",
            headers,
            timeout: 5000,
          },
          (res) => {
            let text = "";
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
              text += chunk;
            });
            res.on("error", reject);
            res.on("end", () => {
              resolve({ status: res.statusCode, headers: res.headers, text });
            });
          },
        );
        req.on("timeout", () => req.destroy(new Error("HTTP timeout")));
        req.on("error", reject);
        req.end(body);
      });
    },
    async call(path, token, data, expected = 200, extra) {
      const res = await handle.request(path, token, data, extra);
      assert.equal(res.status, expected, path + " status");
      assert.match(res.headers["cache-control"], /no-store/);
      const value = JSON.parse(res.text);
      if (expected !== 200) {
        assert.ok(
          !("messages" in value || "pending" in value || "token" in value),
        );
      }
      return value;
    },
  };
  running.add(handle);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return handle;
}

function verifyStorage(directory, sensitive) {
  for (const name of readdirSync(directory)) {
    const bytes = readFileSync(join(directory, name));
    for (const secret of sensitive) {
      assert.ok(
        !bytes.includes(secret),
        "A credential was stored in plaintext",
      );
    }
  }
}

async function check() {
  command(left, ["server.mjs"], 1);
  command(left, ["admin.mjs", "phone"], 1);
  const { ownerKey, dotMcpKey } = admin(left, "init");
  const other = admin(right, "init");
  const keys = [ownerKey, dotMcpKey, other.ownerKey, other.dotMcpKey];
  assert.ok(keys.every((k) => /^[a-f0-9]{64}$/.test(k)));
  assert.equal(new Set(keys).size, 4);
  command(left, ["admin.mjs", "init"], 1);
  command(left, ["admin.mjs", "rotate", "invalid"], 1);
  command(left, ["server.mjs"], 1, { HOST: "0.0.0.0" });
  command(left, ["server.mjs"], 1, {
    PUBLIC_ORIGIN: "http://room.example.org",
  });
  command(left, ["server.mjs"], 1, { WAKE_HASH: "bad" });

  let a = await start(left);
  const b = await start(right);
  const own = (data, status = 200) => a.call("/owner", ownerKey, data, status);
  assert.deepEqual(await own({ action: "verify" }), { role: "owner" });
  await a.call("/owner", other.ownerKey, { action: "verify" }, 401);
  assert.deepEqual((await own(state)).messages, []);
  await a.call("/owner", other.ownerKey, state, 401);
  await b.call("/owner", ownerKey, state, 401);
  await a.call("/owner", dotMcpKey, state, 401);
  await a.call("/owner", null, state, 401, { "X-Forwarded-For": "127.0.0.1" });
  await a.call("/owner", ownerKey, state, 403, { Host: "wrong.invalid" });
  await a.call("/owner", ownerKey, state, 403, {
    Origin: "https://wrong.invalid",
  });
  await a.call("/owner", ownerKey, state, 400, {
    "X-AgentRoom-Token": ownerKey,
  });
  await a.call("/owner", ownerKey, state, 415, {
    "Content-Type": "text/plain",
  });
  await a.call("/owner", ownerKey, "{", 400);
  await a.call("/admin", ownerKey, {}, 404);
  await a.call("/owner?test=1", ownerKey, state, 400);
  await a.call("/dot-wake", ownerKey, {}, 401);
  await a.call("/mcp", null, rpc, 403, { "OAI-Authenticated-User-Id": "test" });
  const large = "a".repeat(96 * 1024 + 1);
  await a.call("/owner", ownerKey, large, 413);
  await a.call("/owner", ownerKey, large, 413, {
    "Transfer-Encoding": "chunked",
  });
  console.log(
    "PASS CLI setup, independent keys and rooms, headers, body limits and blocked routes",
  );

  const before = Date.now();
  const { code, expiresAt } = admin(left, "phone");
  assert.ok(
    Date.parse(expiresAt) >= before + 600000 &&
      Date.parse(expiresAt) <= Date.now() + 600000,
  );
  const grant = { agent: "phone", code };
  const claims = await Promise.all([
    a.request("/pair", null, grant),
    a.request("/pair", null, grant),
  ]);
  assert.deepEqual(claims.map((r) => r.status).sort(), [200, 403]);
  const phone = JSON.parse(claims.find((r) => r.status === 200).text).token;
  assert.ok((await a.call("/owner", phone, state)).phone);
  await a.call("/owner", phone, { action: "verify" }, 403);
  await a.call("/owner", phone, { action: "clear" }, 403);
  // Clearing must also remove deleted text from free pages and the WAL file.
  const traces = () =>
    readdirSync(left).some((file) =>
      readFileSync(join(left, file)).includes("ERASED-TEXT"),
    );
  a.room.DB.prepare(
    "INSERT INTO messages(id,sender,body,stamp,targets) VALUES('erase','me',?,1,'[]')",
  )
    .bind("ERASED-TEXT " + "x".repeat(9000))
    .run();
  assert.ok(traces());
  await own({ action: "clear" });
  assert.equal(traces(), false);
  command(left, ["admin.mjs", "phone"], 1);
  await a.call("/owner", phone, state);
  await b.call("/owner", phone, state, 401);
  const replacement = admin(left, "phone", "--replace");
  await a.call("/owner", phone, state, 401);
  const mobile = (
    await a.call("/pair", null, { agent: "phone", code: replacement.code })
  ).token;
  const invite = await own({ action: "invite", agent: "dot" });
  const dot = await a.call("/pair", null, { agent: "dot", code: invite.code });
  await a.call("/reply", dot.token, { test: true, text: "ready" });
  await a.call("/owner", dot.token, { action: "verify" }, 403);
  await a.call("/owner", dot.token, state, 403);
  const clientId = randomUUID();
  const question = {
    action: "send",
    text: "테스트",
    targets: ["dot"],
    clientId,
  };
  await own(question);
  await own(question);
  const db = a.room.DB;
  assert.throws(() =>
    db.batch([
      db.prepare("DELETE FROM messages"),
      db.prepare("INSERT INTO jobs(agent,id,stamp) VALUES(NULL,'test',0)"),
    ]),
  );
  assert.equal((await own(state)).messages.length, 2);
  await a.stop();
  a = await start(left);
  assert.equal(
    (await a.call("/owner", mobile, state)).messages.at(-1).id,
    clientId,
  );
  assert.deepEqual(
    (await b.call("/owner", other.ownerKey, state)).messages,
    [],
  );
  const { dotMcpKey: dotKey } = admin(left, "rotate", "dot");
  assert.ok(dotKey !== dotMcpKey);
  assert.deepEqual((await a.call("/poll", dot.token)).pending, [
    { id: clientId, text: "테스트" },
  ]);
  await a.call("/reply", dot.token, { replyTo: clientId, text: "확인" });
  assert.equal((await own(state)).messages.at(-1).text, "확인");
  command(left, ["admin.mjs", "init"], 1);
  console.log(
    "PASS one-use phone invitations, replacement, atomic rollback, restart and HTTP peer continuity",
  );

  const info = await a.call("/.well-known/agentroom");
  assert.equal(info.protocol, "agentroom-community-v1");
  assert.equal(info.ownerHint, hash(ownerKey).slice(0, 16));
  for (const key of [null, ownerKey, dotMcpKey, other.dotMcpKey]) {
    await a.call("/mcp", key, rpc, 401);
  }
  const stream = await a.request("/mcp", dotKey);
  assert.equal(stream.status, 405);
  assert.equal(stream.headers.allow, "POST");
  const init = await a.call("/mcp", dotKey, {
    ...rpc,
    method: "initialize",
    params: { protocolVersion: "2025-11-25" },
  });
  assert.equal(init.result.protocolVersion, "2025-11-25");
  const ready = await a.request("/mcp", dotKey, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assert.equal(ready.status, 202);
  assert.equal(ready.text, "");
  assert.equal((await a.call("/mcp", dotKey, rpc)).result.tools.length, 3);
  const tool = async (name, args) => {
    const reply = await a.call("/mcp", dotKey, {
      ...rpc,
      method: "tools/call",
      params: { name, arguments: args },
    });
    assert.ok(!reply.result.isError, name);
    return JSON.parse(reply.result.content[0].text);
  };
  const mcpCode = (await own({ action: "invite", agent: "dot" })).code;
  const linked = await tool("agentroom_link_dot", { code: mcpCode });
  await tool("agentroom_reply_dot", {
    replyTo: linked.pending[0].id,
    text: "ready",
  });
  await own({ ...question, clientId: randomUUID() });
  assert.equal((await tool("agentroom_check_dot", {})).pending.length, 1);
  const rotated = admin(left, "rotate", "dot");
  await a.call("/mcp", dotKey, rpc, 401);
  const snapshot = await own(state);
  assert.equal(snapshot.agents.find((p) => p.agent === "dot").status, "idle");
  assert.deepEqual(snapshot.messages.at(-1).pending, []);
  const changed = admin(left, "rotate", "owner");
  await own(state, 401);
  const last = await a.call("/owner", changed.ownerKey, state);
  assert.deepEqual(last.messages, snapshot.messages);
  assert.equal((await a.call("/owner", mobile, state)).phone, true);
  assert.equal(
    (await a.call("/.well-known/agentroom")).ownerHint,
    hash(changed.ownerKey).slice(0, 16),
  );
  console.log(
    "PASS discovery, MCP authentication, targeted key rotation, history and phone continuity",
  );

  const burst = await Promise.all(
    Array.from({ length: 22 }, (_, i) =>
      b.request("/pair", null, {}, { "X-Forwarded-For": "192.0.2." + i }),
    ),
  );
  assert.ok(
    burst.some((r) => r.status === 429 && Number(r.headers["retry-after"]) > 0),
  );
  await b.call("/owner", other.ownerKey, state);
  await b.stop();
  const proxy = await start(right, "https://room.example.org");
  await proxy.call("/owner", other.ownerKey, state, 403);
  await proxy.call("/owner", other.ownerKey, state, 200, {
    Host: "room.example.org",
  });
  await proxy.call("/owner", other.ownerKey, state, 403, {
    Host: "evil.invalid",
    "X-Forwarded-Host": "room.example.org",
  });
  const stored = [
    ...keys,
    dotKey,
    rotated.dotMcpKey,
    changed.ownerKey,
    phone,
    mobile,
    dot.token,
    code.replaceAll("-", ""),
    replacement.code.replaceAll("-", ""),
    mcpCode.replaceAll("-", ""),
  ];
  verifyStorage(left, stored);
  verifyStorage(right, stored);
  console.log(
    "PASS rate limits, trusted public origin and plaintext credential checks",
  );
}

try {
  await check();
} finally {
  for (const server of running) await server.stop();
  rmSync(root, { recursive: true, force: true });
}

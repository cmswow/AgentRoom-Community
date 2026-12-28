// In-memory Apps Script harness. The VM has no network or mail implementation.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

const source = await readFile(
  new URL("./gmail-wake.gs", import.meta.url),
  "utf8",
);
const reader = "a".repeat(64),
  first = "b".repeat(64),
  second = "c".repeat(64);
const owner = "owner@example.invalid",
  hour = 3_600_000;
const digest = (value) => createHash("sha256").update(value).digest();

function fixture() {
  const props = new Map([["WAKE_READER", reader],["SENDER", owner],["RECIPIENT","inbox@example.invalid"],["RELAY_ORIGIN","https://room.example.invalid"]]);
  const f = {
    props,
    now: 100 * hour,
    busy: false,
    calls: 0,
    emails: [],
    logs: [],
    status: 200,
    signal: first,
    quota: 100,
    recipient: owner,
  };
  let held = false;
  const lock = {
    tryLock() {
      return (held = !f.busy);
    },
    releaseLock() {
      assert.ok(held);
      held = false;
    },
  };
  const api = runInNewContext(source + "\n({tick,setup})", {
    Date: { now: () => f.now },
    console: { log: (value) => f.logs.push(value) },
    Utilities: {
      getUuid: () => "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest(algorithm, value) {
        assert.equal(algorithm, "sha256");
        return Array.from(new Int8Array(digest(value)));
      },
    },
    LockService: { getScriptLock: () => lock },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key) => props.get(key) ?? null,
        setProperty: (key, value) => props.set(key, value),
      }),
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => f.recipient }) },
    UrlFetchApp: {
      fetch(url, req) {
        assert.ok(held);
        assert.equal(url,"https://room.example.invalid/dot-wake");
        assert.equal(req.method, "post");
        assert.equal(req.payload, "{}");
        assert.equal(req.contentType, "application/json");
        assert.equal(req.followRedirects, false);
        assert.deepEqual(
          { ...req.headers },
          { Authorization: "Bearer " + reader },
        );
        f.calls++;
        return {
          getResponseCode: () => f.status,
          getContentText: () => f.raw ?? JSON.stringify({ signal: f.signal }),
        };
      },
    },
    MailApp: {
      getRemainingDailyQuota: () => f.quota,
      sendEmail(...args) {
        assert.ok(held);
        assert.deepEqual(args, [
          "inbox@example.invalid",
          "AgentRoom Dot Wake",
          "AgentRoom 새 글 확인 신호입니다.",
        ]);
        f.emails.push(args);
        if (f.failMail) throw Error("Mail failure");
      },
    },
  });
  f.setup = api.setup;
  f.tick = () => {
    try {
      api.tick();
    } finally {
      assert.equal(held, false);
    }
  };
  return f;
}

{
  const f = fixture();
  f.busy = true;
  f.tick();
  f.busy = false;
  f.props.set("PAUSE", "1");
  f.tick();
  f.props.delete("PAUSE");
  f.props.set("WAKE_READER", "invalid");
  assert.throws(f.tick, /Missing wake reader/);
  f.props.delete("WAKE_READER");
  assert.throws(f.tick, /Missing wake reader/);
  assert.equal(f.calls, 0);
  f.setup();
  assert.equal(f.props.get("WAKE_READER"), reader);
  assert.deepEqual(f.logs, [
    "Verifier " + digest("agentroom/wake/" + reader).toString("hex"),
  ]);
}
{
  const f = fixture();
  f.signal = null;
  f.tick();
  for (const status of [302, 401, 503]) {
    f.status = status;
    assert.throws(f.tick, /Relay status/);
  }
  f.status = 200;
  f.raw = "broken";
  assert.throws(f.tick, { name: "SyntaxError" });
  delete f.raw;
  for (const value of [false, "invalid", "x".repeat(64), {}]) {
    f.signal = value;
    assert.throws(f.tick, /Invalid signal/);
  }
  f.signal = first;
  f.quota = 0;
  f.tick();
  f.quota = 1;
  f.recipient = "";
  assert.throws(f.tick, /Wrong sender/);
  assert.equal(f.emails.length, 0);
  assert.equal(f.props.has("SENT"), false);
}
{
  const f = fixture();
  for (const signal of [first, first, second, null, first]) {
    f.signal = signal;
    f.tick();
  }
  assert.equal(f.emails.length, 2);
  assert.deepEqual(f.logs, []);
  assert.ok(!f.props.get("SENT").includes(reader));
  f.now += 24 * hour;
  f.tick();
  assert.equal(f.emails.length, 3);
}
for (const [count, age] of [
  [30, 0],
  [90, 2 * hour],
]) {
  const f = fixture();
  f.props.set(
    "SENT",
    JSON.stringify(
      Array.from({ length: count }, (_, i) => ({
        signal: i.toString(16).padStart(64, "0"),
        at: f.now - age,
      })),
    ),
  );
  f.tick();
  assert.equal(f.emails.length, 0);
  f.now += count === 30 ? hour : 24 * hour;
  f.tick();
  assert.equal(f.emails.length, 1);
}
{
  const f = fixture();
  f.failMail = true;
  assert.throws(f.tick, /Mail failure/);
  f.failMail = false;
  f.tick();
  // A failed send could already have reached Gmail. The reservation must survive.
  assert.equal(f.emails.length, 1);
}
console.log(
  "PASS offline Gmail wake checks: auth, locks, pause, signals, deduplication, quotas, rolling limits and failures",
);

// Local terminal only. Secrets go to stdout once, never to relay service logs.
import { createHash, randomBytes } from "node:crypto";
import { openRoom } from "./db.mjs";

const key = () => randomBytes(32).toString("hex");
const hash = (value) =>
  createHash("sha256").update(value, "ascii").digest("hex");
class AdminError extends Error {}

function init(db) {
  const ownerKey = key();
  const dotMcpKey = key();
  const inserted = db
    .prepare(
      "INSERT INTO room_keys(id,owner_hash,dot_hash) VALUES(1,?,?) ON CONFLICT(id) DO NOTHING",
    )
    .bind(hash(ownerKey), hash(dotMcpKey))
    .run();
  if (!inserted.meta.changes) {
    throw new AdminError(
      "이미 초기화된 방입니다. 분실한 키는 rotate owner 또는 rotate dot으로 교체하세요.",
    );
  }
  return { ownerKey, dotMcpKey };
}

function invitePhone(db, replace) {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const code = [...randomBytes(12)].map((n) => alphabet[n & 31]).join("");
  const expires = Date.now() + 600000;
  const [invite] = db.batch([
    db
      .prepare(
        `
      INSERT OR REPLACE INTO peers(agent,code,expires)
      SELECT 'phone', ?, ? WHERE ? = 1 OR NOT EXISTS
        (SELECT 1 FROM peers WHERE agent='phone' AND token IS NOT NULL)
    `,
      )
      .bind(hash(code), expires, Number(replace)),
    db.prepare("DELETE FROM jobs WHERE agent='phone' AND changes()=1"),
  ]);
  if (!invite.meta.changes) {
    throw new AdminError(
      "이미 연결된 휴대폰이 있습니다. 기존 연결을 해제하려면 phone --replace를 사용하세요.",
    );
  }
  return {
    code: code.match(/.{4}/g).join("-"),
    expiresAt: new Date(expires).toISOString(),
  };
}

function rotate(db, role) {
  const secret = key();
  if (role === "owner") {
    db.prepare("UPDATE room_keys SET owner_hash=? WHERE id=1")
      .bind(hash(secret))
      .run();
    return { ownerKey: secret };
  }
  // The MCP identity is derived from this key. Preserve ordinary HTTP peers.
  db.batch([
    db.prepare("UPDATE room_keys SET dot_hash=? WHERE id=1").bind(hash(secret)),
    db.prepare(`
      DELETE FROM jobs WHERE agent='dot' AND EXISTS
        (SELECT 1 FROM peers WHERE agent='dot' AND token GLOB 'mcp:dot:*')
    `),
    db.prepare(
      "DELETE FROM peers WHERE agent='dot' AND token GLOB 'mcp:dot:*'",
    ),
  ]);
  return { dotMcpKey: secret };
}

function run(args) {
  const [action, option] = args;
  if (
    args.length > 2 ||
    !(
      (action === "init" && args.length === 1) ||
      (action === "phone" && (args.length === 1 || option === "--replace")) ||
      (action === "rotate" && ["owner", "dot"].includes(option))
    )
  ) {
    throw new AdminError(
      "사용법: node admin.mjs init | phone [--replace] | rotate owner | rotate dot",
    );
  }

  const room = openRoom({ initialize: action === "init" });
  try {
    if (action === "init") return init(room.DB);
    room.credentials();
    if (action === "phone") return invitePhone(room.DB, option === "--replace");
    return rotate(room.DB, option);
  } finally {
    room.close();
  }
}

try {
  process.stdout.write(JSON.stringify(run(process.argv.slice(2))) + "\n");
} catch (error) {
  console.error(
    error instanceof AdminError
      ? error.message
      : "방을 열 수 없습니다. 초기화 여부와 비공개 데이터 폴더의 권한을 확인하세요.",
  );
  process.exitCode = 1;
}

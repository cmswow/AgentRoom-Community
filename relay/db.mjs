// D1 subset used by the Worker. Each batch completes on one connection without
// yielding between statements, including when a separate admin process runs.
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const defaultDir = fileURLToPath(new URL("./.data", import.meta.url));
const schema = new URL("./drizzle/0000_init.sql", import.meta.url);

function transaction(sqlite, operation) {
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    const result = operation();
    sqlite.exec("COMMIT");
    return result;
  } catch (error) {
    if (sqlite.isTransaction) sqlite.exec("ROLLBACK");
    throw error;
  }
}

function adapter(sqlite) {
  function prepare(query, args = []) {
    function execute() {
      const stmt = sqlite.prepare(query);
      if (stmt.columns().length) {
        return {
          success: true,
          results: stmt.all(...args),
          meta: { changes: 0 },
        };
      }
      const { changes, lastInsertRowid } = stmt.run(...args);
      return {
        success: true,
        results: [],
        meta: { changes, last_row_id: lastInsertRowid },
      };
    }
    return {
      bind: (...values) => prepare(query, values),
      first(column) {
        const row = sqlite.prepare(query).get(...args);
        return (column === undefined ? row : row?.[column]) ?? null;
      },
      run: execute,
      all: execute,
    };
  }
  return {
    prepare,
    batch(queries) {
      return transaction(sqlite, () => queries.map((q) => q.all()));
    },
    // Deleted rows otherwise stay readable in free pages and the WAL file.
    purge() {
      try {
        sqlite.exec("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
      } catch {
        // The rows are already deleted. Another process may hold a lock.
      }
    },
  };
}

function privateFile(dataDir, initialize) {
  if (initialize) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const folder = lstatSync(dataDir);
  if (
    !folder.isDirectory() ||
    (process.platform !== "win32" && folder.mode & 0o077)
  ) {
    throw new Error("A private data directory is required.");
  }
  const path = join(dataDir, "room.sqlite");
  if (initialize) {
    try {
      closeSync(openSync(path, "wx", 0o600));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const file = lstatSync(path);
  if (
    !file.isFile() ||
    file.nlink !== 1 ||
    (process.platform !== "win32" && file.mode & 0o077)
  ) {
    throw new Error("A private database file is required.");
  }
  return path;
}

export function openRoom({
  dataDir = process.env.AGENTROOM_DATA_DIR ?? defaultDir,
  initialize = false,
} = {}) {
  const sqlite = new DatabaseSync(privateFile(dataDir, initialize));
  try {
    sqlite.exec(
      "PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;",
    );
    transaction(sqlite, () => {
      const version = sqlite.prepare("PRAGMA user_version").get().user_version;
      if (version === 1) return;
      if (
        version !== 0 ||
        !initialize ||
        sqlite.prepare("SELECT 1 FROM sqlite_schema LIMIT 1").get()
      ) {
        throw new Error("Unknown database schema.");
      }
      sqlite.exec(readFileSync(schema, "utf8"));
      sqlite.exec(`
        CREATE TABLE room_keys (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          owner_hash TEXT NOT NULL,
          dot_hash TEXT NOT NULL CHECK (dot_hash <> owner_hash)
        ) STRICT;
        PRAGMA user_version=1;
      `);
    });
    sqlite.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    const DB = adapter(sqlite);
    const keys = sqlite.prepare(
      "SELECT owner_hash AS OWNER_HASH, dot_hash AS DOT_MCP_HASH FROM room_keys WHERE id=1",
    );
    return {
      DB,
      credentials() {
        const row = keys.get();
        if (
          !row ||
          row.OWNER_HASH === row.DOT_MCP_HASH ||
          ![row.OWNER_HASH, row.DOT_MCP_HASH].every((hash) =>
            /^[a-f0-9]{64}$/.test(hash),
          )
        ) {
          throw new Error("Missing or invalid relay keys.");
        }
        return row;
      },
      close: () => sqlite.close(),
    };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

// Private HTTP upstream. Only a configured HTTPS reverse proxy should publish it.
import http from "node:http";
import https from "node:https";
import { openRoom } from "./db.mjs";
import worker from "./worker.mjs";

const maxBody = 96 * 1024;
const permitted = [
  "authorization",
  "content-type",
  "origin",
  "x-agentroom-token",
];

function deny(res, status, retryAfter) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Cache-Control": "private, no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    Connection: "close",
    ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}),
  });
  res.end(JSON.stringify({ error: http.STATUS_CODES[status] }));
}

// Aggregate budgets per room, independent of forwarded addresses or accounts.
// A burst of pairing attempts cannot consume the state/poll budget.
function bucket(capacity, perSecond) {
  let credits = capacity;
  let last = performance.now();
  return () => {
    const now = performance.now();
    credits = Math.min(capacity, credits + ((now - last) * perSecond) / 1000);
    last = now;
    if (credits < 1) return Math.ceil((1 - credits) / perSecond);
    credits--;
    return 0;
  };
}

function httpsOrigin(origin) {
  const url = new URL(origin);
  if (
    url.protocol !== "https:" ||
    ![url.origin, url.origin + "/"].includes(origin)
  ) {
    throw new Error("PUBLIC_ORIGIN must be a canonical HTTPS origin.");
  }
  return url;
}

function requestOrigin(req, configured) {
  const host = req.headers.host?.toLowerCase();
  if (configured) {
    if (
      host === configured.host ||
      (!configured.port && host === configured.host + ":443")
    ) {
      return configured.origin;
    }
    return null;
  }
  const { localAddress, localPort, encrypted } = req.socket;
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(localAddress))
    return null;
  const port = localPort === (encrypted ? 443 : 80) ? "" : ":" + localPort;
  if (!["127.0.0.1", "[::1]", "localhost"].some((name) => host === name + port))
    return null;
  return (encrypted ? "https://" : "http://") + host;
}

export function createRelay({ env, origin, tls } = {}) {
  const configured = origin === undefined ? null : httpsOrigin(origin);
  const standard = bucket(120, 12);
  const budgets = new Map([
    ["/pair", bucket(16, 1 / 3)],
    ["/owner", bucket(90, 8)],
    ["/mcp", bucket(60, 4)],
    ["/dot-wake", bucket(12, 1)],
  ]);

  async function serve(req, res) {
    const path = req.url;
    const base = requestOrigin(req, configured);
    if (
      !base ||
      (req.headers.origin !== undefined && req.headers.origin !== base)
    ) {
      return deny(res, 403);
    }
    // The path can never override the configured origin or carry a credential.
    if (
      path.length > 128 ||
      !/^\/[a-zA-Z0-9._/-]*$/.test(path) ||
      path.includes("//") ||
      path.split("/").some((p) => p === "." || p === "..")
    ) {
      return deny(res, 400);
    }
    if (!["GET", "POST"].includes(req.method)) return deny(res, 405);
    const retry = (budgets.get(path) ?? standard)();
    if (retry) return deny(res, 429, retry);

    const input = req.headersDistinct;
    if (input["oai-authenticated-user-id"] || input["proxy-authorization"])
      return deny(res, 403);
    if (
      (input.authorization && input["x-agentroom-token"]) ||
      ["host", ...permitted].some((name) => input[name]?.length > 1)
    ) {
      return deny(res, 400);
    }
    if (input["content-encoding"]) return deny(res, 415);
    const length = Number(req.headers["content-length"] ?? 0);
    if (length > maxBody) return deny(res, 413);
    if (req.method === "GET" && (length || input["transfer-encoding"]))
      return deny(res, 400);

    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBody) return deny(res, 413);
      chunks.push(chunk);
    }
    if (!req.complete || req.aborted) return deny(res, 400);
    const headers = new Headers();
    for (const name of permitted) {
      if (input[name]) headers.set(name, input[name][0]);
    }
    const request = new Request(base + path, {
      method: req.method,
      headers,
      body: size ? Buffer.concat(chunks, size) : undefined,
    });
    const response = await worker.fetch(
      request,
      typeof env === "function" ? env() : env,
    );
    const body = Buffer.from(await response.arrayBuffer());
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(body);
  }

  const server = (tls ? https : http).createServer(
    {
      ...tls,
      headersTimeout: 8000,
      requestTimeout: 15000,
      connectionsCheckingInterval: 1000,
      keepAliveTimeout: 5000,
      maxHeaderSize: 16384,
    },
    (req, res) => {
      serve(req, res).catch(() => deny(res, 500));
    },
  );
  server.maxConnections = 96;
  server.maxRequestsPerSocket = 250;
  return server;
}

function start() {
  const {
    HOST = "127.0.0.1",
    PORT = "8787",
    PUBLIC_ORIGIN,
    WAKE_HASH,
  } = process.env;
  if (
    !/^[0-9]{1,5}$/.test(PORT) ||
    Number(PORT) > 65535 ||
    !["127.0.0.1", "::1", "0.0.0.0"].includes(HOST) ||
    (HOST === "0.0.0.0" && !PUBLIC_ORIGIN) ||
    (WAKE_HASH && !/^[a-f0-9]{64}$/.test(WAKE_HASH))
  ) {
    throw new Error("Invalid configuration.");
  }
  const room = openRoom();
  try {
    room.credentials();
    const server = createRelay({
      origin: PUBLIC_ORIGIN,
      env: () => ({ DB: room.DB, ...room.credentials(), WAKE_HASH }),
    });
    server.once("close", () => room.close());
    server.on("error", () => {
      console.error("서버 포트와 바인딩 설정을 확인하세요.");
      process.exitCode = 1;
      server.close();
    });
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.once(signal, () => server.close());
    }
    server.listen(Number(PORT), HOST, () => {
      console.log("AgentRoom relay ready on port " + server.address().port);
    });
  } catch (error) {
    room.close();
    throw error;
  }
}

if (import.meta.main) {
  try {
    start();
  } catch {
    console.error(
      "서버 설정과 방 초기화를 확인하세요. 처음 실행할 때만 node admin.mjs init을 사용하세요.",
    );
    process.exitCode = 1;
  }
}

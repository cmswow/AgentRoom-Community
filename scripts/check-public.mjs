// Review the exact Git index, including tracked files that .gitignore would hide.
// Report categories, never the content of a match.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { realpathSync } from "node:fs";
import { TextDecoder } from "node:util";

const cwd = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
function git(args, input) {
  const p = spawnSync("git", args, {
    cwd,
    input,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (p.status !== 0) throw Error("Unable to read Git index");
  return p.stdout;
}
if (
  realpathSync(
    resolve(git(["rev-parse", "--show-toplevel"]).toString().trim()),
  ) !== cwd
)
  throw Error("Run from a dedicated project checkout");
const files = git(["ls-files", "--stage", "-z"])
  .toString()
  .split("\0")
  .filter(Boolean);
if (files.length === 0) throw Error("Nothing staged");
const hits = [];
const rootFiles = new Set([
  ".gitattributes",
  ".gitignore",
  "AgentRoom.cmd",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "PRIVACY.md",
  "THIRD-PARTY-NOTICES.txt",
  "package-lock.json",
  "package.json",
  "tsconfig.json",
  "vitest.config.mts",
  "CHANGELOG.md",
]);
const folders =
  /^(?:native\/(?:android|web|windows)|docs|scripts|relay|src|tests|public\/icons)\//;
const excluded =
  /(?:^|\/)(?:[.]env(?:[.][^/]*)?|[.]data|[.]git|[.]openai|[.]wrangler|[.]agentroom|[.]native-deps|[.]ssh|node_modules|artifacts|bin|obj|build|dist|coverage|release|backups?|logs?|credentials?[^/]*[.]json|secrets?[^/]*|[^/]*(?:token|password|keystore)[^/]*[.](?:json|txt|xml))(?:\/|$)/i;
const format =
  /(?:[.](?:cs|csproj|tsx?|mts|mjs|ps1|gs|java|xml|sql|json|md|css|html|ya?ml|svg|png)|\/(?:Dockerfile|Caddyfile|[.]dockerignore|LICENSE))$/;
const allowedPng =
  /^(?:public\/icons\/(?:192|512)|docs\/images\/[a-z0-9-]+)[.]png$/;
const rules = [
  ["home directory", /(?:[a-z]:[\\/]+users[\\/]+|\/(?:home|Users)\/)[\w.-]+/i],
  [
    "private deployment",
    /[.]chatgpt[.]site\b|[.]workers[.]dev\b|[.]supabase[.]co\b/i,
  ],
  ["credentials in URL", /https?:\/\/[^\s/"<>]+:[^\s/"<>]+@/i],
  ["private key", /-{5}BEGIN [A-Z0-9 ]*PRIVATE KEY-{5}/],
  [
    "provider credential",
    /\b(?:sk-[\w-]{16,}|gh[pours]_[a-z0-9]{24,}|github_pat_\w{30,}|AIza[\w-]{30,}|ya29[.][\w.-]{18,}|xox[baprs]-[\w-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/i,
  ],
  ["bearer value", /\bBearer[ \t]+[A-Za-z0-9./_=+-]{24,}/i],
  [
    "inline secret",
    /["']?(?:ownerKey|dotMcpKey|access_token|refresh_token|api[_-]?key|client_secret|password|wake_reader)["']?\s*[:=]\s*["'][a-z0-9/_+.-]{18,}["']/i,
  ],
  ["JWT", /eyJ[\w-]{12,}[.]eyJ[\w-]{12,}[.][\w-]{10,}/],
];
const paths = new Set();
for (const entry of files) {
  const m = /^(100644|100755) ([0-9a-f]+) 0\t([A-Za-z0-9._/-]+)$/.exec(entry);
  if (!m) throw Error("Non-regular, unmerged or unexpected file in index");
  const [, , oid, name] = m;
  const fail = (rule) => hits.push([name, rule]);
  if (paths.has(name.toLowerCase())) fail("case collision");
  paths.add(name.toLowerCase());
  if (
    excluded.test(name) ||
    (!rootFiles.has(name) && !(folders.test(name) && format.test(name)))
  )
    fail("unapproved path or extension");
  const b = git(["cat-file", "blob", oid]);
  if (!b.length || b.length > 2_000_000) {
    fail("size");
    continue;
  }
  if (allowedPng.test(name)) {
    // No EXIF, text annotations, other metadata or trailing bytes in screenshots.
    let p = 8,
      last = "";
    if (b.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
      fail("PNG signature");
    while (p + 12 <= b.length && last !== "IEND") {
      last = b.subarray(p + 4, p + 8).toString("ascii");
      if (!["IHDR", "pHYs", "IDAT", "IEND"].includes(last))
        fail("PNG metadata");
      p += 12 + b.readUInt32BE(p);
    }
    if (p !== b.length || last !== "IEND") fail("PNG structure");
    continue;
  }
  let value;
  try {
    value = new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    fail("binary file");
    continue;
  }
  if (value.includes("\0") || name.endsWith(".png")) fail("binary content");
  for (const [rule, re] of rules) if (re.test(value)) fail(rule);
  // Third-party notices must preserve upstream author contact information.
  if (name !== "THIRD-PARTY-NOTICES.txt") {
    for (const [, host] of value.matchAll(
      /[\w.+-]+@([\w.-]+[.][a-z]{2,})\b/gi,
    )) {
      if (!/(?:^|[.])(?:example[.](?:com|org|net)|invalid)$/i.test(host))
        fail("email address");
    }
  }
  for (const line of value.split("\n")) {
    if (
      /[a-f0-9]{64}/i.test(line) &&
      !(
        name === "scripts/prepare-webview.ps1" &&
        /^[$]\w+ = Get-VerifiedNugetArchive /.test(line)
      )
    ) {
      fail("unverified key-sized hex value");
      break;
    }
  }
  if (name === "package-lock.json") {
    for (const dep of Object.values(JSON.parse(value).packages)) {
      if (
        dep.resolved &&
        (!dep.resolved.startsWith("https://registry.npmjs.org/") ||
          !dep.integrity)
      )
        fail("unverified npm source");
    }
  }
}
if (hits.length) {
  for (const [path, rule] of hits) console.error(path + " — " + rule);
  process.exitCode = 1;
} else
  console.log(
    "PASS public index, " +
      files.length +
      " files. Review the diff and release artifacts separately.",
  );

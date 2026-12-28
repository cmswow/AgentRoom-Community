// Run from the repository root after npm ci and the verified WebView2 setup.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
const text = (path) =>
  readFileSync(path, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trim();
const sections = ["AgentRoom Community 1.7 · Third-party notices"];
function notice(name, file) {
  sections.push(name + "\n\n" + text(file));
}
notice("Thinking Loader (affectUI)", "src/components/ui/LICENSE");
notice("Tailwind CSS (generated styles)", "node_modules/tailwindcss/LICENSE");
notice(
  "Microsoft.NETCore.App.Host.win-x64 10.0.16",
  ".native-deps/dotnet-LICENSE.TXT",
);
notice(
  ".NET apphost package notices",
  ".native-deps/dotnet-THIRD-PARTY-NOTICES.TXT",
);
notice(
  "Microsoft.Web.WebView2 1.0.4443.33",
  ".native-deps/webview/LICENSE.txt",
);
notice("Microsoft.Web.WebView2 notices", ".native-deps/webview/NOTICE.txt");
const deps = JSON.parse(text("package-lock.json")).packages;
for (const [dir, entry] of Object.entries(deps)) {
  if (!dir || entry.dev) continue;
  const name = dir.split("node_modules/").at(-1);
  const license =
    name === "pretendard"
      ? "dist/LICENSE.txt"
      : readdirSync(dir).find((item) => /^licen[cs]e(\.|$)/i.test(item));
  if (!license) throw new Error("Missing license for " + name);
  notice(name + " " + entry.version, dir + "/" + license);
}
writeFileSync(
  "THIRD-PARTY-NOTICES.txt",
  sections.join("\n\n-----------------------\n\n") + "\n",
);
console.log("Notices generated:", sections.length - 1);

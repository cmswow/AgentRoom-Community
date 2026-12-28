import { build } from "esbuild";
import { mkdir, readFile, copyFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
const out = resolve("native/web/dist");
await mkdir(out + "/icons", { recursive: true });
await build({
  entryPoints: ["native/web/index.tsx"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "chrome110",
  platform: "browser",
  outfile: out + "/app.js",
  legalComments: "inline",
  define: {
    "process.env.NODE_ENV": '"production"',
    AGENTROOM_LICENSE: JSON.stringify(await readFile("LICENSE", "utf8")),
    AGENTROOM_PRIVACY: JSON.stringify(await readFile("PRIVACY.md", "utf8")),
    AGENTROOM_NOTICES: JSON.stringify(
      await readFile("THIRD-PARTY-NOTICES.txt", "utf8"),
    ),
  },
});
const input = resolve("src/app/globals.css");
// Ship three upstream Korean subsets. Uncommon glyphs fall back to system
// fonts without a network request.
const fonts = [
  ["Regular", "font.woff2", "100 539"],
  ["SemiBold", "font-semibold.woff2", "540 669"],
  ["Bold", "font-bold.woff2", "670 900"],
];
const css = (await readFile(input, "utf8")).replace(
  '@import "pretendard/dist/web/variable/pretendardvariable.css";',
  fonts
    .map(
      ([, file, weight]) =>
        `@font-face{font-family:"Pretendard Variable";font-weight:${weight};font-display:swap;src:url("./${file}") format("woff2");}`,
    )
    .join("\n"),
);
const result = await postcss([tailwind({ optimize: true })]).process(css, {
  from: input,
  to: out + "/app.css",
});
await writeFile(
  out + "/app.css",
  result.css + "\n" + (await readFile("native/web/pair.css", "utf8")),
);
await copyFile("native/web/index.html", out + "/index.html");
for (const [face, file] of fonts)
  await copyFile(
    `node_modules/pretendard/dist/web/static/woff2-subset/Pretendard-${face}.subset.woff2`,
    out + "/" + file,
  );
for (const file of ["192.png", "512.png", "brand.svg"])
  await copyFile("public/icons/" + file, out + "/icons/" + file);
console.log("Native web assets built.");

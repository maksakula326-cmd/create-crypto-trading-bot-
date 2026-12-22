/**
 * Builds a single-file web version of the Astra Desk: astra-desk.html
 * All JS/CSS is inlined — the file works by double-click, from a USB
 * stick, or hosted on any static hosting. LIVE mode fetches DexScreener
 * from the browser; without network/API it falls back to SIM.
 * Telegram alerts are unavailable in standalone mode (no server route),
 * which the dashboard already treats as a no-op.
 */
import * as esbuild from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "standalone", "dist");
mkdirSync(outDir, { recursive: true });

// Standalone CSS = main stylesheet without the Tailwind import
// (the desk uses only its own custom classes).
const globals = readFileSync(join(root, "src", "app", "globals.css"), "utf8");
const standaloneCss = globals
  .split("\n")
  .filter((line) => !line.includes('@import "tailwindcss"'))
  .join("\n");
writeFileSync(join(root, "standalone", "globals-standalone.css"), standaloneCss);

await esbuild.build({
  entryPoints: [join(root, "standalone", "entry.tsx")],
  bundle: true,
  minify: true,
  jsx: "automatic",
  format: "iife",
  platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  outdir: outDir,
  logLevel: "info",
});

let js = readFileSync(join(outDir, "entry.js"), "utf8");
let css = "";
try {
  css = readFileSync(join(outDir, "entry.css"), "utf8");
} catch {
  // esbuild may inline small CSS or emit under a different name in future versions
}

// Make sure the payload can never break out of the <script> tag.
js = js.replace(/<\/script/gi, "<\\/script");
css = css.replace(/<\/style/gi, "<\\/style");

const html = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Astra 6.3 Trading Desk — колесо из 10 агентов</title>
<meta name="description" content="Paper Trading Desk: колесо мем-токенов Solana, 10 агентов, вердикты BUY/BLOCK. LIVE-цены DexScreener, виртуальное исполнение." />
<style>
${css}
</style>
</head>
<body>
<div id="root"></div>
<script>
${js}
</script>
</body>
</html>
`;

const target = join(root, "astra-desk.html");
writeFileSync(target, html);
console.log(`Wrote ${target} (${(html.length / 1024).toFixed(0)} KB)`);

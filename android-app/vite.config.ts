import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const fromApp = (target: string) => path.resolve(dirname, "node_modules", target);

// The original PULSE UI lives in ../pulse-web (Next.js source). The Android app
// reuses it unchanged; only the /api/* layer is replaced by src/local-api.ts.
// Bare imports inside ../pulse-web would normally resolve node_modules by
// walking up from that directory, so alias the few packages it needs back to
// android-app/node_modules.
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: "@", replacement: path.resolve(dirname, "../pulse-web/src") },
      { find: "react", replacement: fromApp("react") },
      { find: "react-dom", replacement: fromApp("react-dom") },
      { find: /^tailwindcss$/, replacement: fromApp("tailwindcss/index.css") },
    ],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});

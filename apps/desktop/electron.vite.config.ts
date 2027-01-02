import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { coverage } from "../../tools/coverage/instrument.mjs";

const here = import.meta.dirname;

// The workspace packages ship TypeScript sources, so they're bundled into main and preload. Everything else in
// package.json stays external; @microsoft/copilot-sdk must, since it starts its bundled runtime from its package folder.
const bundleWorkspace = { exclude: ["@aria/core", "@aria/host", "@aria/protocol"] };

export default defineConfig({
  main: {
    plugins: [coverage("main")],
    build: {
      externalizeDeps: bundleWorkspace,
      rollupOptions: { input: { index: resolve(here, "src/main/index.ts") } },
    },
  },
  preload: {
    build: {
      externalizeDeps: bundleWorkspace,
      rollupOptions: {
        // The window's own, and the one for the page of an ARIA elsewhere, which gets much less.
        input: { index: resolve(here, "src/preload/index.ts"), elsewhere: resolve(here, "src/preload/elsewhere.ts") },
        // Sandboxed preload scripts must be CommonJS.
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: resolve(here, "src/renderer"),
    // The window's page, and the one other devices get from ARIA's own server (D109).
    build: { rollupOptions: { input: { index: resolve(here, "src/renderer/index.html"), web: resolve(here, "src/renderer/web.html") } } },
    plugins: [coverage("page"), react(), tailwindcss()],
  },
});

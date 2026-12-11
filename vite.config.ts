import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `--mode lite` (pnpm dev:lite / build:lite, used by tauri.lite.conf.json) builds Vesper Lite.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: { __LITE__: JSON.stringify(mode === "lite") },
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/target/**", "**/crates/**"] } },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  test: { environment: "jsdom" },
}));

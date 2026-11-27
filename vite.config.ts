import { defineConfig } from "vite";
import { resolve } from "node:path";

const host = process.env.TAURI_DEV_HOST;

// Entry pages: the operator UI (index.html), the display output (output.html), preferences (prefs.html), the Layout window (layout.html) and the Inputs window (inputs.html).
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        output: resolve(__dirname, "output.html"),
        prefs: resolve(__dirname, "prefs.html"),
        layout: resolve(__dirname, "layout.html"),
        inputs: resolve(__dirname, "inputs.html"),
      },
    },
  },
});

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // The CSP allows only our own files, a file embedded as a data: address would not load.
    assetsInlineLimit: 0,
    // The code is public anyway. Source maps make the published interface easier to inspect.
    sourcemap: true,
  },
  server: {
    proxy: { "/api": "http://127.0.0.1:8010" },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    restoreMocks: true,
    unstubGlobals: true,
  },
});

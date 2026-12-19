import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // CSP yalnızca kendi dosyalarımıza izin verir; küçük dosyalar da data: adresine gömülmez.
    assetsInlineLimit: 0,
    // Kod zaten açık. Kaynak haritası, yayındaki arayüzü incelemeyi kolaylaştırır.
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

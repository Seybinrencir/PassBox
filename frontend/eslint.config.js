import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const webCryptoMessage = "Web Crypto yalnızca src/crypto içinde çağrılır.";

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      reactHooks.configs.flat.recommended,
    ],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    // Şifreleme kodu tek klasörde kalır ki tamamı incelenebilsin.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/crypto/**"],
    rules: {
      "no-restricted-globals": ["error", { name: "crypto", message: webCryptoMessage }],
      "no-restricted-properties": [
        "error",
        ...["window", "self", "globalThis"].map((object) => ({
          object,
          property: "crypto",
          message: webCryptoMessage,
        })),
      ],
      "no-restricted-imports": [
        "error",
        { name: "hash-wasm", message: "hash-wasm yalnızca src/crypto içinde kullanılır." },
      ],
    },
  },
]);

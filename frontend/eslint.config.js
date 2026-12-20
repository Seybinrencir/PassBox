import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

const webCryptoMessage = "Web Crypto is called only in src/crypto.";

export default defineConfig([
  globalIgnores(["dist", "test-results"]),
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
    // Encryption code stays in a single folder, so that all of it can be reviewed.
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
        { name: "hash-wasm", message: "hash-wasm is used only in src/crypto." },
      ],
    },
  },
]);

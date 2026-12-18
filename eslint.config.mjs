import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Night Drive monitor (monitor/README.md): plain CommonJS scripts run by Node, outside the app.
  {
    files: ["monitor/**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // OCR library files copied from node_modules (scripts/copy-ocr-assets.mjs).
    "public/ocr/**",
    // Lens's build output (npm run build:extension).
    "extension/dist/**",
    // Local dot-folders (editor and tool settings) aren't app code.
    ".*/**",
  ]),
]);

export default eslintConfig;

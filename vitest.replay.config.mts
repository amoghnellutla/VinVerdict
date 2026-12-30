import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Only for `npm run replay` (scripts/replay.mjs): the ordinary test runs never pick up the runner. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)), "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)) } },
  test: { include: ["src/lib/audit/replay.run.ts"], environment: "node" },
});

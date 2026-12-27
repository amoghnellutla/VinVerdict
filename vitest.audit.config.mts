import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";

/**
 * The recommendation audit (`npm run audit:picks`): every *.audit.test.ts. With AUDIT_FAULT=<name> one fault from
 * src/lib/audit/faults.json is put into the code as it's loaded, in memory only (no file changes), to prove the audit
 * fails for it (`npm run audit:teeth`).
 */
type Fault = { name: string; file: string; from: string; to: string };
const root = fileURLToPath(new URL(".", import.meta.url));
const name = process.env.AUDIT_FAULT;
const fault = name ? (JSON.parse(readFileSync(`${root}/src/lib/audit/faults.json`, "utf8")) as Fault[]).find((f) => f.name === name) : null;
if (name && !fault) throw new Error(`No fault named ${name}`);
const inject: Plugin = {
  name: "audit-fault",
  enforce: "pre",
  transform(source, id) {
    if (!fault || !id.replace(/\\/g, "/").split("?")[0].endsWith(fault.file)) return null;
    const code = source.replace(/\r\n/g, "\n");
    if (code.split(fault.from).length !== 2) throw new Error(`Fault ${fault.name}: its text must be in ${fault.file} exactly once`);
    return code.replace(fault.from, () => fault.to);
  },
};
export default defineConfig({
  plugins: [inject],
  resolve: { alias: { "@": `${root}/src`, "server-only": `${root}/src/test/server-only-stub.ts` } },
  // Vitest keeps transformed files on disk by default: one run's fault would be served to the next (it was, Dec 26).
  test: { include: ["src/**/*.audit.test.ts"], environment: "node", fsModuleCache: false },
});

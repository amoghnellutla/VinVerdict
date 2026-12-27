// Does the recommendation audit notice when the code is wrong? Puts one fault at a time into the code (in memory:
// vitest.audit.config.mts) and requires the audit to fail for each, then to pass with none. Run: npm run audit:teeth,
// or for some of them: npm run audit:teeth -- <name> <name>. A fault's run stops at its first failing test, and reads only
// the test files that load the changed file; the two clean runs read every one.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

const all = JSON.parse(readFileSync(new URL("../src/lib/audit/faults.json", import.meta.url), "utf8"));
const only = process.argv.slice(2);
const unknown = only.filter((n) => !all.some((f) => f.name === n));
if (unknown.length) throw new Error(`No fault named ${unknown.join(", ")}`);
const faults = only.length ? all.filter((f) => only.includes(f.name)) : all;
const run = (fault) =>
  new Promise((done) => {
    const p = spawn(process.execPath, ["node_modules/vitest/vitest.mjs", ...(fault ? ["related", fault.file, "--run", "--bail=1"] : ["run"]), "--config", "vitest.audit.config.mts", `--maxWorkers=${fault ? 1 : 4}`], { env: { ...process.env, AUDIT_FAULT: fault?.name ?? "" } });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => done({ code, failed: Number(/Tests\s+(\d+) failed/.exec(out)?.[1] ?? 0), names: [...new Set([...out.matchAll(/^ FAIL .*> (.+)$/gm)].map((m) => m[1].trim()))], passed: Number(/(\d+) passed/.exec(/Tests.*/.exec(out)?.[0] ?? "")?.[1] ?? 0), broken: /Fault .* its text must be|No fault named/.test(out) }));
  });

const results = new Map();
const jobs = [...faults];
const before = await run(null);
await Promise.all([0, 1, 2, 3].map(async () => { for (let j = jobs.shift(); j !== undefined; j = jobs.shift()) results.set(j.name, await run(j)); }));
// Clean again afterwards: if a fault could leak from one run into the next, the results between would mean nothing.
const after = await run(null);
let ok = true;
for (const [when, r] of [["before", before], ["after", after]]) {
  const good = r.code === 0 && r.passed > 0;
  ok &&= good;
  console.log(`${good ? "ok  " : "FAIL"} no fault, ${when}: ${r.passed} passed, ${r.failed} failed`);
}
for (const f of faults) {
  const r = results.get(f.name);
  // Caught only by a failing test: a fault that no longer fits the code, or a crash with no test failing, isn't a catch.
  const caught = r.failed > 0 && !r.broken;
  ok &&= caught;
  console.log(`${caught ? "ok  " : "FAIL"} ${f.name}: ${r.broken ? "its text is no longer in the code, update faults.json" : r.failed ? "caught" : "no test failed"} (${f.about})${caught ? `\n       ${r.names.slice(0, 4).join("; ")}${r.names.length > 4 ? "; ..." : ""}` : ""}`);
}
process.exit(ok ? 0 : 1);

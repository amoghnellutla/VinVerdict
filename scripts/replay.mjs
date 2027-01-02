/**
 * Replays a private snapshot through the app's own decisions and accounts for every listing (src/lib/audit/replay.ts):
 *
 *   npm run replay -- <snapshot.json> [--vins file.json] [--rules nationwide,older] [--seed 1] [--sample 10] [--out .tmp/x.json] [--against .tmp/y.json] [--look .tmp/have-a-look-audit.md]
 *
 * Read only: the network and the database are shut and the clock stands at the snapshot's own time. The one file it can
 * write is --out, inside .tmp/ (never committed): it names real listings. What it prints is counts. --look also writes the
 * audit of "Have a look" (src/lib/searches/look-report.ts: years, models, miles, prices and keys only) and its numbers as
 * .json beside it, which the next one is compared with; it fails the replay when the surfaces disagree.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { relative, resolve } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const [file, ...rest] = process.argv.slice(2);
const opts = Object.fromEntries(rest.flatMap((x, i) => (x.startsWith("--") ? [[x.slice(2), rest[i + 1]]] : [])));
const fail = (m) => { console.error(m); process.exit(2); };
if (!file || !existsSync(file)) fail("Give the snapshot's path first.");
for (const k of ["out", "look"]) if (opts[k] && !/^\.tmp[\\/]/.test(relative(root, resolve(opts[k])))) fail(`--${k} has to be inside .tmp/.`);
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
const code = `${git("rev-parse", "--short=12", "HEAD")}${git("status", "--porcelain", "--untracked-files=no") ? "+changes" : ""}`;
const abs = (p) => (p ? resolve(p) : "");
const env = { ...process.env, REPLAY_FILE: abs(file), REPLAY_VINS: abs(opts.vins), REPLAY_RULES: opts.rules ?? "", REPLAY_SEED: opts.seed ?? "1", REPLAY_SAMPLE: opts.sample ?? "", REPLAY_OUT: abs(opts.out), REPLAY_LOOK: abs(opts.look), REPLAY_AGAINST: abs(opts.against), REPLAY_CODE: code };
const r = spawnSync(process.execPath, [resolve(root, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.replay.config.mts", "--disableConsoleIntercept", "--maxWorkers=1"], { cwd: root, env, stdio: ["ignore", "inherit", "inherit"] });
process.exit(r.status ?? 1);

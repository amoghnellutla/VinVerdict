/**
 * Asks the free AI services the same question production asks, once per fixed case (lib/ai/quality/cases), and keeps
 * what they said in .tmp/ (gitignored) for `score.ts`. Off by default; free, but rate-limited:
 *   AI_LIVE=1 AI_RUN=name npx vitest run src/lib/ai/quality/quality.live --silent=false
 * One request at a time, each case to one service in turn, never more than CAP requests in all runs together (counted
 * in .tmp/ai-live-count.json before each one is sent), and a service that answers "too many requests" isn't asked again.
 * Keys are read at run time from .env.local here or in the main checkout, and never printed. Held-out answers go to
 * their own file, so the others can be read without seeing them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { aiJson } from "@/lib/ai/client";
import { onlyFree, PROVIDERS, type ProviderId } from "@/lib/ai/providers";
import { analystMessages } from "@/lib/verdict/analyst";
import { CASES } from "./cases";
import type { Answer } from "./score";

const live = process.env.AI_LIVE === "1";
const CAP = 60;
const COUNT = ".tmp/ai-live-count.json";
/** Requests made so far today, kept between runs. */
function countSoFar(): Record<ProviderId | "all", number> {
  try {
    return JSON.parse(readFileSync(COUNT, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    return { all: 0, glm: 0, gemini: 0, groq: 0 };
  }
}
const PAUSE_MS = 9_000;

function loadKeys() {
  const main = dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
  const file = [".env.local", join(main, ".env.local")].find((f) => existsSync(f));
  for (const line of file ? readFileSync(file, "utf8").split(/\r?\n/) : []) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && /^(ZAI|GEMINI|GROQ)_API_KEY$/.test(m[1])) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

describe.skipIf(!live)("AI review quality, live", () => {
  it("asks once per case", async () => {
    loadKeys();
    mkdirSync(".tmp", { recursive: true });
    const run = (process.env.AI_RUN ?? "run").replace(/[^\w-]/g, "");
    const count: Record<ProviderId | "all", number> = countSoFar();
    const usable = PROVIDERS.filter((p) => onlyFree(p) && process.env[p.keyEnv]);
    const stopped = new Set<ProviderId>();
    const out: Answer[] = [];
    // Each case to one service in turn; one that didn't answer goes to the next service once, as production does.
    const queue = CASES.map((c, i) => ({ c, i, again: false }));
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { c, i, again } = job;
      const left = usable.filter((p) => !stopped.has(p.id));
      if (!left.length || count.all >= CAP) break;
      const p = left.find((x) => x.id === usable[i % usable.length].id) ?? left[i % left.length];
      count.all++;
      count[p.id]++;
      writeFileSync(COUNT, JSON.stringify(count));
      let status = 0;
      let raw: unknown = null;
      const at = Date.now();
      await aiJson({
        messages: analystMessages(c.facts, null), maxTokens: 1_400, deadlineMs: 22_000, providers: [p], health: new Map(),
        fetchImpl: async (u, o) => {
          const r = await fetch(u, o);
          status = r.status;
          return r;
        },
        validate: (x) => ((raw = x ?? null), x ? x : null),
      });
      if (status === 429 || status === 402 || status === 403) stopped.add(p.id);
      if (raw === null && !again) queue.push({ c, i: i + 2, again: true });
      out.push({ id: c.id, provider: p.id, status, ms: Date.now() - at, raw });
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    const held = new Set(CASES.filter((c) => c.heldOut).map((c) => c.id));
    writeFileSync(`.tmp/ai-${run}-dev.json`, JSON.stringify(out.filter((a) => !held.has(a.id)), null, 1));
    writeFileSync(`.tmp/ai-${run}-held.json`, JSON.stringify(out.filter((a) => held.has(a.id)), null, 1));
    console.log(JSON.stringify({ run, asked: out.length, count, stopped: [...stopped], status: out.map((a) => `${a.provider}:${a.status}${a.raw ? "" : ":no-json"}`) }));
    expect(count.all).toBeLessThanOrEqual(CAP);
  }, 900_000);
});

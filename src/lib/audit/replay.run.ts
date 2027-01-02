/** Run by scripts/replay.mjs only (vitest gives it the app's own imports). Nothing here can reach anything outside. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { dirname } from "node:path";
import { expect, it, vi } from "vitest";
import { NO_PREFS } from "@/lib/patient/prefs";
import { lookAudit } from "@/lib/searches/look-report";
import { whereOf } from "@/lib/searches/look-where";
import { codes, firstCodes, firstStop, offersOf, sample } from "./funnel";
import { replay, type ReplayFile, type Rules } from "./replay";

/** The last audit's numbers, or null when this is the first one. */
const before = (file: string) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
};

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));
const shut = (what: string) => () => { throw new Error(`The replay can't use ${what}`); };
vi.mock("@/lib/supabase/server", () => ({ createSupabase: () => { throw new Error("The replay can't use the database"); } }));
globalThis.fetch = shut("the network") as unknown as typeof fetch;
Socket.prototype.connect = shut("the network") as unknown as Socket["connect"];

const env = (k: string) => process.env[`REPLAY_${k}`] ?? "";
const text = (p: string) => readFileSync(p, "utf8");
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

it("replays a private file", async () => {
  expect(() => fetch("https://example.com")).toThrow("can't use the network");
  const raw = text(env("FILE"));
  const file = JSON.parse(raw) as ReplayFile;
  if (env("VINS")) file.vins = JSON.parse(text(env("VINS")));
  vi.useFakeTimers({ now: new Date(file.at), toFake: ["Date"] });
  const seed = Number(env("SEED")) || 1;
  const versions = {
    input: sha(raw + (env("VINS") ? text(env("VINS")) : "")), at: file.at, seed, code: env("CODE"),
    parser: sha(["src/lib/listing/parse.ts", "src/lib/deal/collect.ts", "src/lib/deal/cards.ts", "src/lib/profile/card.ts", "src/lib/profile/seeds.ts"].map(text).join("\n")),
    policy: sha(text("src/lib/profile/nationwide-sedan.v1.json")),
  };
  const kept: Record<string, unknown> = { versions };
  console.log(JSON.stringify(versions));
  let wrong = 0;
  for (const rules of (env("RULES") || "nationwide,older").split(",") as Rules[]) {
    const r = await replay(file, rules);
    wrong += r.wrong.length + r.observations.filter((t) => firstStop(t)?.code === "vanished").length;
    const offers = offersOf(r.observations);
    console.log(`\n== ${rules} (${r.policy}): outcomes ${JSON.stringify(r.outcomes)}, notes ${JSON.stringify(r.told)}`);
    for (const c of r.counts) console.log(`${c.unit}: ${c.in} in\n${c.rows.filter((x) => x.in).map((x) => `  ${x.step.padEnd(10)} in ${x.in}  passed ${x.passed}  excluded ${x.excluded}  pending ${x.pending}  duplicates ${x.duplicate}  errors ${x.error}`).join("\n")}`);
    console.log(`First stop of each offer: ${firstCodes(offers).slice(0, 25).map((x) => `${x.code} ${x.n}`).join(", ")}`);
    console.log(`Every block: ${codes(offers).slice(0, 40).map((x) => `${x.code} ${x.n}`).join(", ")}`);
    if (r.zero) console.log(`Requirements: ${JSON.stringify({ ...r.zero, sets: r.zero.sets.slice(0, 8) })}`);
    if (r.wrong.length) console.log(`DOESN'T ADD UP: ${r.wrong.join("; ")}`);
    if (env("LOOK")) {
      const decided = [...new Set([...r.decided.values()].map((v) => v.x))];
      const zip = file.searches.find((s) => s.zip)?.zip ?? null;
      const now = new Date(file.at);
      const to = env("RULES").includes(",") || !env("RULES") ? env("LOOK").replace(/\.md$/i, `-${rules}.md`) : env("LOOK");
      const numbers = to.replace(/\.md$/i, ".json");
      const a = lookAudit({
        decided, now, where: whereOf(decided.map((x) => ({ search: x.search, zip: file.searches.find((s) => s.id === x.search.id)?.zip ?? zip })), NO_PREFS, now), code: env("CODE"), data: `${rules} rules, input ${versions.input}`,
        was: before(numbers), tasks: file.line ?? null, recovered: null, budget: file.budget ?? null,
      });
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, a.md);
      writeFileSync(numbers, JSON.stringify(a.state));
      console.log(`Have a look: ${a.problems.length ? `FAILED, ${a.problems.length} problems` : "passed"}, ${JSON.stringify(a.state.counts)}`);
      wrong += a.problems.length;
    }
    // The samples to check by hand: at most this many of each kind for each source, always the same for one seed.
    const n = Number(env("SAMPLE")) || 0;
    const kind = (t: (typeof offers)[number]) => { const d = r.decided.get(t.id)?.x.decision; return !d || d.outcome === "excluded" ? "excluded" : d.outcome === "unavailable" || d.code === "offer-stale" || d.gates?.some((g) => g.id === "offer" && g.state === "pending") ? "stale" : "incomplete"; };
    const picked = n ? [...new Set(offers.map((t) => t.source))].sort().flatMap((source) => ["excluded", "incomplete", "stale"].flatMap((k) => sample(offers.filter((t) => t.source === source && kind(t) === k), n, seed).map((t) => ({ kind: k, ...t, reason: r.decided.get(t.id)?.x.decision.reason ?? null })))) : [];
    kept[rules] = { counts: r.counts, outcomes: r.outcomes, zero: r.zero, observations: r.observations, picked };
  }
  if (env("AGAINST")) {
    const old = JSON.parse(text(env("AGAINST"))) as Record<string, { observations: { id: string; blocks: { code: string }[] }[] }> & { versions: { input: string } };
    if (old.versions.input !== versions.input) throw new Error("The other replay was made from other inputs");
    for (const rules of Object.keys(kept).filter((k) => k !== "versions" && old[k])) {
      const was = new Map(old[rules].observations.map((t) => [t.id, t.blocks.map((b) => b.code).sort().join()]));
      const now = (kept[rules] as { observations: { id: string; blocks: { code: string }[] }[] }).observations;
      console.log(`${rules}: ${now.filter((t) => was.get(t.id) !== t.blocks.map((b) => b.code).sort().join()).length} of ${now.length} observations have other blocks than in the replay of ${JSON.stringify(old.versions)}`);
    }
  }
  if (env("OUT")) {
    mkdirSync(dirname(env("OUT")), { recursive: true });
    writeFileSync(env("OUT"), JSON.stringify(kept));
  }
  expect(wrong).toBe(0);
}, 300_000);

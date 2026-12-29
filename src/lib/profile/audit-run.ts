import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { onlyFree, PROVIDERS } from "@/lib/ai/providers";
import { carName } from "@/lib/deal/market";
import { getFuelPrices } from "@/lib/fuel/client";
import { NO_PREFS } from "@/lib/patient/prefs";
import type { Grouped } from "@/lib/searches/best";
import { listedKey, type Ledger } from "@/lib/searches/listed";
import type { SavedSearch } from "@/lib/searches/match";
import type { Reviewed } from "@/lib/searches/review";
import type { FoundListing } from "@/lib/searches/store";
import type { WorkItem } from "@/lib/searches/work";
import { getUsage, MONTHLY_LIMIT } from "@/lib/usage";
import { cleanDays, cleanMemo, cleanPages, cleanQuarantine, cleanStep, type AuditReport, type Skeptic } from "./audit-report";
import { auditCars, badOf, duplicateSends, keepWorst, keyOf, KINDS, memoAfter, metricsOf, missedDeals, planAudit, zero, type AuditCar, type AuditCase, type Kind, type Told } from "./auditor";
import { moneyContext } from "./context";
import { countDay, daysAfter, driftOf, quarantineAfter, selfTest } from "./drift";
import { evidenceOf, type Observation } from "./evidence";
import { readEvidence, saveEvidence } from "./evidence-store";
import { cleanGuard, cleanSettled, guardAfter, liveTrips, tripsOf, type Kept, type OwnerOk } from "./guard";
import { isProfileSearch, policyRev, type BuyerPolicy } from "./policy";
import { reviewSkeptically } from "./skeptic-ai";

/**
 * The nightly audit's server side (op "audit" of the collector's route). The PC asks for it once a day and carries what
 * one request leaves for the next: the plan, where it got to, the counts, and the memory for tomorrow. Each request
 * reads the cars again and stops before the server's limit. It writes one thing, observations through their own function,
 * and only when that table is there. No paid lookup, no note, no message: nothing here can send or spend.
 */
export type AuditIn = {
  db: SupabaseClient;
  hash: string;
  body: Record<string, unknown>;
  policy: BuyerPolicy;
  searches: SavedSearch[];
  /** Every stored car, reviewed and decided as the board does it. */
  decided: Grouped[];
  ledger: Ledger;
  work: WorkItem[] | null;
  /** Different accounts among the rows that came back for this key. */
  owners: number;
  /** The stored rows as they are, when a broken reader's words were left out of `decided`: the readers are measured on these. */
  rows: FoundListing[] | null;
  /** Searches whose rows weren't read to the end. */
  cut: number;
  ok: OwnerOk;
  started: number;
  now: Date;
};
/** Requests stop taking on cases here; the AI's look and the answer fit in what's left of the 60 seconds. */
const CASES_UNTIL = 38_000, AI_UNTIL = 50_000;
const OPENED = 16, KEPT_ASKED = 600, SAVED_CARS = 60;
/** Fifty states and DC. */
const PLACES = 51;

async function toldSoFar(db: SupabaseClient, hash: string): Promise<Told[] | null> {
  const { data, error } = await db.rpc("collector_outbox_told", { p_key_hash: hash });
  if (error || !Array.isArray(data)) return null;
  return data.flatMap((x): Told[] => {
    const t = x as Record<string, unknown>, at = typeof t.told_at === "string" && !Number.isNaN(Date.parse(t.told_at)) ? new Date(t.told_at).toISOString() : null;
    return at && typeof t.offer === "string" && typeof t.state === "string" && ["lead", "best", "fix"].includes(t.kind as string)
      ? [{ offer: t.offer, state: t.state, kind: t.kind as Told["kind"], price: typeof t.price === "number" ? t.price : null, url: typeof t.url === "string" ? t.url : null, at }] : [];
  });
}

const known = (os: Observation[], field: string) => os.find((o) => o.field === field && typeof o.value === "number")?.value as number | undefined;

export async function auditOp(i: AuditIn) {
  const { db, hash, now, policy, ledger } = i;
  const b = i.body;
  const step = cleanStep(b.step);
  const day = step?.day ?? now.toISOString().slice(0, 10);
  const memo = cleanMemo(b.memo);
  const gaps: string[] = [];

  // Every car's observations, from what's stored; the older ones of the cars that need them come after.
  const twins = new Map<string, Reviewed[]>();
  for (const g of i.decided) { const k = keyOf(g.r); twins.set(k, [...(twins.get(k) ?? []), g.r]); }
  const make = (g: Grouped, kept: Observation[] | null): AuditCar => ({ key: keyOf(g.r), name: carName(g.r.car) || "A car", r: g.r, decision: g.decision, observations: evidenceOf(g.r, { now, twins: twins.get(keyOf(g.r)), ledger, deep: g.deep, decision: g.decision, kept }).observations, kept: kept ?? [] });
  let cars = i.decided.map((g) => make(g, null));
  const told = await toldSoFar(db, hash);
  if (!told) gaps.push("Notes sent: not audited, their record isn't set up or couldn't be read");

  const byKey = (cs: AuditCar[]) => { const m = new Map<string, AuditCar>(); for (const c of cs) { const had = m.get(c.key); if (!had || (c.decision.outcome === "best" && had.decision.outcome !== "best")) m.set(c.key, c); } return m; };
  // The database only answers about cars asked for: every pick, every note, and bad news that isn't there any more.
  const stands = byKey(cars);
  const ask = [...new Set([...memo.picks.map((p) => p.key), ...(told ?? []).map((t) => t.offer.split("|")[0]), ...cars.filter((c) => c.decision.outcome === "best").map((c) => c.key), ...Object.keys(memo.bad).filter((k) => stands.has(k) && badOf(stands.get(k)!.observations).join() !== memo.bad[k].join())])].slice(0, KEPT_ASKED);
  const kept = ask.length ? await readEvidence(db, hash, ask) : null;
  if (kept?.state === "ok") {
    const want = new Set(ask);
    cars = cars.map((c, k) => (want.has(c.key) ? make(i.decided[k], kept.of(c.key)) : c));
    if (kept.damaged) gaps.push(`${kept.damaged} kept reading${kept.damaged === 1 ? " doesn't" : "s don't"} match what was written and ${kept.damaged === 1 ? "wasn't" : "weren't"} used`);
  } else if (kept) gaps.push(kept.state === "not-set-up" ? "Older readings weren't kept: their table isn't set up" : "Older readings couldn't be read");
  const map = byKey(cars);

  const plan: AuditCase[] = step?.plan ?? planAudit({ day, cars, memo, told, ledger });
  const counts = step?.counts ?? zero();
  if (!step) {
    const n = (f: (c: AuditCar) => boolean) => [...map.values()].filter(f).length;
    const all: Record<Kind, number> = { pick: plan.filter((c) => c.kind === "pick").length, alert: plan.filter((c) => c.kind === "alert").length, negative: n((c) => badOf(c.observations).length > 0), exclusion: n((c) => c.decision.outcome === "excluded"), blocked: n((c) => !!ledger.get(listedKey(c.r.url)) && ledger.get(listedKey(c.r.url))!.state !== "listed") };
    for (const k of KINDS) counts.tallies[k] = { ...counts.tallies[k], planned: plan.filter((c) => c.kind === k).length, all: Math.max(all[k], plan.filter((c) => c.kind === k).length) };
  }

  // The cost of every pick and noted car, worked out twice.
  const priced = new Set(plan.filter((c) => c.kind === "pick" || c.kind === "alert").map((c) => c.key));
  if (priced.size) {
    try {
      const zip = i.searches.find(isProfileSearch)?.zip ?? i.searches.find((s) => s.zip)?.zip ?? null;
      const money = moneyContext({ rows: i.decided.map((g) => g.r), prefs: NO_PREFS, zip, fuelPrice: (await getFuelPrices().catch(() => null))?.regular ?? null, now });
      for (const k of priced) { const c = map.get(k); if (c) { const m = money.of(c.r, { mpg: known(c.observations, "mpg") ?? null }); if (m.money) c.money = { mismatches: m.mismatches }; } }
    } catch (e) {
      console.error("audit money", String(e).slice(0, 160));
      gaps.push("Costs weren't worked out a second time tonight");
    }
  }

  const pages = new Map(cleanPages(b.pages, now).map((p) => [listedKey(p.url), p]));
  const went = auditCars(plan, { policy, now, cars: map, told, ledger, pages, memo }, counts, step?.next ?? 0, () => Date.now() - i.started > CASES_UNTIL);
  const release = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null;
  const was: Kept = { guard: cleanGuard(b.guard), settled: cleanSettled(b.settled) };
  const best = new Set([...map.values()].filter((c) => c.decision.outcome === "best").map((c) => c.key));
  const usage = await getUsage({ strict: true });
  const quota = usage ? (Object.keys(usage) as (keyof typeof usage)[]).map((name) => ({ name, used: usage[name], limit: MONTHLY_LIMIT[name] })) : null;
  if (!quota) gaps.push("The free lookups used this month couldn't be read");
  const trips = [...liveTrips({ owners: i.owners, freeAi: PROVIDERS.every(onlyFree), quota, paidSearch: i.searches.some((s) => isProfileSearch(s) && !!s.lastDealerRun) }), ...tripsOf([...went.counts.findings, ...duplicateSends(told)], best)];

  if (went.next < plan.length) {
    // A pause doesn't wait for the rest of the night.
    const g = guardAfter(was, trips, { now, release, done: false, ok: i.ok });
    return { more: true as const, step: { day, plan, next: went.next, counts: went.counts }, guard: g.guard, settled: g.settled };
  }

  // The whole night is in: what needs every car, the readers, and tomorrow's memory.
  const missed = missedDeals(memo, map, policy, now);
  const twice = duplicateSends(told);
  const goneMarked = [...map.values()].filter((c) => ledger.get(listedKey(c.r.url))?.state === "gone").length;
  const all = { ...went.counts, duplicates: { n: twice.length, of: (told ?? []).length }, blockedAsSold: { n: went.counts.findings.filter((f) => f.kind === "blocked-as-sold").length, of: goneMarked }, ...keepWorst([...went.counts.findings, ...twice, ...missed.findings], went.counts.more) };
  const today = countDay(i.rows ?? i.decided.map((g) => g.r), now), days = cleanDays(b.days);
  const alarms = [...selfTest(), ...driftOf(today, days)];
  const quarantine = quarantineAfter(cleanQuarantine(b.quarantine), alarms, today, days, now);
  const states = b.states && typeof b.states === "object" ? Object.fromEntries(Object.entries(b.states as Record<string, unknown>).slice(0, 60).filter((x): x is [string, string] => typeof x[1] === "string" && !Number.isNaN(Date.parse(x[1])))) : null;
  if (!states) gaps.push("How recently each state was read wasn't said by any run");
  const sources = Array.isArray(b.sources) ? b.sources.slice(0, 60).flatMap((x) => { const s = x as { id?: unknown; lastSuccess?: unknown }; return typeof s?.id === "string" ? [{ name: s.id.slice(0, 60), lastSuccess: typeof s.lastSuccess === "string" ? s.lastSuccess : null }] : []; }) : null;
  if (i.cut) gaps.push(`${i.cut} search${i.cut === 1 ? " holds" : "es hold"} more cars than could be read: the rest is unaudited`);
  const metrics = metricsOf({ cars, now, states, places: PLACES, sources, work: i.work, quota, missed: missed.rate });
  const guard = guardAfter(was, trips, { now, release, done: true, ok: i.ok });

  const skeptic: Skeptic[] = [];
  for (const c of [...map.values()].filter((x) => best.has(x.key)).slice(0, 3)) {
    const s = await reviewSkeptically({ vin: c.r.vin ?? c.r.car.vin ?? null, evidence: c.observations, policy, now, delivered: null, mpg: known(c.observations, "mpg") ?? null, alternatives: [] }, AI_UNTIL - (Date.now() - i.started));
    skeptic.push({ key: c.key, name: c.name, against: s.challenge.reject?.text ?? null, open: s.challenge.doubt?.text ?? null, other: s.challenge.alternative?.text ?? null, added: s.added.map((a) => a.text).slice(0, 3), by: s.by.status === "reviewed" ? `Code, and ${s.by.provider} (${s.by.model})${s.by.fallback ? ", not the first one asked" : ""}` : `Code only: ${s.by.why}` });
  }

  // Kept for good: the picks, the cars still being checked, and whatever got new bad news.
  const news = (c: AuditCar) => badOf(c.observations).join() !== (memo.bad[c.key] ?? []).join();
  const keep = [...map.values()].filter((c) => best.has(c.key) || c.decision.outcome === "checking" || news(c)).sort((x, y) => Number(best.has(y.key)) - Number(best.has(x.key)) || Number(news(y)) - Number(news(x)) || (x.key < y.key ? -1 : 1)).slice(0, SAVED_CARS);
  const saved = keep.length && Date.now() - i.started < AI_UNTIL + 4_000 ? await saveEvidence(db, hash, keep.map((c) => ({ about: c.key, observations: c.observations }))) : null;
  if (saved?.state === "ok" && saved.full) gaps.push("The room for older readings is full: only bad news is still added");

  // Tomorrow's sample, so the PC can open those pages before it's their turn: a few a run.
  const after = memoAfter(memo, plan, map, now);
  const turn = ["pick", "blocked", "exclusion", "alert"];
  const open = planAudit({ day: new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10), cars, memo: after, told, ledger }).filter((c) => c.url && turn.includes(c.kind) && map.has(c.key)).sort((x, y) => turn.indexOf(x.kind) - turn.indexOf(y.kind))
    .map((c) => map.get(c.key)!.r).filter((r, k, xs) => xs.findIndex((x) => listedKey(x.url) === listedKey(r.url)) === k).slice(0, OPENED)
    .map((r) => ({ url: r.url, expect: { year: r.car.year, model: r.car.model, vin: r.vin ?? r.car.vin } }));
  const audit: AuditReport = { rev: 1, day, at: now.toISOString(), state: "done", policy: policyRev(policy), release, counts: all, metrics, alarms, quarantine, skeptic, gaps };
  return { done: true as const, audit, memo: after, days: daysAfter(days, today, quarantine), quarantine, guard: guard.guard, settled: guard.settled, open };
}

/**
 * Has a site changed its pages under our readers? Two signs, both without asking the site anything more: a few known
 * pages are read again with today's code (`selfTest`), and what share of each source's new listings came with a VIN,
 * miles, a history section and the ad's words is compared with that source's own last two weeks (`driftOf`).
 *
 * A reader that fails is quarantined: what it read since then is kept as it is, but its good news and its numbers aren't
 * trusted (`setAside`); its bad news still counts, and so does everything read before. It's lifted when the source reads
 * well again, by the same measure. Pure; the daily counts are kept by the PC (tools/nightly_audit.py).
 */
import { readHistoryFacts, type HistoryFacts } from "@/lib/evidence/history-facts";
import { parseListing } from "@/lib/listing/parse";
import { classifyListingPage } from "@/lib/searches/listed";
import type { FoundListing } from "@/lib/searches/store";

export const FIELDS = ["vin", "miles", "history", "text"] as const;
export type Field = (typeof FIELDS)[number];
export type SourceDay = { day: string; n: number; got: Record<Field, number>; /** The source was quarantined that day: it says nothing about what's normal. */ off?: true };
export type Days = Record<string, SourceDay[]>;
export type Alarm = { source: string; kind: "fewer-fields" | "silent" | "known-page"; field: Field | null; text: string };
export type Quarantine = { source: string; field: Field; since: string; why: string };

export const DAYS_KEPT = 14;
const has: Record<Field, (r: FoundListing) => boolean> = { vin: (r) => !!(r.vin ?? r.car.vin), miles: (r) => (r.car.miles ?? 0) >= 100, history: (r) => !!r.car.history && !r.car.history.unread, text: (r) => !!r.car.adText };
const NAME: Record<Field, string> = { vin: "a VIN", miles: "miles", history: "a history section", text: "the ad's own words" };

/** What each source's listings first seen in the day before `now` came with. Counted once a listing, however many searches found it. */
export function countDay(rows: FoundListing[], now: Date): Record<string, SourceDay> {
  const from = now.getTime() - 86_400_000;
  const out: Record<string, SourceDay> = {};
  const seen = new Set<string>();
  for (const r of rows) {
    const t = Date.parse(r.firstSeen);
    if (!(t > from && t <= now.getTime()) || seen.has(r.url)) continue;
    seen.add(r.url);
    const d = (out[r.source] ??= { day: now.toISOString().slice(0, 10), n: 0, got: { vin: 0, miles: 0, history: 0, text: 0 } });
    d.n++;
    for (const f of FIELDS) if (has[f](r)) d.got[f]++;
  }
  return out;
}

const LEAST_TODAY = 10, LEAST_BEFORE = 20;
/** Each source today against its own days before. Too few listings to say on either side: nothing is said. */
export function driftOf(today: Record<string, SourceDay>, days: Days): Alarm[] {
  const out: Alarm[] = [];
  for (const [source, all] of Object.entries(days).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const now = today[source];
    const before = all.filter((d) => !d.off && d.day !== now?.day).slice(-DAYS_KEPT);
    const N = before.reduce((s, d) => s + d.n, 0);
    if (!now?.n) {
      if (before.length >= 3 && before.slice(-3).every((d) => d.n >= 5)) out.push({ source, kind: "silent", field: null, text: `${source}: no new listing today, after ${N} in the ${before.length} days before` });
      continue;
    }
    if (now.n < LEAST_TODAY || N < LEAST_BEFORE) continue;
    for (const field of FIELDS) {
      const was = before.reduce((s, d) => s + d.got[field], 0) / N, is = now.got[field] / now.n;
      const both = (was * N + is * now.n) / (N + now.n);
      const z = (was - is) / Math.sqrt(Math.max(1e-9, both * (1 - both) * (1 / N + 1 / now.n)));
      if (is <= was / 2 && was - is >= 0.3 && z > 3) out.push({ source, kind: "fewer-fields", field, text: `${source}: ${now.got[field]} of ${now.n} new listings came with ${NAME[field]}, against ${Math.round(was * 100)}% before` });
    }
  }
  return out;
}

/** Made-up pages in the shape the big sites print, each with what a working reader says about it. */
export const KNOWN_PAGES: { name: string; field: Field; ok: () => boolean }[] = [
  { name: "a dealer's listing", field: "miles", ok: () => { const p = parseListing("2016 Toyota Corolla LE\n$9,000\n80,412 miles\nVIN 2T1BURHE0GC000016\nAutomatic\nClean title"); return p.price === 9_000 && p.miles === 80_412 && p.year === 2016; } },
  { name: "a listing's VIN", field: "vin", ok: () => parseListing("2020 Toyota Camry LE\n$14,500\n61,000 miles\nVIN: 4T1B21FB0LU900001").vin?.length === 17 },
  { name: "a history section", field: "history", ok: () => { const f = readHistoryFacts("AutoCheck vehicle history\nNo accidents reported\n2 owners\nPersonal use"); return f?.accidents === 0 && f.provider === "AutoCheck"; } },
  { name: "a history section with an accident", field: "history", ok: () => { const f = readHistoryFacts("Carfax vehicle history\nAt least 1 accident or damage reported\n3 owners"); return !!f && (f.accidents === null || (f.accidents ?? 0) > 0 || !!f.damageReported); } },
  { name: "a page that's gone", field: "text", ok: () => classifyListingPage({ url: "https://dealer.example/used/1", status: 404, title: "Page not found", h1: "", main: "Page not found", n: 40 }).state === "gone" },
  { name: "a bot check", field: "text", ok: () => classifyListingPage({ url: "https://dealer.example/used/1", error: "a bot check" }).state === "unknown" },
];
export const selfTest = (pages = KNOWN_PAGES): Alarm[] =>
  pages.flatMap((p): Alarm[] => {
    let ok = false;
    try {
      ok = p.ok();
    } catch {
      // A reader that throws on a known page is as broken as one that misreads it.
    }
    return ok ? [] : [{ source: "*", kind: "known-page", field: p.field, text: `A known page is read wrong: ${p.name}` }];
  });

/** The quarantine after today: new alarms are added, one that reads well again (4 in 5 of what's normal) is lifted. */
export function quarantineAfter(was: Quarantine[], alarms: Alarm[], today: Record<string, SourceDay>, days: Days, now: Date): Quarantine[] {
  const on = (q: Pick<Quarantine, "source" | "field">) => alarms.some((a) => a.source === q.source && a.field === q.field);
  const well = (q: Quarantine) => {
    if (q.source === "*") return !on(q);
    const t = today[q.source], before = (days[q.source] ?? []).filter((d) => !d.off && d.day < q.since.slice(0, 10));
    const N = before.reduce((s, d) => s + d.n, 0);
    return !!t && t.n >= LEAST_TODAY && N > 0 && t.got[q.field] / t.n >= (0.8 * before.reduce((s, d) => s + d.got[q.field], 0)) / N;
  };
  const kept = was.filter((q) => on(q) || !well(q));
  // Everything the reader said in the day that raised the alarm is in doubt, not only what it says from now on.
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const added = alarms.filter((a): a is Alarm & { field: Field } => !!a.field && !kept.some((q) => q.source === a.source && q.field === a.field)).filter((a, k, xs) => xs.findIndex((b) => b.source === a.source && b.field === a.field) === k);
  return [...kept, ...added.map((a) => ({ source: a.source, field: a.field, since, why: a.text }))].slice(0, 40);
}
/** Today's counts filed, quarantined ones marked so a broken week never becomes the new normal. */
export function daysAfter(days: Days, today: Record<string, SourceDay>, quarantine: Quarantine[]): Days {
  const out: Days = { ...days };
  for (const [s, d] of Object.entries(today)) {
    const off = quarantine.some((q) => q.source === s || q.source === "*");
    out[s] = [...(out[s] ?? []).filter((x) => x.day !== d.day), off ? { ...d, off: true as const } : d].slice(-DAYS_KEPT - 7);
  }
  return Object.fromEntries(Object.entries(out).sort((a, b) => b[1].reduce((s, d) => s + d.n, 0) - a[1].reduce((s, d) => s + d.n, 0)).slice(0, 60));
}

type Detail = { damageDates?: string[]; auctions?: { date: string | null; sold: boolean }[]; serviceGap?: string; lien?: { state: string; date: string | null }; openRecalls?: number; battery?: { result: string | null }; uses?: string[]; previousOwners?: number; totalOwners?: number };
/** Only what a history summary says against the car, or that it wasn't read. More owners than any policy here takes is bad news too. */
function badOnly(h: HistoryFacts): HistoryFacts {
  const d = (h as HistoryFacts & { detail?: Detail }).detail;
  const some = <T>(xs: T[] | undefined) => (xs?.length ? xs : undefined);
  const detail = d && drop({ damageDates: some(d.damageDates), auctions: some(d.auctions?.filter((a) => a.sold)), serviceGap: d.serviceGap, lien: d.lien?.state === "reported" ? d.lien : undefined, openRecalls: d.openRecalls || undefined,
    battery: d.battery && ["fair", "poor", "failed"].includes(d.battery.result ?? "") ? d.battery : undefined, uses: some(d.uses), previousOwners: (d.previousOwners ?? 0) > 3 ? d.previousOwners : undefined, totalOwners: (d.totalOwners ?? 0) > 4 ? d.totalOwners : undefined });
  const bad = drop({ accidents: h.accidents === null || (h.accidents ?? 0) > 0 ? h.accidents : undefined, damageReported: h.damageReported, title: h.title === "branded" ? h.title : undefined, totalLoss: h.totalLoss, odometerProblem: h.odometerProblem,
    owners: (h.owners ?? 0) > 4 ? h.owners : undefined, use: some(h.use?.filter((u) => u !== "personal")), detail: detail && Object.keys(detail).length ? detail : undefined });
  return { ...drop({ provider: h.provider, asOf: h.asOf, channel: h.channel, vin: h.vin, seenAt: h.seenAt }), ...(Object.keys(bad).length ? bad : { unread: true as const }) } as HistoryFacts;
}
const drop = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** A row as it may be used: what a quarantined reader said since is "not read", its bad news stays. The stored row isn't changed. */
export function setAside<R extends FoundListing>(r: R, quarantine: Quarantine[]): R {
  const off = new Set(quarantine.filter((x) => (x.source === r.source || x.source === "*") && r.lastSeen >= x.since).map((x) => x.field));
  if (!off.size) return r;
  const car = { ...r.car };
  if (off.has("history")) {
    if (car.history) car.history = badOnly(car.history);
    if (car.cleanTitle === true) car.cleanTitle = null;
  }
  if (off.has("miles")) car.miles = null;
  return { ...r, car };
}

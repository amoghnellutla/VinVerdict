/**
 * What each search really covered, as the PC counted it (tools/coverage.py `summary`, kept with the run report), and whether a
 * search is missing. The second is worked out here from when searches finished, so it's said with the PC off: the page needs
 * nothing from it. Counts and codes only; a count nobody took is null and reads "unknown", never 0. Pure.
 */
import type { BudgetState, Jobs, RunCoverage, SourceWait } from "@/lib/profile/coverage";
import { nextSlot, slotId, slotNow, slotsBetween, slotTime } from "@/lib/profile/slots";
import type { CollectorRun } from "./collector-run";

// In the order a run works: his own searches, the nationwide search straight after them, then prices and dealers.
const LANES = ["camry", "accord", "other", "budget", "nationwide", "market", "dealer"] as const;
export type Lane = (typeof LANES)[number];
export const LANE_NAME: Record<Lane, string> = { camry: "Camry", accord: "Accord", budget: "Nationwide, low prices", nationwide: "Nationwide, every price", market: "Market prices", dealer: "Dealer search", other: "Other searches" };
const STATE_TEXT = {
  complete: "Read to the end", partial: "Partly read", blocked: "Blocked", failed: "Couldn't be read", "not-run": "Not searched this time", "switched-off": "Switched off", "no-search": "No active search",
  "cooling-down": "Left alone, as its sites asked", "pages-read": "Every planned page read", "not-part": "Not part of this search",
  read: "Read, but how much of each site isn't known", searched: "Searched", unknown: "Unknown: nothing was recorded",
} as const;
type State = keyof typeof STATE_TEXT;
const STOP_TEXT = {
  blocked: "showed a bot check", login: "asked to log in", "http-403": "refused the PC", "http-429": "asked the PC to slow down", timeout: "didn't load in time", "filter-mismatch": "changed the filters", "same-page": "showed the same page again",
  "redirected-first": "went back to page 1", "stuck-cursor": "stopped moving through its list", cap: "stops its list early", budget: "was left at this run's page limit", "save-failed": "was read but couldn't be saved", "incomplete-render": "didn't finish loading",
  "cursor-expired": "lost the saved place", unverified: "has paging nobody has checked yet", "cooling-down": "is being left alone for now",
} as const;
type Stop = keyof typeof STOP_TEXT;
const SITE: Record<string, string> = { truecar: "TrueCar", craigslist: "Craigslist", facebook: "Facebook", autolist: "Autolist", autotrader: "Autotrader", autotempest: "AutoTempest", carvana: "Carvana", offerup: "OfferUp", privateauto: "PrivateAuto", carmax: "CarMax", "cars.com": "Cars.com", cargurus: "CarGurus", ebay: "eBay", marketcheck: "MarketCheck", autodev: "Auto.dev" };
const SEVERITY = ["critical", "high", "medium", "low", "outside"] as const;
const MISSED_WHY = { unobserved: "no search ran", "skipped by hand": "you skipped it", "snoozed by hand": "you snoozed it" } as const;

type Count = number | null;
export type LaneRun = { lane: Lane; state: State; searches: Record<string, number>; pages: Count; distinct: Count; sent: Count; fit: Count; new: Count; failed: Count; waiting: Count; compared: Count; comparable: Count; deep: Count; last: string | null; slot: string | null; next: string | null };
export type RunLanes = {
  rev: 1; run: string; slot: string; version: string; late: Count; nationwide: "on" | "off" | "not-given" | "unknown"; pagesRecorded: boolean; lanes: LaneRun[];
  blocker: { lane: Lane; source: string; stop: Stop; searches: number; of: number; pages: number; pagesExpected: Count; next: string | null } | null;
  /** Search times that went by with no search before this one (the newest 40, and how many there were). */
  missed: { from: string | null; to: string | null; n: number; slots: { slot: string; why: keyof typeof MISSED_WHY }[] } | null;
  unseen: { offers: number; searches: number } | null;
  unknown: number;
  waiting: { ofThisRun: Count; ofEarlierRuns: Count; oldest: string | null } | null;
  defects: { cause: string; severity: (typeof SEVERITY)[number]; n: number }[];
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): Count => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? Math.min(v, 1_000_000) : null);
const pick = <T extends string>(v: unknown, from: readonly T[]): T | null => (from.includes(v as T) ? (v as T) : null);
const code = (v: unknown, max = 40) => (typeof v === "string" && v.length <= max && /^[a-z0-9][a-z0-9.:+_-]*$/.test(v) ? v : null);
const iso = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const slot = (v: unknown) => (typeof v === "string" && slotTime(v) ? v : null);

/** The summary as sent, checked: known lanes, states and codes, whole numbers, real times. Anything else is left out. Null when there's none. */
export function cleanLanes(raw: unknown, now = new Date()): RunLanes | null {
  const r = obj(raw);
  const at = slot(r.slot);
  const run = typeof r.run === "string" && /^\d{4}-\d\d-\d\d_\d{4,6}$/.test(r.run) ? r.run : null;
  if (r.rev !== 1 || !at || !run) return null;
  const past = (v: unknown) => { const t = iso(v); return t && Date.parse(t) <= now.getTime() + 300_000 ? t : null; };
  const seen = new Set<string>();
  const lanes = (Array.isArray(r.lanes) ? r.lanes.slice(0, 20) : []).flatMap((v): LaneRun[] => {
    const x = obj(v);
    const lane = pick(x.lane, LANES), state = pick(x.state, Object.keys(STATE_TEXT) as State[]);
    if (!lane || !state || seen.has(lane)) return [];
    seen.add(lane);
    const searches = Object.fromEntries(Object.entries(obj(x.searches)).slice(0, 10).flatMap(([k, n]) => (code(k) && num(n) ? [[k, num(n)!]] : [])));
    return [{ lane, state, searches, pages: num(x.pages), distinct: num(x.distinct), sent: num(x.sent), fit: num(x.fit), new: num(x.new), failed: num(x.failed), waiting: num(x.waiting), compared: num(x.compared), comparable: num(x.comparable), deep: num(x.deep), last: past(x.last), slot: slot(x.slot), next: iso(x.next) }];
  });
  if (!lanes.length) return null;
  const b = obj(r.blocker), m = obj(r.missed), w = obj(r.waiting), u = obj(r.unseen);
  const lane = pick(b.lane, LANES), stop = pick(b.stop, Object.keys(STOP_TEXT) as Stop[]), source = code(b.source);
  const slots = (Array.isArray(m.slots) ? m.slots.slice(-40) : []).flatMap((v) => { const x = obj(v), s = slot(x.slot), why = pick(x.why, Object.keys(MISSED_WHY) as (keyof typeof MISSED_WHY)[]); return s && why ? [{ slot: s, why }] : []; });
  return {
    rev: 1, run, slot: at, version: code(r.version) ?? "unknown", late: num(r.late), nationwide: pick(r.nationwide, ["on", "off", "not-given"] as const) ?? "unknown", pagesRecorded: r.pagesRecorded === true, lanes,
    blocker: lane && stop && source ? { lane, source, stop, searches: num(b.searches) ?? 0, of: num(b.of) ?? 0, pages: num(b.pages) ?? 0, pagesExpected: num(b.pagesExpected), next: iso(b.next) } : null,
    missed: slots.length ? { from: past(m.from), to: past(m.to), n: Math.max(slots.length, num(m.n) ?? 0), slots } : null,
    unseen: num(u.offers) && num(u.searches) ? { offers: num(u.offers)!, searches: num(u.searches)! } : null,
    unknown: num(r.unknown) ?? 0,
    waiting: r.waiting ? { ofThisRun: num(w.ofThisRun), ofEarlierRuns: num(w.ofEarlierRuns), oldest: past(w.oldest) } : null,
    defects: (Array.isArray(r.defects) ? r.defects.slice(0, 20) : []).flatMap((v) => { const x = obj(v), cause = code(x.cause), severity = pick(x.severity, SEVERITY), n = num(x.n); return cause && severity && n ? [{ cause, severity, n }] : []; }),
  };
}

// ---- Is a search missing? ----

/** How long a search has from its time on the clock before it counts as missing: it can start late and run an hour or more (the collector's own lock holds 3). */
export const SEARCH_HOURS = 3;
type Ran = { ranAt: string; report: Pick<CollectorRun, "pages" | "kind" | "lanes" | "coverage"> };
/** A run that searched and read something. Deep checks between searches, and a run that read no page, aren't a finished search. */
const finished = (r: Ran) => r.report.kind !== "work" && r.report.pages.some((p) => !p.error || p.read > 0);

export type Heartbeat = { last: string | null; /** The search times since then that nobody filled, newest last. */ missed: string[]; next: string };
/**
 * When the last search finished and which search times have gone by since. From stored run times and the clock alone. A search
 * that ends after the next one's time still counts for its own slot when its report names it.
 */
export function heartbeat(runs: Ran[], now = new Date()): Heartbeat {
  const next = nextSlot(now).toISOString();
  const last = runs.filter(finished).sort((a, b) => Date.parse(b.ranAt) - Date.parse(a.ranAt))[0];
  if (!last) return { last: null, missed: [], next };
  const from = slotTime(cleanLanes(last.report.lanes, now)?.slot ?? "") ?? slotNow(new Date(last.ranAt));
  const current = slotNow(now);
  const due = now.getTime() - current.getTime() >= SEARCH_HOURS * 3_600_000 && current.getTime() > from.getTime() ? [current] : [];
  return { last: last.ranAt, missed: [...slotsBetween(from, now), ...due].map(slotId), next };
}

// ---- In words ----

const EASTERN = { timeZone: "America/New_York" } as const;
/** "Thu, Jan 1, 7:32 PM" in New York, where he is. */
export const clockText = (at: string) => new Date(at).toLocaleString("en-US", { ...EASTERN, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;
const count = (n: Count) => (n == null ? "unknown" : n.toLocaleString("en-US"));
const site = (s: string) => SITE[s] ?? "One site";

export type LaneLine = { lane: Lane; name: string; state: string; tone: "plain" | "warn" | "muted"; detail: string; last: string };
/** The nationwide search's part of the run as a whole, and how long each site's searches have gone unread. */
export type NationView = { say: string; round: string; waits: { site: string; text: string; tone: "plain" | "warn" }[] };
export type SearchedView = { head: string; tone: "warn" | "plain"; missed: string | null; lanes: LaneLine[]; nation: NationView | null; note: string | null; blocker: string | null; next: string; audit: string; file: string };

function laneLine(x: LaneRun): LaneLine {
  const parts: string[] = [];
  if (x.distinct != null && x.pages != null) parts.push(`${many(x.distinct, "different offer")} on ${many(x.pages, "page")}`);
  if (x.sent != null) parts.push(x.fit != null ? `${count(x.fit)} of ${count(x.sent)} offers ${x.lane === "market" ? "kept for prices" : "fit"}` : `${many(x.sent, "offer")} sent`);
  if (x.comparable) parts.push(`${count(x.compared)} of ${count(x.comparable)} compared on price`);
  if (x.failed) parts.push(`${count(x.failed)} not saved or not readable`);
  if (x.waiting) parts.push(`${count(x.waiting)} waiting for room`);
  const off = x.state === "switched-off" || x.state === "no-search";
  return {
    lane: x.lane, name: LANE_NAME[x.lane], state: STATE_TEXT[x.state], tone: off ? "muted" : ["blocked", "failed", "not-run", "unknown"].includes(x.state) ? "warn" : "plain",
    detail: off ? (x.state === "switched-off" ? "Nothing was searched for it. That isn't a result of no cars." : "") : parts.length ? `${parts.join(", ")}.` : "",
    last: x.last ? `Last worked ${clockText(x.last)}` : off ? "" : "No success recorded yet",
  };
}

/** Hours as read: days from three days on. */
const span = (h: number) => (h >= 72 ? many(Math.round(h / 24), "day") : h >= 1 ? many(Math.round(h), "hour") : "under an hour");
const less = (a: Jobs, b?: Jobs): Jobs => {
  const n = (k: "planned" | "read" | "failed" | "refused" | "left") => Math.max(0, a[k] - (b?.[k] ?? 0));
  return { planned: n("planned"), read: n("read"), failed: n("failed"), refused: n("refused"), left: n("left"), ...(a.toEnd == null ? {} : { toEnd: Math.max(0, a.toEnd - (b?.toEnd ?? 0)) }) };
};
/** A time still to come. One that went by with the PC off isn't said as if it were. */
const ahead = (t: string | null, now: Date): t is string => !!t && Date.parse(t) > now.getTime();
/** One word for the nationwide search's planned pages. A page that failed is never a success. */
function pagesState(j: Jobs, said?: BudgetState): State {
  if (j.read && j.read === j.planned) return j.toEnd === j.planned ? "complete" : "pages-read";
  if (j.read) return "partial";
  if (said === "cooling-down") return said;
  return j.failed + j.refused ? "failed" : "not-run";
}
const pagesText = (j: Jobs) => [`${count(j.read)} of ${many(j.planned, "planned page")} read`, ...(j.toEnd ? [`${count(j.toEnd)} to the end of ${j.toEnd === 1 ? "its" : "their"} list`] : []), ...(j.failed ? [`${count(j.failed)} showed nothing`] : []), ...(j.refused ? [`${count(j.refused)} refused`] : []), ...(j.left ? [`${count(j.left)} left for later`] : [])].join(", ");

/** The nationwide search's two lines as it counted its own pages, over what the offers alone say about them. */
function nationLines(c: RunCoverage, ranAt: string, lanes: RunLanes | null, now: Date): LaneLine[] {
  const b = c.budget, rest = less(c.jobs, b?.jobs), of = (lane: Lane) => lanes?.lanes.find((x) => x.lane === lane);
  const line = (lane: Lane, j: Jobs, state: State, more: string[], last: string | null): LaneLine => {
    const x = of(lane), fit = x?.sent != null && x.fit != null ? [`${count(x.fit)} of ${count(x.sent)} offers fit`] : [], compared = x?.comparable ? [`${count(x.compared)} of ${count(x.comparable)} compared on price`] : [];
    return {
      lane, name: LANE_NAME[lane], state: STATE_TEXT[state], tone: ["failed", "not-run", "cooling-down"].includes(state) ? "warn" : "plain",
      detail: `${[...(j.planned ? [pagesText(j)] : []), ...fit, ...compared, ...more].join(". ")}.`.replace(/^\.$/, ""), last: last ? `Last worked ${clockText(last)}` : "No success recorded yet",
    };
  };
  const low = b && line("budget", b.jobs, pagesState(b.jobs, b.state), [
    ...(b.jobs.read ? [`${many(b.cars.cars, "car")} read, ${count(b.cars.saved)} new saved, ${many(b.cars.opened, "listing")} opened`] : []), ...(b.waiting ? [`${many(b.waiting, "listing")} wait${b.waiting === 1 ? "s" : ""} to be opened`] : []),
    ...(ahead(b.nextRetry, now) ? [`The first of its sites can be asked again after ${clockText(b.nextRetry)}`] : ahead(b.next, now) ? [`Its next turn is about ${clockText(b.next)}`] : []),
  ], b.lastSuccess);
  return [...(low ? [low] : []), line("nationwide", rest, pagesState(rest), [], rest.read ? ranAt : of("nationwide")?.last ?? null)];
}

const waitText = (w: SourceWait, ranAt: string, now: Date) => {
  const g = w.regions, parts = [
    w.never >= w.jobs ? `none of its ${many(w.jobs, "search", "searches")} has been read yet` : `read ${span(w.typical ?? 0)} ago typically, ${span(w.worst ?? 0)} at the longest${w.never ? `; ${count(w.never)} of ${many(w.jobs, "search", "searches")} never yet` : ""}`,
    ...(g ? [g.never >= g.total ? `none of its ${many(g.total, "region")} yet` : `regions: ${span(g.typical ?? 0)} typically, ${span(g.worst ?? 0)} at the longest${g.never ? `, ${count(g.never)} of ${count(g.total)} never` : ""}`] : []),
    // A turn that's "now" for the run that said it: none of them was waiting.
    ...(ahead(w.retry, now) ? [`left alone until ${clockText(w.retry)}`] : !w.next ? ["the last one waiting isn't due within 15 days"] : Date.parse(w.next) <= Date.parse(ranAt) ? ["none is waiting for its turn"] : ahead(w.next, now) ? [`the last one waiting gets its turn about ${clockText(w.next)}`] : []),
  ];
  return `${parts.join("; ")}.`;
};
function nationView(c: RunCoverage, ranAt: string, now: Date): NationView {
  const r = c.round, whole = c.reach === "complete" ? "Every planned list was read to its end" : c.reach === "none" ? "No page of it could be read" : "It covered part of what was planned, not the whole country";
  return {
    // Two things: how far the PC got with its list, and how much of the sites that list covered.
    say: `${c.worker === "finished" ? `The PC got to the end of its nationwide list${c.jobs.left ? `, leaving out ${many(c.jobs.left, "page")} whose site had refused it` : ""}` : "The PC stopped before the end of its nationwide list"}. ${whole}: ${pagesText(c.jobs)}.`,
    round: r.total ? `This round has read ${count(r.read)} of ${many(r.total, "nationwide search", "nationwide searches")}${ahead(r.next, now) ? `; the last ones get their turn about ${clockText(r.next)}` : ""}.` : "",
    waits: (c.waits ?? []).filter((w) => w.jobs).map((w) => ({ site: SITE[w.id] ?? w.id, text: waitText(w, ranAt, now), tone: w.never >= w.jobs || ahead(w.retry, now) ? "warn" as const : "plain" as const })),
  };
}

/** The line that stays visible while the summary is closed, and everything under it. `nationOn`: whether the nationwide search is on now; the newest run may be from before it was. */
export function searchedView(runs: Ran[], now = new Date(), nationOn = false): SearchedView {
  const beat = heartbeat(runs, now);
  const newest = runs.filter((r) => r.report.kind !== "work").sort((a, b) => Date.parse(b.ranAt) - Date.parse(a.ranAt))[0];
  const lanes = newest ? cleanLanes(newest.report.lanes, now) : null;
  const b = lanes?.blocker ?? null;
  // A time that went by with the PC off isn't said as if it were still to come.
  const again = !b?.next ? "" : Date.parse(b.next) > now.getTime() ? ` It's asked again after ${clockText(b.next)}.` : " It's asked again at the next search.";
  const blocker = b ? `${site(b.source)} ${STOP_TEXT[b.stop]} (${LANE_NAME[b.lane]}, ${b.searches} of ${many(b.of, "search", "searches")} not read to the end${b.pagesExpected ? `, ${b.pages} of ${b.pagesExpected} pages reached` : ""}).${again}` : null;
  const n = beat.missed.length;
  const cov = newest?.report.coverage ?? null;
  const without = !cov && lanes?.nationwide !== "on" && lanes?.nationwide !== "not-given";
  const laneLines = (lanes?.lanes ?? []).map(laneLine);
  const own: LaneLine[] = cov ? nationLines(cov, newest!.ranAt, lanes, now) : newest && nationOn && without
    ? [{ lane: "nationwide", name: "Nationwide", state: STATE_TEXT["not-part"], tone: "muted", detail: `${lanes?.nationwide === "off" ? "It was switched off then, so nothing was missed or failed. " : ""}It's on now: the next search takes it right after your own.`, last: "" }] : [];
  // Turned on since: one line says so, in place of two that say it's off.
  const shown = [...laneLines.filter((x) => !own.some((o) => o.lane === x.lane) && !(own[0]?.tone === "muted" && x.lane === "budget")), ...own].sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane));
  const head = !beat.last ? "No finished search is on record yet" : n ? `No search has finished since ${clockText(beat.last)}` : `Last search finished ${clockText(beat.last)}`;
  const view = {
    head, tone: n || !beat.last ? ("warn" as const) : ("plain" as const),
    missed: n ? `${many(n, "search", "searches")} ${n === 1 ? "was" : "were"} due since then (${beat.missed.slice(-4).map((s) => clockText(slotTime(s)!.toISOString())).join("; ")}${n > 4 ? "; and earlier ones" : ""}). New cars may have been missed. The PC may be off or asleep.` : null,
    lanes: shown, nation: cov ? nationView(cov, newest!.ranAt, now) : null,
    note: lanes ? null : newest ? "The last search was made by an older collector, which doesn't say what each search covered." : null,
    blocker, next: `${clockText(beat.next)}, if the PC is on`,
  };
  return { ...view, audit: auditText(view, lanes, cov, runs, now), file: `vinverdict-search-audit-${lanes?.slot ?? slotId(slotNow(now))}.md` };
}

/** The nationwide search in the file: every number the page's words rest on. */
function nationAudit(c: RunCoverage, v: NationView): string[] {
  const h = (n: number | null) => (n == null ? "none read" : String(n)), b = c.budget;
  const row = (what: string) => (w: SourceWait) => `| ${[what, SITE[w.id] ?? w.id, w.jobs, w.never, h(w.typical), h(w.worst), ...(w.regions ? [w.regions.total, w.regions.never, h(w.regions.typical), h(w.regions.worst), w.regions.oldest.join(" ") || "-"] : Array(5).fill("-")), w.models ? `${w.models.asked} of ${w.models.total}` : "-", w.next ?? "not within 15 days", w.retry ?? "-"].join(" | ")} |`;
  const waits = [...(c.waits ?? []).map(row("All")), ...(b?.waits ?? []).map(row("Low prices"))];
  return [
    "", v.say, ...(v.round ? [v.round] : []), `List: ${c.worker}. Coverage: ${c.reach}. Cars: ${count(c.cars.read)} read, ${count(c.cars.saved)} saved, ${count(c.cars.noRoom)} over the room there was, ${count(c.cars.ruledOut)} ruled out by their own ad.`,
    ...(b ? [`Low prices: up to $${count(b.max)}, ${b.state}. Last read: every sedan ${b.general ?? "never"}, hybrids ${b.hybrid ?? "never"}, other models ${b.others ?? "never"}. ${many(b.waiting, "listing")} waiting to be opened, ${count(b.noPrice)} more with no price on the card.`] : ["This collector doesn't say what its low-price searches did."]),
    ...(waits.length ? ["", "Hours since each site's searches were last read and saved. One never read has no hours, so it's counted apart.", "", "| Searches | Site | How many | Never read | Typical | Longest | Regions | Never read | Typical | Longest | Waited longest | Models asked for | Last one's turn | Left alone until |", `|${"---|".repeat(14)}`, ...waits] : ["How long each site has waited isn't known: this collector doesn't say."]),
  ];
}

/** The same as a file he can keep or hand to a coding agent: counts and codes, no car, link or name. */
function auditText(v: Omit<SearchedView, "audit" | "file">, x: RunLanes | null, cov: RunCoverage | null, runs: Ran[], now: Date): string {
  const out = ["# VinVerdict search audit", "", `Made ${now.toISOString()}. Times below are Eastern unless they end in Z.`, "", `${v.head}.${v.missed ? ` ${v.missed}` : ""}`, `Next search: ${v.next}.`];
  if (v.blocker) out.push(`Main blocker: ${v.blocker}`);
  if (v.note) out.push("", v.note);
  const own = v.lanes.filter((l) => l.lane === "budget" || l.lane === "nationwide");
  if (x) {
    out.push("", `## Search ${x.run} (${x.slot}, collector ${x.version})`, "");
    if (x.late) out.push(`It started ${(x.late / 3600).toFixed(1)} hours after its slot began.`);
    out.push({ on: "The nationwide search is on.", off: "The nationwide search is switched off, and its low-price searches with it. That isn't a result of zero cars.", "not-given": "The nationwide search is on, but the collector on the PC is too old to be given it.", unknown: "Whether the nationwide search is on isn't known." }[x.nationwide]);
    out.push("A run works in this order: your own searches, the nationwide search straight after them, then market prices.");
    if (!x.pagesRecorded) out.push("This run kept no record of its pages, so how much of each site it read is unknown.");
    out.push("", "| Search | State | Different offers on its pages | Sent | Fit | New | Compared | Deep checks done | Last success | Slot |", "|---|---|---|---|---|---|---|---|---|---|");
    for (const l of x.lanes) out.push(`| ${[LANE_NAME[l.lane], STATE_TEXT[l.state], ...(l.state === "switched-off" || l.state === "no-search" ? Array(6).fill("-") : [count(l.distinct), count(l.sent), count(l.fit), count(l.new), l.comparable == null ? "unknown" : `${count(l.compared)} of ${count(l.comparable)}`, count(l.deep)]), l.last ?? "none recorded", l.slot ?? "-"].join(" | ")} |`);
    out.push("", "Searches overlap, so the rows don't add up to a number of cars.");
    if (x.missed) out.push("", `Before this search, ${many(x.missed.n, "search time")} went by: ${x.missed.slots.map((s) => `${s.slot} (${MISSED_WHY[s.why]})`).join(", ")}.`);
    if (x.unseen) out.push(`${many(x.unseen.offers, "offer")} known to be unseen, over ${many(x.unseen.searches, "search", "searches")} whose site gives an exact total.`);
    if (x.unknown) out.push(`${many(x.unknown, "gap")} can't be measured.`);
    if (x.waiting) out.push(`Waiting for a deep check: ${count(x.waiting.ofThisRun)} from this run, ${count(x.waiting.ofEarlierRuns)} from earlier runs, the oldest since ${x.waiting.oldest ?? "unknown"}.`);
    out.push("", "## Defects", "", ...(x.defects.length ? x.defects.map((d) => `- ${d.severity}: ${d.cause} (${d.n})`) : ["None found."]));
  }
  if (own.length && (cov || own[0].state === STATE_TEXT["not-part"])) out.push("", "## The nationwide search", "", ...own.map((l) => `- ${l.name}: ${l.state}. ${l.detail}${l.last ? ` ${l.last}.` : ""}`));
  if (cov) out.push(...nationAudit(cov, v.nation!));
  out.push("", "## Searches on record", "", ...runs.filter((r) => r.report.kind !== "work").slice(0, 20).map((r) => {
    const bad = r.report.pages.filter((p) => p.error).length, c = r.report.coverage;
    return `- ${new Date(r.ranAt).toISOString()}: ${many(r.report.pages.length, "page line")}${bad ? `, ${bad} with an error` : ""}${finished(r) ? "" : ", read nothing"}${c ? `; nationwide: list ${c.worker}, coverage ${c.reach}, ${c.jobs.read} of ${c.jobs.planned} pages read` : r.report.lanes?.nationwide === "off" ? "; nationwide switched off" : "; no nationwide part"}`;
  }), "", "The full record, with every search, defect and example, stays on the PC: the collector's runs folder, coverage-<slot>-<run>.md and agent-findings.md.");
  return `${out.join("\n")}\n`;
}

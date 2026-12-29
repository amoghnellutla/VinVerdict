/**
 * The nightly quality audit of the nationwide profile (the owner's sections 4 and 9). Pure: ./audit-run gathers what it
 * needs and ./guard acts on what it finds. It decides nothing about a car and changes no rule or setting.
 *
 * What it goes through each night (`planAudit`): every car ever recommended, every alert sent, every car whose bad news
 * changed or went away, at least 10 left-out cars of every source that has them, and a turn of the offers that couldn't
 * be opened. Each is checked twice, and the two are counted apart:
 * - replayed: today's records judged again by a check written apart from the site's own (./independent);
 * - re-read: the stored price, miles, VIN, title and accident held against the listing's own page, when the PC opened it.
 * A car neither could be done for is "unaudited", with why. It's never counted as right. Every number has what it's out of.
 */
import { parseListing } from "@/lib/listing/parse";
import type { Decision } from "@/lib/searches/eligibility";
import { classifyListingPage, listedKey, type Ledger, type PageEvidence } from "@/lib/searches/listed";
import type { Reviewed } from "@/lib/searches/review";
import { listingKey } from "@/lib/searches/run-view";
import type { WorkItem } from "@/lib/searches/work";
import { digest, originKey, standing, type Observation } from "./evidence";
import { independentCheck, type Independent } from "./independent";
import type { BuyerPolicy } from "./policy";
import type { Mismatch } from "./recompute";

// ---- what is audited ----

export const KINDS = ["pick", "alert", "negative", "exclusion", "blocked"] as const;
export type Kind = (typeof KINDS)[number];
export type AuditCase = { kind: Kind; key: string; url: string | null; /** When it was recommended or told, and at what price. */ at: string | null; price: number | null };
/** One car as the site has it now. `key`: its VIN, else its listing. */
export type AuditCar = {
  key: string; name: string; r: Reviewed; decision: Decision; observations: Observation[];
  /** Every kept reading, copies and all: the first time something was read is what a pick is held to. */
  kept: Observation[];
  money?: { mismatches: Mismatch[] } | null;
};
export type Told = { offer: string; state: string; kind: "lead" | "best" | "fix"; price: number | null; url: string | null; at: string };
/** What one night hands the next. The PC keeps it (tools/nightly_audit.py); it holds keys, codes and counts, no listing text. */
export type Memo = {
  picks: { key: string; url: string; at: string; price: number }[];
  /** Per car, the bad news on file, each as a short code. */
  bad: Record<string, string[]>;
  /** Left-out cars audited before: at what price, and why. */
  out: Record<string, { at: string; price: number; code: string }>;
};
export const NO_MEMO: Memo = { picks: [], bad: {}, out: {} };

export const keyOf = (r: Pick<Reviewed, "vin" | "car" | "url">) => (r.vin ?? r.car.vin ?? "").toUpperCase() || listingKey(r.url);
export const SAMPLE = 10;
/** Bad news as a code that stays the same when the record is only dated again. */
const badCode = (o: Observation) => digest(`${o.field}|${originKey(o)}|${o.value}`).slice(0, 8);
export const badOf = (all: Observation[]): string[] => {
  const fields = [...new Set(all.filter((o) => o.adverse && o.scope === "vehicle").map((o) => o.field))];
  return [...new Set(fields.flatMap((f) => standing(all, f).adverse.filter((o) => o.scope === "vehicle").map(badCode)))].sort().slice(0, 12);
};
/** The site couldn't open it, or stopped seeing it. */
export const unseen = (r: Reviewed, ledger: Ledger) => {
  const e = ledger.get(listedKey(r.url));
  return e?.state === "unknown" ? "blocked" : r.gone || e?.state === "gone" ? "gone" : r.maybeSold ? "missing" : null;
};

export function planAudit(i: { day: string; cars: AuditCar[]; memo: Memo; told: Told[] | null; ledger: Ledger }): AuditCase[] {
  const by = new Map<string, AuditCar>();
  // One row a car, the best answer it has: a car recommended in one search is audited as recommended.
  const rank = (c: AuditCar) => ["best", "review", "checking", "excluded", "unavailable"].indexOf(c.decision.outcome);
  for (const c of [...i.cars].sort((a, b) => rank(a) - rank(b) || (a.r.url < b.r.url ? -1 : 1))) if (!by.has(c.key)) by.set(c.key, c);
  const cars = [...by.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  const of = (kind: Kind, c: AuditCar): AuditCase => ({ kind, key: c.key, url: c.r.url, at: null, price: c.r.price });
  const out: AuditCase[] = [];

  const earlier = new Map(i.memo.picks.map((p) => [p.key, p]));
  for (const t of i.told ?? []) if (t.kind === "best") { const k = t.offer.split("|")[0]; if (!earlier.has(k) || t.at < earlier.get(k)!.at) earlier.set(k, { key: k, url: t.url ?? by.get(k)?.r.url ?? "", at: t.at, price: t.price ?? 0 }); }
  for (const p of earlier.values()) out.push({ kind: "pick", key: p.key, url: p.url || null, at: p.at, price: p.price || null });
  for (const c of cars) if (c.decision.outcome === "best" && !earlier.has(c.key)) out.push(of("pick", c));
  for (const t of i.told ?? []) if (t.kind !== "fix") out.push({ kind: "alert", key: t.offer.split("|")[0], url: t.url, at: t.at, price: t.price });

  for (const [key, was] of Object.entries(i.memo.bad).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const c = by.get(key);
    if (!c || badOf(c.observations).join() !== was.join()) out.push({ kind: "negative", key, url: c?.r.url ?? null, at: null, price: c?.r.price ?? null });
  }
  for (const c of cars) if (!(c.key in i.memo.bad) && badOf(c.observations).length) out.push(of("negative", c));

  // The same day gives the same sample; the next day another one.
  const turn = (c: AuditCar) => digest(`${i.day}|${c.key}`);
  const left = cars.filter((c) => c.decision.outcome === "excluded" && c.decision.code !== "passed");
  for (const source of [...new Set(left.map((c) => c.r.source))].sort()) for (const c of left.filter((x) => x.r.source === source).sort((a, b) => (turn(a) < turn(b) ? -1 : 1)).slice(0, SAMPLE)) out.push(of("exclusion", c));

  const shut = cars.filter((c) => unseen(c.r, i.ledger));
  const from = shut.length ? (Math.floor(Date.parse(i.day) / 86_400_000) * SAMPLE) % shut.length : 0;
  for (const c of [...shut.slice(from), ...shut.slice(0, from)].slice(0, SAMPLE)) out.push(of("blocked", c));
  return out;
}

// ---- one case ----

export type FindingKind = "false-best" | "late-bad-news" | "missed-bad-news" | "vanished-bad-news" | "field-differs" | "wrong-vin" | "money-mismatch" | "duplicate-send" | "not-corrected" | "blocked-as-sold" | "wrongly-left-out" | "missed-deal";
export type AuditFinding = { kind: FindingKind; case: Kind | "live"; key: string; name: string; url: string | null; text: string };
export type CaseResult = { kind: Kind; key: string; replayed: boolean; reread: boolean; /** Why nothing could be said. */ unaudited: string | null; wrong: boolean; recovered: boolean; corrected: "yes" | "no" | "waiting" | null; findings: AuditFinding[] };
export type PageRead = PageEvidence & { at: string };
export type AuditContext = {
  policy: BuyerPolicy;
  now: Date;
  cars: Map<string, AuditCar>;
  told: Told[] | null;
  ledger: Ledger;
  /** Pages the PC opened again, by listing (`listedKey`). */
  pages: Map<string, PageRead>;
  memo: Memo;
  /** Another answer written apart (a labelled set, lib/profile/reference in tests): held to as well when it's given. */
  reference?: (c: AuditCar) => Independent["outcome"] | null;
};

type Reread = { state: "same" | "differs" | "gone" | "unread"; wrongVin: boolean; bad: string[]; diffs: string[]; why: string };
/** The stored fields against the listing's own page. Only what the page really shows is held to: a field it doesn't show proves nothing. */
export function reread(r: Reviewed, page: PageRead | undefined): Reread {
  const none = (why: string): Reread => ({ state: "unread", wrongVin: false, bad: [], diffs: [], why });
  if (!page) return none("its page wasn't opened");
  const c = classifyListingPage({ ...page, expect: { year: r.car.year, model: r.car.model, vin: r.vin ?? r.car.vin } });
  if (c.state === "unknown") return none(`its page couldn't be read (${c.why})`);
  // A redirect to the dealer's other cars says nothing about this one.
  if (c.state === "gone" && /inventory search/.test(c.signal ?? "")) return none("its page couldn't be read (sent to the dealer's other cars)");
  if (c.state === "gone") return { state: "gone", wrongVin: false, bad: [], diffs: [], why: c.signal ?? "taken down" };
  const p = parseListing([page.url, page.title, page.h1, page.main].filter(Boolean).join("\n"));
  const vin = (r.vin ?? r.car.vin)?.toUpperCase() ?? null;
  const diffs: string[] = [], bad: string[] = [];
  const wrongVin = !!(vin && p.vin && p.vin !== vin);
  if (wrongVin) diffs.push(`VIN ${vin} is stored, its page shows ${p.vin}`);
  else {
    const usd = (n: number) => `$${n.toLocaleString("en-US")}`;
    if (p.price != null && p.price !== r.price) diffs.push(`${usd(r.price)} is stored, its page says ${usd(p.price)}`);
    if (p.miles != null && r.car.miles != null && Math.abs(p.miles - r.car.miles) > 100) diffs.push(`${r.car.miles.toLocaleString("en-US")} miles are stored, its page says ${p.miles.toLocaleString("en-US")}`);
    if (p.titleStatus !== "clean" && p.titleStatus !== "unknown") bad.push(`its page says ${p.titleStatus} title`);
    if (p.accident === "reported") bad.push("its page reports an accident");
  }
  return { state: diffs.length || bad.length ? "differs" : "same", wrongVin, bad, diffs, why: "" };
}

/** Exclusions the records themselves can settle. The rest (his own limits, a price, a deep check's words) this check can't judge. */
const BY_RECORD = new Set(["branded", "accident-rule", "policy-fail"]);
const JUDGED_GATES = new Set(["body", "year", "transmission", "mpg", "title", "accidents", "owners", "use", "auction", "service", "battery"]);
type Gated = Decision & { gates?: { id: string; state: string }[] };
const CORRECT_WITHIN = 12 * 3_600_000;

export function auditOne(c: AuditCase, x: AuditContext): CaseResult {
  const car = x.cars.get(c.key);
  const out: CaseResult = { kind: c.kind, key: c.key, replayed: false, reread: false, unaudited: null, wrong: false, recovered: false, corrected: null, findings: [] };
  const add = (kind: FindingKind, text: string, wrong = true) => {
    out.findings.push({ kind, case: c.kind, key: c.key, name: car?.name ?? c.key, url: car?.r.url ?? c.url, text });
    out.wrong ||= wrong;
  };
  if (!car) {
    if (c.kind === "negative") add("vanished-bad-news", "It had bad news on file and isn't stored any more: if it's listed again, nothing would say so");
    return { ...out, unaudited: "it isn't stored any more" };
  }
  const { r, decision } = car;
  const vin = (r.vin ?? r.car.vin)?.toUpperCase() ?? null;
  const own = independentCheck(car.observations, x.policy, { vin, now: x.now });
  const page = reread(r, x.pages.get(listedKey(r.url)));
  out.reread = page.state !== "unread";
  if (page.wrongVin) add("wrong-vin", page.diffs[0]);
  const live = decision.outcome === "best";

  if (c.kind === "pick" || c.kind === "alert") {
    out.replayed = true;
    // When a thing was first read, not when it was last seen again.
    const first = new Map<string, string>();
    for (const o of [...car.kept, ...car.observations]) if (!first.has(o.hash) || o.observedAt < first.get(o.hash)!) first.set(o.hash, o.observedAt);
    const facts = new Map(car.observations.map((o) => [o.id, o]));
    const known = own.against.map((f) => ({ f, at: f.ids.map((id) => facts.get(id)).filter((o): o is Observation => !!o).map((o) => first.get(o.hash)!).sort()[0] ?? null }));
    const before = c.at ? known.filter((k) => k.at && k.at <= c.at!) : [];
    const late = known.filter((k) => !before.includes(k));
    if (before.length) add("false-best", `${before[0].f.text}. That was on file when it was ${c.kind === "pick" ? "recommended" : "sent to the phone"}`);
    else if (live && own.outcome !== "best") add("false-best", `It's recommended now, and the second check says ${[...own.against, ...own.split, ...own.missing][0]?.text ?? "it was taken down"}`);
    else if (late.length) add("late-bad-news", `${late[0].f.text}. That came after it was ${c.kind === "pick" ? "recommended" : "sent"}`, false);
    const ref = x.reference?.(car) ?? null;
    if (live && ref && ref !== "best" && !before.length) add("false-best", `It's recommended, and the labelled answer is ${ref}`);
    if (page.bad.length && !own.against.length) add(live ? "false-best" : "missed-bad-news", `${page.bad[0]}, and that isn't stored`);
    if (page.diffs.length && !page.wrongVin) add("field-differs", page.diffs.join("; "));
    if (live && page.state === "gone") add("field-differs", `It's recommended, and its page says it's gone (${page.why})`);
    if (car.money?.mismatches.length) add("money-mismatch", `Two workings-out of its cost differ on ${car.money.mismatches.map((m) => m.field).join(", ")}`, live || c.kind === "alert");
    // An alert whose car turned bad needs its correction, within half a day.
    if (c.kind === "alert" && (own.against.length || own.outcome === "gone") && x.told) {
      const fixed = x.told.some((t) => t.kind === "fix" && t.offer.startsWith(`${c.key}|`) && t.at > (c.at ?? ""));
      const since = [...known.map((k) => k.at ?? ""), own.outcome === "gone" ? car.observations.find((o) => o.field === "listed" && o.adverse)?.observedAt ?? "" : ""].filter(Boolean).sort()[0];
      out.corrected = fixed ? "yes" : since && x.now.getTime() - Date.parse(since) < CORRECT_WITHIN ? "waiting" : "no";
      if (out.corrected === "no") add("not-corrected", `It was sent to the phone, ${own.against[0]?.text ?? "its listing is gone"}, and no correction followed`);
    }
  } else if (c.kind === "negative") {
    out.replayed = true;
    const was = x.memo.bad[c.key] ?? [], is = badOf(car.observations);
    const fixed = [...new Set(car.observations.map((o) => o.field))].some((f) => standing(car.observations, f).corrected.length);
    if (was.length && !is.length && !fixed) add("vanished-bad-news", "Its bad news isn't on file any more, and no correction says why");
    if (is.length && live) add("false-best", "It's recommended with bad news on file");
    if (page.bad.length && !is.length) add("missed-bad-news", `${page.bad[0]}, and that isn't stored`);
  } else if (c.kind === "exclusion") {
    const failed = ((decision as Gated).gates ?? []).filter((g) => g.state === "fail").map((g) => g.id);
    const code: string = decision.code;
    const judged = BY_RECORD.has(code) && (code !== "policy-fail" || (failed.length > 0 && failed.every((id) => JUDGED_GATES.has(id))));
    if (judged) {
      out.replayed = true;
      if (!own.against.length && !own.split.length) add("wrongly-left-out", `It's left out ("${decision.reason.slice(0, 120)}"), and nothing on file says so`);
    } else if (!out.reread) out.unaudited = `left out for a reason only the site's own rules judge (${decision.code})`;
    if (page.diffs.length && !page.wrongVin) add("field-differs", page.diffs.join("; "));
  } else {
    const e = x.ledger.get(listedKey(r.url));
    if (!out.reread) out.unaudited = `it still can't be opened: ${page.why}`;
    else if (page.state !== "gone") {
      out.recovered = true;
      if (e?.state === "gone" || r.gone) add("blocked-as-sold", "It was marked as taken down, and its page still shows it");
    }
  }
  if (!out.replayed && !out.reread && !out.unaudited) out.unaudited = page.why;
  return out;
}

// ---- the night's count ----

export type Tally = { /** Cars of this kind there are, and how many were picked for tonight. */ all: number; planned: number; replayed: number; reread: number; /** Replayed, re-read or both. */ checked: number; unaudited: number; wrong: number };
/** `n` out of `of`. Out of 0 means nothing was there to measure: it isn't a good score. */
export type Rate = { n: number; of: number };
export type Counts = { tallies: Record<Kind, Tally>; recovered: Rate; blockedAsSold: Rate; corrected: Rate; duplicates: Rate; findings: AuditFinding[]; more: number; why: Record<string, number> };
export const zero = (): Counts => ({ tallies: Object.fromEntries(KINDS.map((k) => [k, { all: 0, planned: 0, replayed: 0, reread: 0, checked: 0, unaudited: 0, wrong: 0 }])) as Record<Kind, Tally>, recovered: { n: 0, of: 0 }, blockedAsSold: { n: 0, of: 0 }, corrected: { n: 0, of: 0 }, duplicates: { n: 0, of: 0 }, findings: [], more: 0, why: {} });

/** What stops the profile comes first, so a long list never pushes it out. */
const WORST: FindingKind[] = ["false-best", "duplicate-send", "money-mismatch", "wrong-vin", "missed-bad-news", "vanished-bad-news", "not-corrected", "blocked-as-sold", "missed-deal", "wrongly-left-out", "late-bad-news", "field-differs"];
export const FINDINGS = 30;
export function keepWorst(all: AuditFinding[], more = 0): Pick<Counts, "findings" | "more"> {
  const one = all.filter((f, k, xs) => xs.findIndex((g) => g.kind === f.kind && g.key === f.key && g.text === f.text) === k);
  const sorted = [...one].sort((a, b) => WORST.indexOf(a.kind) - WORST.indexOf(b.kind) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { findings: sorted.slice(0, FINDINGS), more: more + Math.max(0, sorted.length - FINDINGS) };
}

/** Goes through the cases from `from` until `stop` says there's no time left. Returns where to go on. */
export function auditCars(cases: AuditCase[], x: AuditContext, was: Counts = zero(), from = 0, stop: () => boolean = () => false): { counts: Counts; next: number } {
  const c = structuredClone(was);
  const found = [...c.findings];
  let k = from;
  for (; k < cases.length && !stop(); k++) {
    const r = auditOne(cases[k], x);
    const t = c.tallies[r.kind];
    if (r.replayed) t.replayed++;
    if (r.reread) t.reread++;
    if (r.replayed || r.reread) t.checked++;
    if (r.unaudited) {
      t.unaudited++;
      const why = r.unaudited.replace(/\(.*\)$/, "").trim().slice(0, 80);
      if (why in c.why || Object.keys(c.why).length < 8) c.why[why] = (c.why[why] ?? 0) + 1;
    }
    if (r.wrong) t.wrong++;
    if (r.kind === "blocked" && r.reread) {
      c.recovered.of++;
      if (r.recovered) c.recovered.n++;
    }
    if (r.corrected === "yes" || r.corrected === "no") {
      c.corrected.of++;
      if (r.corrected === "yes") c.corrected.n++;
    }
    found.push(...r.findings);
  }
  return { counts: { ...c, ...keepWorst(found, c.more) }, next: k };
}

/** The same note told twice about one offer. The note's state is its whole news: the same state is the same note. */
export function duplicateSends(told: Told[] | null): AuditFinding[] {
  const n = new Map<string, Told[]>();
  for (const t of told ?? []) n.set(`${t.offer}\n${t.kind}\n${t.state}`, [...(n.get(`${t.offer}\n${t.kind}\n${t.state}`) ?? []), t]);
  return [...n.values()].filter((x) => x.length > 1).map((x) => ({ kind: "duplicate-send" as const, case: "alert" as const, key: x[0].offer.split("|")[0], name: x[0].offer.split("|")[0], url: x[0].url, text: `The same note was sent ${x.length} times` }));
}

/** Cars left out on an earlier night that could be bought now, at the same price: what changed is our answer, not the offer. */
export function missedDeals(memo: Memo, cars: Map<string, AuditCar>, policy: BuyerPolicy, now: Date): { rate: Rate; findings: AuditFinding[]; cheaper: number } {
  const out: AuditFinding[] = [];
  let of = 0, cheaper = 0;
  for (const [key, was] of Object.entries(memo.out)) {
    const c = cars.get(key);
    if (!c || c.r.gone || c.r.maybeSold) continue;
    of++;
    if (c.decision.outcome === "excluded" || c.decision.outcome === "unavailable") continue;
    const own = independentCheck(c.observations, policy, { vin: c.r.vin ?? null, now });
    if (own.against.length || own.split.length) continue;
    if (c.r.price < was.price) cheaper++;
    else out.push({ kind: "missed-deal", case: "exclusion", key, name: c.name, url: c.r.url, text: `Left out on ${was.at.slice(0, 10)} (${was.code}), and nothing speaks against it now at the same price` });
  }
  return { rate: { n: out.length, of }, findings: out, cheaper };
}

// ---- the metrics ----

export type Metrics = {
  /** How long ago each state was last read; null when no run said. */
  regions: { read: number; of: number; behind: number; never: number; worstHours: number | null } | null;
  /** Each source's last read that really brought something. */
  sources: { name: string; lastSuccess: string | null }[];
  queue: { waiting: number; oldestHours: number | null } | null;
  quota: { name: string; used: number; limit: number }[] | null;
  noFees: Rate;
  checked: Rate;
  wrongVin: Rate;
  missed: Rate;
  /** Cars found only away from the main source: what it alone would have missed. */
  outside: Rate & { main: string | null };
  /** Why the cars that aren't recommended aren't, most common first. */
  reasons: { code: string; n: number }[];
  best: number;
};
export const REGION_BEHIND_HOURS = 72;
export function metricsOf(i: { cars: AuditCar[]; now: Date; states: Record<string, string> | null; places: number; sources: { name: string; lastSuccess: string | null }[] | null; work: WorkItem[] | null; quota: Metrics["quota"]; missed: Rate }): Metrics {
  const age = (at: string) => (i.now.getTime() - Date.parse(at)) / 3_600_000;
  const hours = Object.values(i.states ?? {}).map(age).filter((h) => h >= 0);
  const here = i.cars.filter((c) => !c.r.gone && !c.r.maybeSold);
  const cars = [...new Map([...here].reverse().map((c) => [c.key, c])).values()];
  const bySource = new Map<string, Set<string>>();
  for (const c of here) bySource.set(c.r.source, (bySource.get(c.r.source) ?? new Set()).add(c.key));
  const main = [...bySource].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))[0] ?? null;
  // The last time a source gave a listing, when no run says it: a listing read is the proof.
  const seen = new Map<string, string>();
  for (const c of i.cars) if ((seen.get(c.r.source) ?? "") < c.r.lastSeen) seen.set(c.r.source, c.r.lastSeen);
  const open = cars.filter((c) => !["excluded", "unavailable"].includes(c.decision.outcome));
  const waiting = i.work?.filter((w) => w.state === "queued");
  const codes = new Map<string, number>();
  for (const c of cars) if (c.decision.outcome !== "best") codes.set(c.decision.code, (codes.get(c.decision.code) ?? 0) + 1);
  return {
    regions: i.states ? { read: hours.length, of: i.places, behind: hours.filter((h) => h > REGION_BEHIND_HOURS).length, never: i.places - hours.length, worstHours: hours.length ? Math.round(Math.max(...hours)) : null } : null,
    sources: (i.sources ?? [...seen].map(([name, lastSuccess]) => ({ name, lastSuccess }))).sort((a, b) => (a.name < b.name ? -1 : 1)).slice(0, 30),
    queue: waiting ? { waiting: waiting.length, oldestHours: waiting.length ? Math.round(Math.max(...waiting.map((w) => age(w.at)))) : null } : null,
    quota: i.quota,
    noFees: { n: cars.filter((c) => c.r.car.seller !== "private" && c.r.car.feesIncluded !== true && c.r.car.fee?.amount == null).length, of: cars.filter((c) => c.r.car.seller !== "private").length },
    checked: { n: open.filter((c) => c.decision.deep.state === "complete").length, of: open.length },
    wrongVin: { n: cars.filter((c) => c.observations.some((o) => o.field === "identity" && o.adverse)).length, of: cars.filter((c) => c.r.vin ?? c.r.car.vin).length },
    missed: i.missed,
    outside: { n: main ? cars.filter((c) => !main[1].has(c.key)).length : 0, of: cars.length, main: main?.[0] ?? null },
    reasons: [...codes].map(([code, n]) => ({ code, n })).sort((a, b) => b.n - a.n || (a.code < b.code ? -1 : 1)).slice(0, 8),
    best: cars.filter((c) => c.decision.outcome === "best").length,
  };
}

/** What tonight hands tomorrow. A pick is never dropped for its age; past the room, the oldest go. */
export function memoAfter(memo: Memo, cases: AuditCase[], cars: Map<string, AuditCar>, now: Date): Memo {
  const at = now.toISOString();
  const picks = [...memo.picks];
  for (const c of cases) if (c.kind === "pick" && !picks.some((p) => p.key === c.key)) picks.push({ key: c.key, url: c.url ?? "", at: c.at ?? at, price: c.price ?? 0 });
  const bad: Memo["bad"] = {};
  for (const [key, was] of Object.entries(memo.bad)) if (!cars.has(key)) bad[key] = was;
  for (const [key, c] of cars) {
    const is = badOf(c.observations);
    if (is.length) bad[key] = is;
  }
  const out = { ...memo.out };
  for (const c of cases) {
    const car = cars.get(c.key);
    if (c.kind === "exclusion" && car && !(c.key in out)) out[c.key] = { at, price: car.r.price, code: car.decision.code };
  }
  // A car that isn't left out any more was counted tonight.
  for (const k of Object.keys(out)) if (cars.has(k) && !["excluded", "unavailable"].includes(cars.get(k)!.decision.outcome)) delete out[k];
  const newest = Object.entries(out).sort((a, b) => (a[1].at < b[1].at ? 1 : -1)).slice(0, 600);
  return { picks: picks.slice(-500), bad: Object.fromEntries(Object.entries(bad).slice(-3_000)), out: Object.fromEntries(newest) };
}

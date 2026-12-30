/**
 * The buyer policy's gates: one answer per requirement, from the facts `decide()` already gathers. Pure.
 *
 * - A gate passes only on evidence that names its source and its date. Not read, too old, undated or said only by the
 *   seller is "pending", with the one thing that would settle it.
 * - Bad news fails a gate whoever says it and however old it is. Another record that says nothing never clears it, and
 *   two sites printing one provider's report are one record. Only bad news that nothing but the ad says, against a dated
 *   report that says otherwise, is a conflict for a person to look at.
 * - Nothing here recommends a car: lib/searches/eligibility `decide` reads these with every older safety rule.
 */
import { serviceGapIn, usesIn, readHistoryDetail, type HistoryDetail } from "@/lib/evidence/history-detail";
import { dateWords, type Confidence, type HistoryFacts } from "@/lib/evidence/history-facts";
import type { PriceStory } from "@/lib/searches/eligibility";
import type { Reviewed } from "@/lib/searches/review";
import { whyNotProfile } from "./card";
import { policyRev, type BuyerPolicy, type ExcludedUse } from "./policy";
import { reviewService } from "./service";
import { epaUrl } from "./spec";
import type { Gate, GateId, GateState, Money } from "./types";

/**
 * How old each kind of evidence may be, in days from the report's own date. Title: 90, the owner's specification for this
 * policy, where the older rule for a pick is 30. Accidents and damage stay at 30, the same in both. Bad news never expires.
 */
export const GATE_DAYS = { accidents: 30, title: 90, history: 90, battery: 90, recalls: 30 } as const;
/** Dated rows that make a report the whole one, not its summary: only then does something missing from it say anything. */
export const WHOLE_REPORT = 5;

export type GateObs = { facts: HistoryFacts; where: string; at: string | null; confidence: Confidence };
/** What `decide()` has already worked out, by the same rules for everyone. */
export type GateContext = {
  policy: BuyerPolicy;
  now: Date;
  /** Every history summary and attached report about this VIN, and every accident observation. */
  said: GateObs[];
  hurt: GateObs[];
  price: Pick<PriceStory, "doubt" | "unsettled" | "note" | "twoSellers">;
  titleBranded: boolean;
  confirmed: { fresh: boolean; text: string };
  /** The VIN's state: matched to the ad by NHTSA, contradicted, or why it isn't known yet. */
  vin: { state: "match" | "conflict" | "unknown"; text: string };
  feeKnown: boolean;
  /** An odometer or ownership doubt, in words. */
  odometer: string | null;
  /** The deep check is complete and current. */
  deepComplete: boolean;
  money?: Money;
};

const DAY = 86_400_000;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const count = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const USE_TEXT: Record<ExcludedUse, string> = { rental: "a rental", corporate_fleet: "a fleet car", rideshare: "a rideshare car", government: "a government car" };
const FULL = "Ask the seller for the full Carfax or AutoCheck and paste it here";

const nameOf = (o: GateObs) => o.facts.provider ?? cap(o.where);
const idOf = (field: string, o: GateObs) => `${field}:${(o.facts.provider ?? o.where).toLowerCase().replace(/[^a-z0-9]+/g, "-")}:${o.at ?? "undated"}`;
const sourced = (o: GateObs) => `${nameOf(o)}${o.at ? `, ${dateWords(o.at)}` : ""}`;
/** Good news counts from a named provider's dated record about this VIN, never from the listing's own words. */
const trusted = (o: GateObs) => o.confidence !== "claim" && !!o.facts.provider;
function age(at: string | null, now: Date): number | null {
  const t = at ? Date.parse(at.length === 10 ? `${at}T00:00:00Z` : at) : NaN;
  const ms = now.getTime() - t;
  return Number.isNaN(ms) || ms < -300_000 ? null : ms / DAY;
}
const fresh = (at: string | null, now: Date, days: number) => {
  const a = age(at, now);
  return a != null && a < days;
};
const newestFirst = (a: GateObs, b: GateObs) => (a.at ?? "") < (b.at ?? "") ? 1 : (a.at ?? "") > (b.at ?? "") ? -1 : nameOf(a) < nameOf(b) ? -1 : 1;
const bad = (f: HistoryFacts) => (f.accidents != null && f.accidents > 0) || f.accidents === null || !!f.damageReported || !!f.detail?.damageDates?.length;

/** "6-speed manual", "manual transmission". Never "owner's manual", nor a gearbox the ad says it isn't. */
const MANUAL = /\b(?:[4-7]|four|five|six|seven)[- ]?(?:speed|spd) (?:manual|stick)\b|\bmanual (?:transmission|trans|gearbox)\b|\bstick[- ]?shift\b|\btransmission\s*:?\s*manual\b/i;
const NOT_MANUAL = /\b(?:not|isn't|no|non)[- ](?:a )?(?:manual|stick)|\bautomatic with manual\b|\bmanual (?:mode|shift mode)\b/i;
/** Damage the ad itself admits, however small. "No damage", "damage waiver" and plain wear aren't. */
const AD_DAMAGE = /(?<!\b(?:no|any|without|zero|for|free of)\s(?:\w+\s){0,2})\b(?:minor|cosmetic|small|slight|some|hail|body|collision|water|flood|front[- ]end|rear[- ]end|side|bumper|fender|door|paint) damage\b(?! (?:waiver|free|protection))/i;
/** The ad's own words for something broken that has to be repaired first; null when it names nothing. */
export const adFault = (text: string | null | undefined): string | null => AD_FAULT.exec(text ?? "")?.[0].toLowerCase() ?? null;
const AD_FAULT = /\b(?:needs?|bad|blown|failing|slipping) (?:a |an |new |the )*(?:engine|motor|transmission|head gasket|hybrid battery)\b|\bengine (?:knocks?|knocking|misfires?)\b|\btransmission slips\b|\bcheck engine light (?:is )?on\b|\b(?:won't|does not|doesn't) (?:start|run)\b|\bmechanic'?s special\b/i;

/** One gate per requirement, in the order a person would settle them. */
export function profileGates(r: Reviewed, all: Reviewed[], ctx: GateContext): Gate[] {
  const { policy: p, now } = ctx;
  const g = (id: GateId, state: GateState, text: string, next: string | null = null, evidence: string[] = []): Gate => ({ id, state, text, next: state === "pending" || state === "conflict" ? next : null, evidence: [...new Set(evidence)].sort() });
  const said = [...ctx.said].sort(newestFirst);
  const good = said.filter(trusted);
  const ads = [...new Set(all.map((x) => x.car.adText).filter((t): t is string => !!t))].sort();
  /** Bad news is heard from the ad too, as its own statement. */
  const adSays: HistoryDetail[] = ads.flatMap((t) => readHistoryDetail(t) ?? []);
  // Made for another version of the policy, it isn't this one's.
  const buyer = r.buyer?.rev === policyRev(p) ? r.buyer : null;
  const spec = buyer?.spec ?? null;
  const known = ctx.vin.state !== "conflict";
  const mixed = (id: GateId) => g(id, "pending", "Its VIN and its ad are about different cars, so nothing is read from either yet", "Ask for a photo of the VIN on the dashboard and on the title");
  const whole = (o: GateObs) => (o.facts.detail?.rows ?? 0) >= WHOLE_REPORT;

  const offer = (): Gate => {
    const miles = r.car.miles;
    const over = p.hardPriceCeilingUsd != null && r.cost > p.hardPriceCeilingUsd;
    if (r.gone) return g("offer", "fail", "Its listing was taken down");
    if (over) return g("offer", "fail", `${usd(r.cost)} is over your ${usd(p.hardPriceCeilingUsd!)} limit`);
    if (p.odometerMax != null && miles != null && miles > p.odometerMax) return g("offer", "fail", `${miles.toLocaleString("en-US")} miles is over your ${p.odometerMax.toLocaleString("en-US")}`);
    if (r.maybeSold || !ctx.confirmed.fresh) return g("offer", "pending", ctx.confirmed.text, "Open the listing to see the car and its price are still there, or wait for the next run");
    if (ctx.price.doubt) return g("offer", "pending", ctx.price.doubt, "Ask for the cash price, itemized");
    if (miles == null || miles < 100) return g("offer", "pending", "Miles not stated", "Ask for a photo of the odometer");
    if (!ctx.feeKnown) return g("offer", "pending", "The seller's required fees aren't stated", "Ask for an itemized cash out-the-door quote");
    if (ctx.price.unsettled) return g("offer", "pending", ctx.price.note ?? "Its prices don't agree", "Ask which price is the cash price, and for an itemized quote");
    return g("offer", "pass", `${ctx.confirmed.text} at ${usd(r.price)}, with its fees known`, null, [`offer:${r.lastSeen}`]);
  };

  const identity = (): Gate => {
    if (!known) return g("identity", "conflict", ctx.vin.text, "Ask for a photo of the VIN on the dashboard and on the title");
    if (ctx.price.twoSellers) return g("identity", "conflict", "Two different sellers list this VIN", "Ask the seller to show the title in their name");
    if (ctx.vin.state !== "match") return g("identity", "pending", ctx.vin.text, "Check the VIN on the car's dashboard and title, or wait for NHTSA's answer");
    if (!buyer?.vin) return g("identity", "pending", "NHTSA's record of its VIN hasn't been read here yet", "Nothing to do: the next run asks NHTSA");
    if (!buyer.vin.clean) return g("identity", "pending", `NHTSA's decoder reports a problem with this VIN${buyer.vin.note ? `: ${buyer.vin.note}` : ""}`, "Check every character of the VIN on the car's dashboard and title");
    return g("identity", "pass", ctx.vin.text, null, ["vin:nhtsa"]);
  };

  const year = (): Gate => {
    const [ad, vin] = [r.car.year, buyer?.vin?.year ?? null];
    if (ad != null && vin != null && ad !== vin) return g("year", "conflict", `The ad says ${ad}, the VIN says ${vin}`, "Ask for a photo of the title");
    const y = vin ?? ad;
    if (y == null) return g("year", "pending", "The model year isn't known", "Ask for the VIN");
    return y < p.modelYearMin ? g("year", "fail", `It's a ${y}; you want ${p.modelYearMin} or newer`) : g("year", "pass", `It's a ${y}`, null, [vin != null ? "year:nhtsa" : "year:ad"]);
  };

  const body = (): Gate => {
    if (!known) return mixed("body");
    if (!spec || spec.body.kind === "unknown") return g("body", "pending", spec?.body.text ?? "No official record says whether it's a sedan yet", "Its VIN decoded by NHTSA settles this, or a photo from behind");
    const ok = p.bodyStyles.includes(spec.body.kind);
    return g("body", ok ? "pass" : "fail", ok ? spec.body.text : `Not a sedan. ${spec.body.text}`, null, [`body:${spec.body.source ?? "epa"}`]);
  };

  const transmission = (): Gate => {
    if (!p.automaticRequired) return g("transmission", "na", "Any gearbox is fine");
    if (!known) return mixed("transmission");
    // The same reading that leaves a card out of the search, for every listing of this car.
    const stick = ads.some((t) => MANUAL.test(t) && !NOT_MANUAL.test(t)) || all.some((x) => x.car && whyNotProfile({ ...x.car, year: null, titleBranded: undefined }) === "manual");
    const kinds = spec?.gearbox.kinds ?? [];
    const from = spec?.gearbox.from === "vin" ? "its VIN" : "every version EPA lists";
    if (kinds.length && kinds.every((k) => k === "manual")) return g("transmission", "fail", `It has a manual gearbox, by ${from}`, null, ["transmission:vin"]);
    if (kinds.length && !kinds.includes("manual")) {
      if (stick) return g("transmission", "conflict", `The ad says manual, but ${from} says automatic`, "Ask for a photo of the shifter");
      return g("transmission", "pass", `Automatic${kinds.every((k) => k === "cvt") ? " (CVT)" : ""}, by ${from}`, null, [`transmission:${spec!.gearbox.from}`]);
    }
    if (stick) return g("transmission", "fail", "The ad says it has a manual gearbox", null, ["transmission:ad"]);
    return g("transmission", "pending", "No official record says which gearbox it has", "Ask for a photo of the shifter, or which gearbox it has");
  };

  const mpg = (): Gate => {
    if (!known) return mixed("mpg");
    const m = spec?.mpg;
    if (!m) {
      if (spec?.noMpg === "electric") return g("mpg", "fail", "It's electric: MPGe isn't a gasoline MPG rating");
      return g("mpg", "pending", "Its EPA rating isn't known: no version on EPA's list matches it yet", "Confirm the exact version (trim, engine and gearbox) by its VIN");
    }
    const ev = m.ids.map(epaUrl);
    if (m.low >= p.epaCombinedMpgMin) return g("mpg", "pass", `EPA rates it ${m.low === m.high ? m.low : `${m.low} to ${m.high}`} MPG combined`, null, ev);
    if (m.high < p.epaCombinedMpgMin) return g("mpg", "fail", `EPA rates it ${m.low === m.high ? m.low : `${m.low} to ${m.high}`} MPG combined; you want ${p.epaCombinedMpgMin}`, null, ev);
    return g("mpg", "pending", `EPA rates its versions ${m.low} to ${m.high} MPG combined, on both sides of ${p.epaCombinedMpgMin}`, `Confirm ${m.open.length ? `its ${m.open.join(" and ")}`.replace("its whether", "whether") : "the exact version"}`, ev);
  };

  const title = (): Gate => {
    if (!p.requireCleanTitle) return g("title", "na", "You accept any title");
    const loss = said.find((o) => o.facts.totalLoss);
    if (ctx.titleBranded) return g("title", "fail", "A branded title is on record");
    if (loss) return g("title", "fail", `${nameOf(loss)} reports a total loss`, null, [idOf("title", loss)]);
    if (r.research?.verdict === "problem") return g("title", "fail", r.research.headline, null, [`title:web:${r.research.at}`]);
    const washed = r.flags.find((f) => /^Title washing risk/.test(f.text));
    if (washed) return g("title", "conflict", washed.text, "Ask for a photo of the title, and check the VIN with NICB VINCheck");
    const clean = good.filter((o) => o.facts.title === "clean");
    const now90 = clean.find((o) => fresh(o.at, now, GATE_DAYS.title));
    if (!now90) return g("title", "pending", clean.length ? `The clean title from ${sourced(clean[0])} is over ${GATE_DAYS.title} days old or undated` : "No dated record by VIN shows a clean title", FULL, clean.slice(0, 1).map((o) => idOf("title", o)));
    const ev = [idOf("title", now90)];
    // A loan stays open until a release dated after it (the same day leaves the loan): another report that lists none just didn't hear of it.
    const liens = said.flatMap((o) => (o.facts.detail?.lien ? [{ ...o.facts.detail.lien, sure: trusted(o) }] : [])).sort((a, b) => ((a.date ?? "") < (b.date ?? "") ? 1 : -1));
    const freed = liens.find((l) => l.state === "released" && l.sure);
    const lien = liens.find((l) => l.state === "reported" && !(freed?.date && l.date && freed.date > l.date)) ?? freed ?? liens.find((l) => l.sure);
    const owes = r.flags.find((f) => /^Lien on the title/.test(f.text));
    if (owes) return g("title", "pending", "Clean title reported, but its ad says a lender still owns part of it", "Ask for the lien release, or pay the lender directly at their bank", ev);
    if (lien?.state === "reported") return g("title", "pending", `Clean title, but a loan was reported${lien.date ? ` on ${dateWords(lien.date)}` : ""} and no release is on record`, "Ask for the lien release, or proof that the seller holds the title", ev);
    if (!lien && !good.some((o) => whole(o) && fresh(o.at, now, GATE_DAYS.title))) return g("title", "pending", "Clean title reported, but only a summary was read: it doesn't say whether a loan is owed", FULL, ev);
    // A private seller must hold the title. Of the owner's own notes the latest day counts, and on one day the worse.
    const notes = said.filter((o) => o.facts.detail?.titleHolder && o.confidence === "owner-reviewed" && fresh(o.at, now, GATE_DAYS.title));
    const note = notes.find((o) => o.at === notes[0].at && o.facts.detail!.titleHolder === "other") ?? notes[0];
    if (r.car.seller === "private" && note?.facts.detail?.titleHolder === "other") return g("title", "conflict", "The title you saw isn't in the seller's name", "Ask for the title in the seller's name, or for the person named on it to sign the sale", [...ev, idOf("title-holder", note)]);
    if (r.car.seller === "private" && !buyer?.titleHolder && !note) return g("title", "pending", "Clean title reported, but nothing shows this seller holds it", "Ask the seller for a photo of the title with their name on it", ev);
    return g("title", "pass", `Clean title reported (${sourced(now90)}), no loan open on record`, null, [...ev, ...(r.car.seller === "private" && note ? [idOf("title-holder", note)] : []), ...(buyer?.titleHolder ? [`title:holder:${buyer?.titleHolder.at}`] : [])]);
  };

  const owners = (): Gate => {
    const max = p.priorOwnersMax;
    type Count = { previous: number | null; total: number | null; o: GateObs | null };
    const counts: Count[] = [
      ...said.map((o): Count => ({ previous: o.facts.detail?.previousOwners ?? null, total: o.facts.detail?.totalOwners ?? (o.facts.detail?.previousOwners == null ? o.facts.owners ?? null : null), o })),
      ...adSays.map((d): Count => ({ previous: d.previousOwners ?? null, total: d.totalOwners ?? null, o: null })),
    ].filter((c) => c.previous != null || c.total != null);
    const ids = counts.flatMap((c) => (c.o ? [idOf("owners", c.o)] : ["owners:ad"]));
    const by = (c: Count) => (c.o ? sourced(c.o) : "the ad");
    // Of a total, one may be today's owner: 4 in all can be 3 before the seller, 5 can't.
    const over = counts.find((c) => (c.previous ?? 0) > max) ?? counts.find((c) => (c.total ?? 0) - 1 > max);
    const settled = counts.find((c) => c.o && trusted(c.o) && fresh(c.o.at, now, GATE_DAYS.history) && c.previous != null && c.previous <= max);
    if (over) {
      const text = over.previous != null && over.previous > max ? `${over.previous} previous owners (${by(over)}); you want ${max} at most` : `${over.total} owners in all (${by(over)}), so more than ${max} before today's`;
      return settled ? g("owners", "conflict", `Records disagree: ${text}, but ${settled.previous} previous owners by ${by(settled)}`, "Ask for the full history with every owner listed", ids) : g("owners", "fail", text, null, ids);
    }
    if (settled) return g("owners", "pass", `${count(settled.previous!, "previous owner")} (${by(settled)})`, null, ids);
    const unclear = counts.find((c) => c.previous == null && c.total === max + 1);
    if (unclear) return g("owners", "pending", `${unclear.total} owners reported (${by(unclear)}): it doesn't say if that counts today's owner, so it's ${max} or ${max + 1} previous ones`, "Ask how many owners it had before the seller, with the history report", ids);
    const few = counts.find((c) => c.o && trusted(c.o) && fresh(c.o.at, now, GATE_DAYS.history) && c.total != null && c.total <= max);
    if (few) return g("owners", "pass", `${count(few.total!, "owner")} reported (${by(few)}), however today's is counted`, null, ids);
    return g("owners", "pending", counts.length ? "The number of owners isn't from a dated report" : "The number of owners isn't known", FULL, ids);
  };

  const usage = (): Gate => {
    const labels = new Set(said.flatMap((o) => o.facts.use ?? []));
    const found = new Set<ExcludedUse>([...said.flatMap((o) => o.facts.detail?.uses ?? []), ...ads.flatMap(usesIn)]);
    if (labels.has("rental")) found.add("rental");
    if (labels.has("fleet")) found.add("corporate_fleet");
    const out = p.excludeUses.filter((u) => found.has(u));
    const ids = said.filter((o) => o.facts.use?.length || o.facts.detail?.uses).map((o) => idOf("use", o));
    if (out.length) return g("use", "fail", `It was used as ${out.map((u) => USE_TEXT[u]).join(" and ")}`, null, ids.length ? ids : ["use:ad"]);
    // A taxi carries strangers for money, as a rideshare car does: held to the same rule.
    if (labels.has("taxi") && p.excludeUses.includes("rideshare")) return g("use", "fail", "It was used as a taxi, which counts as driving for hire", null, ids);
    const vague = (["commercial", "non-personal"] as const).find((u) => labels.has(u));
    if (vague) return g("use", labels.has("personal") ? "conflict" : "pending", `Its history says ${vague} use${labels.has("personal") ? " and also personal use" : ""}, without saying what kind`, "Ask who used it and for what: rental, company, rideshare and government cars are out", ids);
    if (labels.has("lease") && !said.some((o) => o.facts.detail?.personalLease)) return g("use", "pending", "It was leased, and the record doesn't say if to a person or a company", "Ask who leased it", ids);
    const own = good.find((o) => fresh(o.at, now, GATE_DAYS.history) && (o.facts.use?.includes("personal") || o.facts.detail?.personalLease));
    if (own) return g("use", "pass", `Personal use only, by ${sourced(own)}. Use that nobody reported wouldn't show`, null, ids);
    return g("use", "pending", "No dated report says how it was used", FULL, ids);
  };

  const auction = (): Gate => {
    if (!p.excludePriorWholesaleAuction) return g("auction", "na", "You accept cars sold at auction before");
    const events = said.flatMap((o) => (o.facts.detail?.auctions ?? []).map((a) => ({ ...a, o })));
    const sold = events.find((e) => e.sold);
    if (sold) return g("auction", "fail", `It was sold at auction${sold.date ? ` on ${dateWords(sold.date)}` : ""} (${nameOf(sold.o)})`, null, [idOf("auction", sold.o)]);
    if (adSays.some((d) => d.auctions?.some((a) => a.sold))) return g("auction", "fail", "Its ad says it was sold at auction", null, ["auction:ad"]);
    const web = r.research?.records?.find((x) => x.auction);
    if (web) return g("auction", "pending", `${web.site} has an auction record of this VIN${web.date ? ` (${web.date})` : ""}: a listing or a bid isn't a sale, and it isn't clear which this is`, "Open that record and see whether it sold", [`auction:${web.site}`]);
    if (events.length) return g("auction", "pending", `${nameOf(events[0].o)} shows it at an auction${events[0].date ? ` on ${dateWords(events[0].date)}` : ""}, without saying it sold there`, "Ask the seller where they bought it", [idOf("auction", events[0].o)]);
    const full = good.find((o) => whole(o) && fresh(o.at, now, GATE_DAYS.history));
    if (full) return g("auction", "pass", `No auction sale in the full report (${sourced(full)}). One nobody reported wouldn't show`, null, [idOf("auction", full)]);
    return g("auction", "pending", "No full history report has been read, so an earlier auction sale wouldn't show", FULL);
  };

  const accidents = (): Gate => {
    const hits = ctx.hurt.filter((o) => bad(o.facts)).sort(newestFirst);
    const rows = said.filter((o) => o.facts.detail?.damageDates?.length);
    const zeros = [...ctx.hurt, ...said].filter((o) => trusted(o) && o.facts.accidents === 0 && !bad(o.facts)).sort(newestFirst);
    const worst = [...hits, ...rows].filter((o) => o.confidence !== "claim")[0] ?? hits[0] ?? rows[0];
    const ids = [...new Set([...hits, ...rows, ...zeros.slice(0, 1)])].map((o) => idOf("accidents", o));
    if (worst) {
      const n = Math.max(0, ...hits.map((o) => o.facts.accidents ?? 0));
      const what = n ? `${count(n, "accident")} reported` : worst.facts.accidents === null ? "At least one accident reported" : "Damage reported, however small";
      const text = `${what} (${sourced(worst)})`;
      return worst.confidence === "claim" && zeros.length ? g("accidents", "conflict", `${text}, but ${sourced(zeros[0])} reports none`, "Ask the seller what happened, with photos and the repair invoice", ids) : g("accidents", "fail", text, null, ids);
    }
    const own = ads.map((t) => AD_DAMAGE.exec(t)?.[0]).find(Boolean);
    if (own) return g("accidents", "conflict", `The ad mentions "${own.toLowerCase()}"`, "Ask for photos of it and what happened: real damage puts it out, wear doesn't", ["accidents:ad"]);
    const z = zeros.find((o) => fresh(o.at, now, GATE_DAYS.accidents));
    if (!z) return g("accidents", "pending", zeros.length ? `"No accidents" from ${sourced(zeros[0])} is over ${GATE_DAYS.accidents} days old or undated` : "No dated report by VIN says whether it was ever damaged", FULL, ids);
    const none = zeros.find((o) => fresh(o.at, now, GATE_DAYS.accidents) && o.facts.detail?.damageNone);
    if (!none) return g("accidents", "pending", `${sourced(z)} reports no accidents but says nothing about damage`, FULL, ids);
    return g("accidents", "pass", `No accidents or damage reported by ${sourced(none)}`, null, ids);
  };

  const service = (): Gate => {
    if (!p.completeServiceRecordsRequired) return g("service", "na", "Service records aren't required");
    const gap = said.find((o) => o.facts.detail?.serviceGap)?.facts.detail?.serviceGap ?? ads.map(serviceGapIn).find(Boolean);
    if (gap) return g("service", "fail", `Its records are incomplete: "${gap}"`, null, ["service:gap"]);
    const reports = good.filter((o) => o.facts.detail?.service?.length);
    const entries = reports.flatMap((o) => o.facts.detail!.service!).filter((e, i, xs) => xs.findIndex((y) => y.date === e.date && y.miles === e.miles && y.items.join() === e.items.join()) === i);
    const ids = reports.map((o) => idOf("service", o));
    const ask = "Ask for the service receipts, with dates, miles and what was done";
    if (!entries.length) return g("service", "pending", "No dated service records have been read", ask);
    const n = `${count(entries.length, "service record")}, ${entries.filter((e) => e.items.length).length} naming the work done`;
    if (!buyer?.schedule) return g("service", "pending", `${n}. The maker's schedule for this car isn't on file to compare them with`, `${ask}, and compare them with the maker's schedule`, ids);
    const first = said.map((o) => o.facts.firstTitled?.date).filter((d): d is string => !!d).sort()[0];
    if (!first || r.car.miles == null) return g("service", "pending", `${n}. When it went into service isn't known`, ask, ids);
    const v = reviewService(entries, buyer.schedule, { miles: r.car.miles, inService: first, now });
    const ev = [...ids, `service:${buyer.schedule.source}`];
    if (v.state === "complete") return g("service", "pass", `Every due item is on record (${count(v.checked, "item")} of ${buyer.schedule.note ?? "the maker's schedule"})`, null, ev);
    // Every open item is named: what a report could show, then what only a receipt or the car itself can.
    const by = buyer.schedule.reminder;
    const text = [
      v.missing.length ? `No record yet of ${v.missing.join("; ")}` : null,
      v.unread.length ? `History reports never name these items on the maker's list, so a receipt has to: ${v.unread.join(", ")}` : null,
      v.byCar.length ? `The maker prints no interval for these, the car's ${by ?? "own reminder"} says when: ${v.byCar.join(", ")}` : null,
    ].filter(Boolean).join(". ");
    return g("service", "pending", text, v.byCar.length ? `${ask}, and for a photo of its ${by ?? "service reminder"} screen` : ask, ev);
  };

  const battery = (): Gate => {
    if (!p.hybridBatteryTest) return g("battery", "na", "No battery test is required");
    if (!known) return mixed("battery");
    if (spec?.hybrid === "none") return g("battery", "na", "Not a hybrid");
    if (!spec || spec.hybrid === "unknown") return g("battery", "pending", "Whether it's a hybrid isn't confirmed", "Its VIN decoded by NHTSA settles this");
    const tests = good.concat(said.filter((o) => o.confidence !== "claim" && !o.facts.provider)).flatMap((o) => (o.facts.detail?.battery ? [{ t: o.facts.detail.battery, o }] : [])).sort((a, b) => ((a.t.date ?? "") < (b.t.date ?? "") ? 1 : -1));
    const ask = "Ask a dealer for a hybrid battery test under load, with this VIN, its date and a fault scan on it";
    const ids = tests.map((x) => `battery:${x.t.date ?? "undated"}`);
    const weak = tests.find((x) => x.t.result === "poor" || x.t.result === "failed" || x.t.result === "fair");
    // The newest excellent one, and of that day's the one that says the most (a summary can repeat a test without its details).
    const says = (x: (typeof tests)[number]) => Number(x.t.underLoad) + Number(x.t.faultsClear) + Number(x.t.qualified);
    const best = tests.filter((x) => x.t.result === "excellent").sort((a, b) => ((a.t.date ?? "") === (b.t.date ?? "") ? says(b) - says(a) : 0))[0];
    const later = best && tests.find((x) => x.t.result === "good" && (x.t.date ?? "") > (best.t.date ?? ""));
    if (weak) return best && (best.t.date ?? "") > (weak.t.date ?? "") ? g("battery", "conflict", `The hybrid battery tested ${weak.t.result} before, and excellent on ${dateWords(best.t.date!)}`, "Ask what was repaired or replaced between the two tests", ids) : g("battery", "fail", `The hybrid battery tested ${weak.t.result}${weak.t.date ? ` on ${dateWords(weak.t.date)}` : ""}`, null, ids);
    if (!best) return g("battery", "pending", tests.length ? "Its hybrid battery test doesn't say excellent" : "No hybrid battery test has been read. Age, no warning lights or a single percentage don't show its health", ask, ids);
    if (later) return g("battery", "pending", `Its hybrid battery tested excellent before, but only good on ${dateWords(later.t.date!)}`, ask, ids);
    const lacks = [best.t.underLoad ? null : "that it was under load", best.t.faultsClear ? null : "a clear fault scan", best.t.qualified ? null : "who did it", fresh(best.t.date, now, GATE_DAYS.battery) ? null : `a date within ${GATE_DAYS.battery} days`].filter(Boolean);
    return lacks.length ? g("battery", "pending", `Its hybrid battery test says excellent, but not ${lacks.join(", ")}`, ask, ids) : g("battery", "pass", `Hybrid battery excellent under load on ${dateWords(best.t.date!)}`, null, ids);
  };

  const recalls = (): Gate => {
    const lookup = "Look its VIN up at nhtsa.gov/recalls and paste the result on this car's report page";
    const seen = said.filter((o) => o.facts.detail?.openRecalls != null);
    const ids = seen.map((o) => idOf("recalls", o));
    const open = seen.find((o) => o.facts.detail!.openRecalls! > 0);
    const clear = seen.find((o) => o.confidence !== "claim" && o.facts.detail!.openRecalls === 0 && fresh(o.at, now, GATE_DAYS.recalls));
    if (open && !(clear && (clear.at ?? "") > (open.at ?? ""))) return g("recalls", "pending", `${count(open.facts.detail!.openRecalls!, "open recall")} (${sourced(open)})`, "Have a dealer do the recall repair (free) and ask for the paper that shows it", ids);
    if (clear) return g("recalls", "pass", `No open recalls on ${dateWords(clear.at!)} (${nameOf(clear)})`, null, ids);
    return g("recalls", "pending", "No dated check by VIN says whether a recall is open", lookup, ids);
  };

  const mechanical = (): Gate => {
    if (ctx.odometer) return g("mechanical", "conflict", ctx.odometer, "Ask for the title, an odometer photo and the service records before going", ["odometer"]);
    const fault = ads.map((t) => AD_FAULT.exec(t)?.[0]).find(Boolean);
    if (fault) return g("mechanical", "pending", `The ad says "${fault.toLowerCase()}"`, "Get a written diagnosis and repair estimate first", ["mechanical:ad"]);
    if (!ctx.deepComplete) return g("mechanical", "pending", "Its deep check isn't complete", DEEP_NEXT);
    return g("mechanical", "pass", "The complete deep check found no open problem. An independent inspection comes after you've seen it", null, ["deep"]);
  };

  const value = (): Gate => {
    const c = ctx.money?.comps;
    if (!c) return g("value", "pending", "Its cost at home and what similar cars ask aren't worked out yet", "Nothing to do: the next run compares it");
    if (c.strong) return g("value", "pass", c.text, null, [`value:${c.asOf ?? "undated"}`]);
    if (c.n >= 5 && c.median != null && ctx.money!.delivered.low >= c.median) return g("value", "fail", `No saving: at least ${usd(ctx.money!.delivered.low)} at home, and the middle one of ${c.n} similar cars asks ${usd(c.median)}`, null, [`value:${c.asOf ?? "undated"}`]);
    return g("value", "pending", c.text || "Too few similar cars to show a saving", "Nothing to do: it's compared again as similar cars are found");
  };

  return [offer(), identity(), year(), body(), transmission(), mpg(), title(), owners(), usage(), auction(), accidents(), service(), battery(), recalls(), mechanical(), value()];
}
/** The mechanical gate's next step while only the deep check is missing: `decide()` says that in the deep check's own words. */
export const DEEP_NEXT = "Nothing to do: its deep check runs by itself";

/** The gates whose change makes an older deep check out of date. Left out: the ones that move with the clock, the market or the check itself. */
const IN_REV: GateId[] = ["identity", "year", "body", "transmission", "mpg", "title", "owners", "use", "auction", "accidents", "service", "battery", "recalls"];
export const gateRev = (gates: Gate[]) => IN_REV.map((id) => gates.find((x) => x.id === id)?.state[0] ?? "-").join("");

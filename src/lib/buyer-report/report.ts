/**
 * The buyer's report: deep check v2 (Amogh 2026-12-23, after the deep check of a 2017 Accord Hybrid Touring was "0%
 * useful": "your report should be enough to buy it or not"). One report a buyer can decide from, in a fixed order:
 * the call and why, his rules, the car, its life story, the photos, the seller, the money, the cost to own, what to
 * do before buying (with a message for the dealer), and what would change the call.
 *
 * Built by code from what the checks found (the free AI's part is the verdict's "why", already fact-checked by
 * lib/verdict/analyst). Every line says where it comes from: on record, the seller's word, or VinVerdict's estimate.
 * Nothing is guessed: a fee not printed is "unknown, ask"; a cost with no source isn't given. Pure.
 */

import { ageText, carAgeYears } from "@/lib/car-age";
import { STATE_TAX, vehicleTax } from "@/lib/costs/stateTax";
import type { StateCode } from "@/lib/geo/zip";
import { dealerGroups, shortDate, type HistorySummary } from "@/lib/history/summary";
import type { Recall } from "@/lib/nhtsa/parse";
import type { FitItem } from "@/lib/rules/rules";
import { raw, REF } from "@/lib/sources";
import type { Decision } from "@/lib/verdict/analyst";
import { milesOff, type PhotoFinding, type PhotoRead } from "@/lib/ai/photo-read";
import type { PageCheck, PageRead } from "./page";

/** Where a line comes from: an official record or report, the seller's own words, or VinVerdict's working-out. */
export type Tag = "record" | "seller" | "estimate";
export const TAG_TEXT: Record<Tag, string> = { record: "On record", seller: "Seller says", estimate: "VinVerdict's estimate" };

export type Line = { text: string; tag: Tag; source: string | null; href: string | null };
export type Call = "buy" | "buy-if" | "not-as-listed" | "skip";
/** A call that speaks for buying: it stands only while the board's own decision clears the car (lib/searches/standing). */
export const favours = (c: Call) => c === "buy" || c === "buy-if";
export const CALL_TEXT: Record<Call, string> = { buy: "Buy it", "buy-if": "Buy only if these check out", "not-as-listed": "Don't buy it as listed", skip: "Skip it" };

/**
 * What a "Buy it" stands on (audit Deep Check risk 3): each must be positively known, never assumed from a check that
 * didn't run. Kept on the report so the call can be checked again when it's read back or sent.
 */
export type BuyEvidence = { priced: boolean; titleOnRecord: boolean; rulesMet: boolean; pageRead: boolean; feesKnown: boolean; vinDecoded: boolean; pageAgrees: boolean; milesAgree: boolean };
export const BLOCKER: Record<keyof BuyEvidence, string> = {
  priced: "A price check shows the asking price is fair (this car wasn't priced)",
  titleOnRecord: "A history report shows a clean title",
  rulesMet: "Your rules are checked against this car (they weren't this time)",
  pageRead: "The listing's page is read: its description and fees weren't this time",
  feesKnown: "The out-the-door price in writing, with every fee listed",
  vinDecoded: "NHTSA's VIN decode matches the car in the ad (it wasn't confirmed this time)",
  pageAgrees: "The seller confirms this car's VIN and current price in writing (the listing's page disagrees with the search card)",
  milesAgree: "An odometer photo settles the miles (another listing of this VIN gives a different reading)",
};
/** What's missing for a "Buy it", as conditions; empty when everything is on record. No evidence at all blocks it. */
export function buyBlockers(e: BuyEvidence | null | undefined): string[] {
  return (Object.keys(BLOCKER) as (keyof BuyEvidence)[]).filter((k) => e?.[k] !== true).map((k) => BLOCKER[k]);
}

/**
 * Another car Auto search found, for the side-by-side. `vin`: its VIN when the listing gives one (the same VIN is the
 * same car, never an alternative to itself); `titleOnRecord`: its clean title is on record (his history check or a
 * dealer feed's Carfax), not just the ad's word. Both absent on reports made before 2026-12-24.
 */
export type Alt = { name: string; url: string; year: number | null; miles: number | null; price: number; cost: number; feesIn: boolean; tier: string | null; note: string; vin?: string | null; titleOnRecord?: boolean; place?: string };

/** Another listing of this same VIN (another site or seller): what it asks, its miles, who sells it. */
export type Copy = { url: string; price: number; miles: number | null; seller: string | null };
/** Miles apart at which two listings of one VIN disagree (a listing updated a few weeks later can differ a little). */
const MILES_DISAGREE = 1_000;

/** A listing address without its query, fragment, "www." or trailing slash, to tell one listing from another. */
const sameListing = (a: string, b: string) => {
  const k = (u: string) => {
    try {
      const x = new URL(u);
      return `${x.hostname.toLowerCase().replace(/^(www|m)\./, "")}${x.pathname.replace(/\/+$/, "")}`;
    } catch {
      return u;
    }
  };
  return k(a) === k(b);
};

/**
 * Whether a car already found is a better buy than this one, as a fact (audit Deep Check risk 2: a weaker car must
 * never flip the call). All of: a Great or Good deal; its clean title on record; its fees known (its cost is all-in)
 * and that cost within 5% of this car's lowest possible cost (the asking price plus any printed fee); the same model
 * year or newer with fewer miles, and materially better: a newer year, or at least 10,000 (and 10%) fewer miles.
 */
export function betterAlt(a: Alt, me: { year: number | null; miles: number | null; price: number; fee: number | null }): boolean {
  if (a.tier !== "great" && a.tier !== "good") return false;
  if (a.titleOnRecord !== true || !a.feesIn) return false;
  if (a.year == null || me.year == null || a.miles == null || me.miles == null) return false;
  if (a.year < me.year || a.miles >= me.miles) return false;
  const material = a.year > me.year || me.miles - a.miles >= Math.max(10_000, me.miles * 0.1);
  return material && a.cost <= (me.price + (me.fee ?? 0)) * 1.05;
}

export type BuyerReport = {
  v: 1;
  key: string;
  url: string;
  name: string;
  /** Where it's sold, when its listing says. */
  place?: string;
  price: number;
  miles: number | null;
  vin: string | null;
  at: string;
  call: Call;
  /** What "don't buy it as listed" was about: its price, or a better car already found. Never something wrong with this one (that is "skip"). */
  because?: "price" | "better-car";
  headline: string;
  why: string[];
  by: "ai" | "code";
  /** What must check out first (Buy if / Don't buy as listed). */
  conditions: string[];
  /** A car already found that's newer with fewer miles, said as facts. */
  instead: Alt | null;
  rules: { rule: string; status: "met" | "unmet" | "unknown"; detail: string; settle: string | null; href: string | null }[];
  car: Line[];
  timeline: { when: string; text: string; tag: Tag }[];
  story: Line[];
  photos: { read: number; total: number; seen: Line[]; missing: string[] } | null;
  seller: Line[];
  money: {
    fair: Line | null;
    otd: { lines: { label: string; amount: number | null; note: string | null }[]; total: number | null; note: string; href: string | null };
    offer: string | null;
    leverage: string[];
    alternatives: Alt[];
  };
  costs: Line[];
  recalls: { id: string; part: string; what: string; risk: string; fix: string; href: string }[];
  steps: { text: string; href: string | null }[];
  /** A message the buyer can send the dealer (VinVerdict never sends it). */
  message: string;
  phone: string | null;
  checklist: string[];
  changeMind: string[];
  /** What couldn't be checked this time. */
  gaps: string[];
  /** What the call stands on (absent on reports made before 2026-12-24: then a Buy reads back as Buy if). */
  evidence?: BuyEvidence;
  /** The price the listing's own page asks when it disagrees with the search card's (the report keeps the card's). */
  pagePrice?: number;
};

export type ReportInput = {
  key: string;
  url: string;
  name: string;
  price: number;
  miles: number | null;
  vin: string | null;
  at: string;
  /**
   * `decoded`: NHTSA's VIN decoder answered, so year/make/model are its record. False when it didn't (then they're the
   * listing's own words, and the report says so: a valid check digit only catches typos, it proves nothing).
   */
  car: { year: number | null; make: string | null; model: string | null; trim: string | null; hybrid: boolean | null; color: string | null; plant: string | null; vinOk: boolean | null; decodedTrim: string | null; decoded: boolean };
  seller: { name: string | null; kind: "dealer" | "private" | "unknown"; city: string | null; state: string | null };
  rules: FitItem[];
  verdict: { decision: Decision; headline: string; reasons: string[]; changeMind: string[]; by: "ai" | "code" };
  money: { low: number; high: number; likely: number; confidence: "high" | "medium" | "low"; basis: string; label: string | null; open: number | null; walkAway: number | null; leverage: number | null } | null;
  history: HistorySummary | null;
  recalls: Recall[];
  complaints: { total: number; top: { component: string; count: number }[] } | null;
  battery: { text: string; over: boolean; href: string | null } | null;
  breaks: string[];
  checklist: string[];
  /** Findings at the Stop level (a branded title, a rolled-back odometer…). */
  stops: string[];
  page: PageRead | null;
  /** The listing's page against the card it was opened from (lib/buyer-report/page `pageAgainstCard`). */
  pageCheck?: PageCheck | null;
  photos: { total: number; reads: PhotoRead[]; findings: PhotoFinding[] } | null;
  alternatives: Alt[];
  /** Other listings of this VIN the run found (lib/searches/deep-alt `deepCopies`): shown with the seller, never hidden. */
  copies?: Copy[];
  buyerState: StateCode | null;
  gaps: string[];
  now: Date;
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const mi = (n: number) => `${Math.round(n).toLocaleString("en-US")} mi`;
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);
const line = (text: string, tag: Tag, source: string | null = null, href: string | null = null): Line => ({ text: clip(text, 400), tag, source, href });

/** The first sentences after "X is recalling certain … vehicles." (what's wrong), else the summary. */
function defect(summary: string): string {
  const parts = summary.replace(/\s+/g, " ").trim().split(/(?<=\.)\s+(?=[A-Z])/);
  const rest = parts.length > 1 && /\brecalling\b/i.test(parts[0]) ? parts.slice(1).join(" ") : summary;
  return clip(rest, 260);
}
const firstSentence = (s: string) => clip(s.replace(/\s+/g, " ").trim().split(/(?<=\.)\s+(?=[A-Z])/)[0] ?? s, 220);

/** The life story: the car's listings, grouped by sale period, oldest first, then now. */
function lifeOf(i: ReportInput): { timeline: BuyerReport["timeline"]; story: Line[]; odometer: { stop: boolean; text: string } | null; earlierSales: number } {
  const h = i.history;
  const timeline: BuyerReport["timeline"] = [];
  const story: Line[] = [];
  if (i.car.year) timeline.push({ when: String(i.car.year), text: `Built${i.car.plant ? ` in ${i.car.plant}` : ""} (model year ${i.car.year})`, tag: "record" });
  if (!h || !h.stints.length) {
    story.push(line("No earlier listings of this VIN on record (the listing history wasn't checked or found nothing).", "estimate"));
    return { timeline, story, odometer: null, earlierSales: 0 };
  }
  const src = "Listing history (MarketCheck)";
  const periods = h.salePeriods.length ? h.salePeriods : [{ start: h.stints[0].firstSeen, end: h.stints[h.stints.length - 1].lastSeen }];
  const activeStart = h.forSaleSince;
  let earlierSales = 0;
  for (const p of periods) {
    const inP = h.stints.filter((s) => s.firstSeen >= p.start && s.firstSeen <= p.end);
    if (!inP.length) continue;
    const now = activeStart != null && p.end >= activeStart && h.active.length > 0;
    if (!now) earlierSales++;
    const names = inP.map((s) => s.seller).filter((n, k, all) => all.indexOf(n) === k);
    const group = dealerGroups(names)[0];
    const place = inP.find((s) => s.place)?.place ?? null;
    const who =
      names.length === 1
        ? `${names[0]}${place ? ` (${place})` : ""}`
        : group && group.members.length >= Math.ceil(names.length / 2)
          ? `${names.length} listings, most from one dealer group (names starting "${group.word}"), e.g. ${group.members[0]}${place ? ` (${place})` : ""}`
          : `${names.length} sellers, e.g. ${names.slice(0, 2).join(" and ")}`;
    const prices = inP.flatMap((s) => [s.firstPrice, s.lastPrice]).filter((x): x is number => x != null);
    const miles = inP.map((s) => s.miles).filter((x): x is number => x != null);
    const facts = [prices.length ? `asking ${usd(Math.max(...prices))}${Math.min(...prices) < Math.max(...prices) ? ` down to ${usd(Math.min(...prices))}` : ""}` : "", miles.length ? mi(Math.max(...miles)) : ""].filter(Boolean).join(", ");
    timeline.push({
      when: now ? `${shortDate(p.start)} – now` : `${shortDate(p.start)} – ${shortDate(p.end)}`,
      text: `${now ? "For sale now at" : "For sale at"} ${who}${facts ? `: ${facts}` : ""}`,
      tag: "record",
    });
  }
  if (h.priceCut) story.push(line(`Price cut from ${usd(h.priceCut.from)} to ${usd(h.priceCut.to)} since ${shortDate(h.priceCut.since)}.`, "record", src));
  if (h.daysListed != null) story.push(line(`Listed by this seller for ${h.daysListed} day${h.daysListed === 1 ? "" : "s"}${h.daysListed >= 45 ? ": room to negotiate" : ""}.`, "record", src));
  // Owners the ad claims against the sales on record: a sale needs an owner change, so more sales than owners is a question.
  const owners = i.page?.claims.owners ?? null;
  if (earlierSales > 0) {
    const first = periods[0];
    const sold = `On the market ${earlierSales} time${earlierSales === 1 ? "" : "s"} before this listing (first ${shortDate(first.start)}${i.car.year ? `, when it was ${ageText(i.car.year, new Date(`${first.start.slice(0, 10)}T12:00:00Z`))} old` : ""}).`;
    story.push(line(sold, "record", src));
    if (owners != null) {
      story.push(
        earlierSales <= owners - 1
          ? line(`The ad says ${owners} owner${owners === 1 ? "" : "s"}; ${earlierSales} earlier sale${earlierSales === 1 ? "" : "s"} on record fits that.`, "estimate")
          : line(`The ad says ${owners} owner${owners === 1 ? "" : "s"}, but the records show ${earlierSales} earlier sales: ask why, and check the history report's owner count.`, "estimate"),
      );
    }
  } else story.push(line("No earlier sale on record: this is the first time this VIN shows up for sale in the listing history.", "record", src));
  // The odometer across the records.
  let odometer: { stop: boolean; text: string } | null = null;
  if (h.rollback) {
    odometer = { stop: true, text: `The odometer went backwards: ${mi(h.rollback.from)} on ${shortDate(h.rollback.fromDate)}, then ${mi(h.rollback.to)} on ${shortDate(h.rollback.toDate)}${h.rollback.confirmed ? "" : " (one record: could be a typo)"}.` };
  } else {
    const earlier = h.stints.filter((s) => s.miles != null && s.lastSeen < (activeStart ?? "9999")).sort((a, b) => a.lastSeen.localeCompare(b.lastSeen));
    const e = earlier[earlier.length - 1];
    if (e && i.miles != null && e.miles != null && i.miles >= e.miles) {
      const years = (i.now.getTime() - Date.parse(`${e.lastSeen.slice(0, 10)}T12:00:00Z`)) / (365.25 * 86_400_000);
      const rate = years >= 0.25 ? Math.round((i.miles - e.miles) / years / 100) * 100 : null;
      odometer = { stop: false, text: `Odometer: ${mi(e.miles)} on ${shortDate(e.lastSeen)}, ${mi(i.miles)} now${rate != null ? `: about ${rate.toLocaleString("en-US")} miles a year since, ${rate > 40_000 ? "very fast (ask how it was used)" : "which fits"}` : ""}. The miles only went up.` };
    } else if (e && i.miles != null && e.miles != null && i.miles < e.miles) {
      odometer = { stop: true, text: `The ad's ${mi(i.miles)} is less than the ${mi(e.miles)} on record on ${shortDate(e.lastSeen)}: an odometer that went backwards, or a wrong number in the ad. Prove the real miles before anything else.` };
    } else odometer = { stop: false, text: "No earlier mileage on record to compare with the ad's." };
  }
  return { timeline, story, odometer, earlierSales };
}

/** The out-the-door cost: the price, the dealer fee when it's printed, the state's tax where he registers. */
function otdOf(i: ReportInput): BuyerReport["money"]["otd"] {
  const fee = i.page?.docFee ?? null;
  const inside = fee == null && i.page?.feeTerms === "included";
  const lines: BuyerReport["money"]["otd"]["lines"] = [{ label: "Asking price", amount: i.price, note: null }];
  lines.push(inside ? { label: "Dealer fee", amount: null, note: "in the price, the page says" } : fee != null ? { label: "Dealer fee (printed on the page)", amount: fee, note: null } : { label: "Dealer fee", amount: null, note: i.seller.kind === "private" ? "none from a private seller" : "not printed: ask for it in writing" });
  let tax = 0;
  let href: string | null = null;
  if (i.buyerState) {
    const t = vehicleTax(i.buyerState, { taxable: i.price + (fee ?? 0), price: i.price, seller: i.seller.kind === "private" ? "private" : "dealer", modelYear: i.car.year, localPct: 0, now: i.now });
    for (const l of t.lines) {
      lines.push({ label: `${l.label} (registering in ${i.buyerState})`, amount: Math.round(l.amount), note: l.note ?? null });
      tax += l.amount;
    }
    href = STATE_TAX[i.buyerState]?.source ?? null;
  } else lines.push({ label: "Tax", amount: null, note: "set a ZIP on the search to work it out" });
  lines.push({ label: "Title and plates", amount: null, note: "your state's fees, not included" });
  const feeKnown = fee != null || inside || i.seller.kind === "private";
  const sum = Math.round(i.price + (fee ?? 0) + tax);
  const terms = i.page?.feeTerms === "excluded" ? "The page says the price excludes tax, title and fees. " : i.page?.feeTerms === "included" ? "The page says the price includes the dealer's fees. " : "";
  return {
    lines,
    total: feeKnown && i.buyerState ? sum : null,
    note: `${terms}${feeKnown && i.buyerState ? `About ${usd(sum)} before title and plates.` : `At least ${usd(sum)}${feeKnown ? "" : " plus the dealer fee"}${i.buyerState ? "" : " plus tax"}, before title and plates.`}`,
    href,
  };
}

/** How to settle an unknown rule, for free where there's a way. */
function settle(id: FitItem["id"], page: PageRead | null): { settle: string | null; href: string | null } {
  const report = page?.links.carfax ?? page?.links.autocheck ?? null;
  if (id === "title") return report ? { settle: "Open the free history report the dealer links", href: report } : { settle: "Ask for the history report, and run the VIN through NICB VINCheck (free)", href: REF.nicbVincheck.href };
  if (id === "accidents") return report ? { settle: "Open the free history report the dealer links", href: report } : { settle: page?.claims.cleanHistory ? `The ad says "${page.claims.cleanHistory}": ask the dealer to send that report` : "A Carfax or AutoCheck report settles it: ask the seller for one", href: null };
  return { settle: null, href: null };
}

/** The whole report from what the checks found. */
/** NHTSA writes makes in capitals ("HONDA", "MERCEDES-BENZ"): written as people do, short ones (BMW, GMC) kept. */
export function niceMake(make: string | null): string | null {
  if (!make || make !== make.toUpperCase() || make.length <= 3) return make;
  return make.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
}

export function buildReport(input: ReportInput): BuyerReport {
  const i: ReportInput = { ...input, car: { ...input.car, make: niceMake(input.car.make) } };
  const p = i.page;
  const life = lifeOf(i);
  const rules = i.rules.map((r) => {
    const { status, detail } = r;
    return { rule: r.rule, status, detail, ...(status === "unknown" ? settle(r.id, p) : { settle: null, href: null }) };
  });
  const photoReads = i.photos?.reads ?? [];
  const sawOdometer = photoReads.some((r) => r.odometer != null);
  // The dashboard shows other miles than the ad: never a Buy until the seller explains it.
  const odoOff = photoReads.find((r) => r.odometer != null && i.miles != null && milesOff(r.odometer, i.miles)) ?? null;
  const sawVin = photoReads.some((r) => r.vin != null || r.shows === "document");
  // The page's own count ("Photos (36)"): only some photos are read, and what those don't show another may (Dec 27: 3 of
  // a dealer's 36 were read, and the report said the listing had no odometer photo).
  const counted = p?.photoCount ?? 0;
  const photoTotal = Math.max(counted, i.photos?.total ?? 0);
  const partial = !counted || photoReads.length < photoTotal;
  // A dashboard photo may show the miles even when the AI made none out: he can look himself (photo 26 of 36, Dec 27).
  const dash = photoReads.filter((r) => r.shows === "dashboard").map((r) => r.n);
  const missing = i.photos ? [...(sawOdometer ? [] : [dash.length ? `No odometer reading made out: the dashboard is in photo ${dash.join(" and ")}, so look there yourself` : partial ? "The photos looked at don't show the odometer reading" : "No photo shows the odometer reading"]), ...(sawVin ? [] : [partial ? "The photos looked at don't show the VIN plate or door sticker" : "No photo of the VIN plate or door sticker"]), ...(photoReads.some((r) => r.signs.some((s) => s.where === "underside")) ? [] : [partial ? "The photos looked at don't show underneath the car" : "No photo underneath the car"])] : [];
  const wear = (i.photos?.findings ?? []).filter((f) => f.tone === "info" && /worn|hazy/i.test(f.title));

  // The call: a Stop or a broken rule is Skip; a Strong car with every rule met and all of `evidence` on record is Buy;
  // otherwise Buy if, unless a better car is already found or the price is over the likely value (then not as listed).
  const unmet = rules.filter((r) => r.status === "unmet");
  const unknown = rules.filter((r) => r.status === "unknown");
  // The same listing, or the same VIN at another address (one car syndicated to another site), is this car itself.
  const myVin = i.vin?.toUpperCase() ?? null;
  const alts = i.alternatives.filter((a) => !sameListing(a.url, i.url) && !(myVin && a.vin && a.vin.toUpperCase() === myVin)).slice(0, 3).map((a) => ({ ...a, name: clip(a.name, 120), note: clip(a.note, 160) }));
  const instead = alts.find((a) => betterAlt(a, { year: i.car.year, miles: i.miles, price: i.price, fee: p?.docFee ?? null })) ?? null;
  const m = i.money;
  const stop = i.stops.length > 0 || !!life.odometer?.stop;
  // "Buy it" only on positive evidence (audit Deep Check risk 3): a missing check is never read as a passed one.
  const evidence: BuyEvidence = {
    priced: !!m,
    titleOnRecord: rules.some((r) => /title/i.test(r.rule) && r.status === "met"),
    rulesMet: rules.length > 0 && rules.every((r) => r.status === "met"),
    pageRead: !!p,
    feesKnown: p?.docFee != null || i.seller.kind === "private" || p?.feeTerms === "included",
    vinDecoded: !!i.vin && i.car.decoded && i.car.vinOk !== false,
    pageAgrees: !i.pageCheck?.otherVin && !i.pageCheck?.unsure && !i.pageCheck?.price,
    // Another listing of the same VIN with other miles (R15): one of the two odometer readings is wrong.
    milesAgree: !odoOff && !(i.copies ?? []).some((c) => c.miles != null && i.miles != null && Math.abs(c.miles - i.miles) >= MILES_DISAGREE),
  };
  // The page asks more than the card (audit Deep Check risk 4): the call is judged at the higher of the two prices.
  const asks = Math.max(i.price, i.pageCheck?.price?.page ?? 0);
  const call: Call =
    stop || unmet.length || i.verdict.decision === "skip"
      ? "skip"
      : i.verdict.decision === "strong" && !unknown.length && m && i.price <= m.likely && !buyBlockers(evidence).length && !p?.pending
        ? "buy"
        : instead || (m && asks > m.likely)
          ? "not-as-listed"
          : "buy-if";

  const conditions: string[] = [];
  if (call === "buy-if" || call === "not-as-listed") {
    if (p?.pending) conditions.push('The seller says it\'s still for sale (the ad is marked "Pending")');
    if (!i.vin) conditions.push("The seller sends the VIN, and it matches the car in the ad (nothing on record can be checked without it)");
    for (const r of unknown) conditions.push(r.rule === "Clean title" || /title/i.test(r.rule) ? "A history report shows a clean title" : /accident/i.test(r.rule) ? "A history report shows no accidents" : `Confirm: ${r.rule}`);
    if (odoOff) conditions.push(`The seller explains, with records, why the dashboard in photo ${odoOff.n} reads ${odoOff.odometer!.toLocaleString("en-US")} miles and the ad says ${i.miles!.toLocaleString("en-US")}`);
    for (const b of buyBlockers(evidence)) if (!i.vin && b === BLOCKER.vinDecoded) continue; else if (odoOff && b === BLOCKER.milesAgree) continue; else if (!conditions.includes(b) && !(b === BLOCKER.rulesMet && unknown.length)) conditions.push(b);
    if (i.battery?.over) conditions.push("A hybrid battery health test comes back good");
    if (i.photos && !sawOdometer) conditions.push("An odometer photo (or your own look) matches the ad's miles");
    if (m?.open != null && m.open < i.price) conditions.push(`The price comes down toward ${usd(m.open)}`);
  }

  const pc = i.pageCheck;
  const pageWhy = pc?.otherVin
    ? [`The listing's page showed a different car (VIN ${pc.otherVin}), not this one: its words, fees and photos weren't used. Ask the seller whether this car is still for sale.`]
    : pc?.unsure
      ? [`The listing's page was set aside: ${pc.unsure}. Its words, fees and photos weren't used.`]
    : pc?.price
      ? [`The listing's page now asks ${usd(pc.price.page)}; the search card said ${usd(pc.price.card)}. This report uses the card's price: confirm the real price in writing before anything else.`]
      : [];
  const why = [...pageWhy, ...i.stops.map((s) => clip(s, 300)), ...(life.odometer?.stop ? [life.odometer.text] : []), ...unmet.map((r) => `Doesn't meet your rule "${r.rule}": ${r.detail}.`), ...i.verdict.reasons].filter((x, k, all) => all.indexOf(x) === k).slice(0, 5);
  if (instead) why.push(`Auto search already found a ${instead.name} with ${instead.miles != null && i.miles != null ? `${(i.miles - instead.miles).toLocaleString("en-US")} fewer` : "fewer"} miles for ${usd(instead.cost)}${instead.feesIn ? " with fees" : ""}, its clean title on record.`);

  // The car.
  const car: Line[] = [];
  const said = [i.car.year, i.car.make, i.car.model, i.car.trim].filter(Boolean).join(" ");
  // A check digit only catches a mistyped VIN: it says nothing about whether the VIN is this car's.
  const digit = i.car.vinOk ? "; its check digit is valid (that only catches typos)" : "";
  if (i.vin && i.car.vinOk === false) {
    car.push(line(`VIN ${i.vin} fails the check digit: ask for a photo of the VIN plate.`, "record", "NHTSA VIN decoder", raw.decode(i.vin)));
  } else if (i.vin && i.car.decoded) {
    const decodedAs = [i.car.year, i.car.make, i.car.decodedTrim?.toLowerCase().startsWith((i.car.model ?? "").toLowerCase()) ? null : i.car.model, i.car.decodedTrim].filter(Boolean).join(" ");
    car.push(line(`VIN ${i.vin}${decodedAs ? ` decodes to a ${decodedAs}` : ""}${i.car.plant ? `, built in ${i.car.plant}` : ""}${digit}.`, "record", "NHTSA VIN decoder", raw.decode(i.vin)));
  } else if (i.vin) {
    // The decoder didn't answer: nothing here is NHTSA's word. The year, make and model are the listing's.
    car.push(line(`VIN ${i.vin}: VIN decode unavailable this time (NHTSA's decoder didn't answer)${digit}. Open the decoder to check it yourself.`, "estimate", "NHTSA VIN decoder", raw.decode(i.vin)));
    if (said) car.push(line(`Listing says: ${said}. Not confirmed by the VIN.`, "seller"));
  } else car.push(line("No VIN in the listing: ask for it before anything else (every record check needs it).", "estimate"));
  if (i.car.trim && i.car.decodedTrim && !i.car.decodedTrim.toLowerCase().includes(i.car.trim.toLowerCase().split(" ")[0])) car.push(line(`The ad says ${i.car.trim}; the VIN says ${i.car.decodedTrim}. Check the badges and the equipment on the car.`, "estimate"));
  if (i.miles != null && i.car.year) car.push(line(`${mi(i.miles)} in ${ageText(i.car.year, i.now)}: about ${(Math.round(i.miles / carAgeYears(i.car.year, i.now) / 100) * 100).toLocaleString("en-US")} a year (the US average is about 13,500).`, "estimate", "VinVerdict, from the ad's miles and model year"));
  if (p?.equipment.length) car.push(line(`Equipment the ad lists: ${p.equipment.join(", ")}.`, "seller"));
  if (i.car.color) car.push(line(`Color: ${i.car.color}.`, "seller"));

  // The seller.
  const seller: Line[] = [];
  const where = [i.seller.city, i.seller.state].filter(Boolean).join(", ");
  seller.push(line(`${i.seller.name ?? (i.seller.kind === "private" ? "A private seller" : "The seller")}${where ? `, ${where}` : ""}${i.seller.kind === "dealer" ? " (a dealer)" : i.seller.kind === "private" ? " (private seller)" : ""}.`, "seller"));
  // The same VIN listed elsewhere (R15): one car, so never an alternative, but what that listing says is shown as its own,
  // right after the seller's name so a trimmed report (fitReport keeps 3 seller lines) still carries a disagreeing copy.
  for (const c of (i.copies ?? []).filter((c) => Number.isFinite(c.price) && c.price > 0).slice(0, 3)) {
    let at = "another site";
    try {
      at = new URL(c.url).hostname.replace(/^www\./, "");
    } catch {
      // the address stays "another site"
    }
    const miles = c.miles != null && i.miles != null && Math.abs(c.miles - i.miles) >= 100 ? ` with ${mi(c.miles)} (this ad says ${mi(i.miles)})` : "";
    const price = c.price !== i.price ? ` (${usd(Math.abs(c.price - i.price))} ${c.price < i.price ? "less" : "more"} than here)` : "";
    seller.push(line(`The same VIN is also listed${c.seller ? ` by ${clip(c.seller, 80)}` : ""} on ${at} for ${usd(c.price)}${price}${miles}. Ask which listing is current${miles ? " and which odometer reading is right" : ""}.`, "seller", at, /^https:\/\//.test(c.url) ? c.url : null));
  }
  if (p?.claims.cleanHistory || p?.claims.noAccidents) seller.push(line(`The ad claims ${[p.claims.cleanHistory ? `"${p.claims.cleanHistory}"` : "", p.claims.noAccidents ? "no accidents" : "", p.claims.owners ? `${p.claims.owners} owner${p.claims.owners === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ")}${p.links.carfax || p.links.autocheck ? "" : ", but the page links no report"}. Until you see the report it's only the seller's word.`, "seller"));
  if (p?.claims.bhph) seller.push(line("Offers Buy Here Pay Here (in-house) financing: those loans often carry high rates. Arrange your own loan or pay cash, and negotiate the price before any financing talk.", "seller"));
  if (p?.claims.warranty) seller.push(line(`Mentions a warranty: "${p.claims.warranty}". Get its terms in writing.`, "seller"));
  else if (p?.claims.asIs) seller.push(line("Sold as-is: once you drive off, repairs are yours. That makes an inspection before paying essential.", "seller"));
  else if (i.seller.kind === "dealer") seller.push(line("The page says nothing about a warranty: assume as-is unless they put one in writing.", "estimate"));
  if (p?.claims.certified) seller.push(line("Says certified pre-owned: ask whose certification (the maker's or the dealer's own).", "seller"));

  // Money.
  const leverage: string[] = [];
  if (i.history?.priceCut) leverage.push(`Already cut ${usd(i.history.priceCut.from - i.history.priceCut.to)} (from ${usd(i.history.priceCut.from)}): the dealer is moving on price.`);
  if (i.history?.daysListed != null && i.history.daysListed >= 30) leverage.push(`It has been listed ${i.history.daysListed} days.`);
  if (m?.leverage != null && m.leverage < i.price) leverage.push(`A similar car is for sale at about ${usd(m.leverage)}.`);
  if (wear.length) leverage.push(`Wear in the photos (${wear.map((w) => w.title.replace(/, photo \d+$/, "").toLowerCase()).join("; ")}): fair to ask for something off.`);
  if (i.battery?.over) leverage.push("The hybrid battery is past the maker's warranty: a weak battery reading is a reason to walk or ask for a lot off.");
  const offer = m
    ? [m.open != null && m.open < i.price ? `Open at ${usd(m.open)}` : "", m.walkAway != null && m.walkAway < i.price ? `walk away above ${usd(m.walkAway)}` : m.walkAway != null ? "the asking price is already inside the fair range: don't pay more than asking" : ""].filter(Boolean).join("; ") || null
    : null;
  const fair = m ? line(`Fair price ${usd(m.low)}–${usd(m.high)}, most likely ${usd(m.likely)} (${m.confidence} confidence: ${m.basis})${m.label ? `. On price alone: ${m.label}` : ""}.`, "estimate", "VinVerdict's price check") : null;

  // Cost to own.
  const costs: Line[] = [];
  if (i.battery) costs.push(line(`${i.battery.text}.${i.battery.over ? " A replacement is a major repair: get a battery health reading before buying, and a written quote if it's weak." : ""}`, "record", "The maker's published warranty", i.battery.href));
  for (const b of i.breaks.slice(0, 3)) costs.push(line(b, "record", "NHTSA owner complaints and the maker's bulletins", REF.nhtsaData.href));
  if (i.complaints && i.complaints.total > 0 && i.complaints.top.length) {
    costs.push(line(`Owners' complaints to NHTSA for this model year: ${i.complaints.total} in all, most about ${i.complaints.top.slice(0, 3).map((c) => `${c.component.toLowerCase()} (${c.count})`).join(", ")}. A count of reports, not a failure rate: ask the inspector to look at these first.`, "record", "NHTSA complaints", REF.nhtsaData.href));
  }
  const recalls = i.recalls.slice(0, 6).map((r) => ({ id: r.campaign, part: clip(r.component.toLowerCase().split(":")[0] ?? r.component, 60), what: defect(r.summary), risk: firstSentence(r.consequence), fix: firstSentence(r.remedy), href: REF.nhtsaRecalls.href }));

  // What to ask the dealer, then the free checks, then the inspection.
  const ask: string[] = [];
  if (p?.pending) ask.push('whether it\'s still for sale (the ad says "Pending")');
  if (!i.vin) ask.push("the full VIN, with a photo of its plate on the dashboard");
  const titleUnknown = rules.some((r) => r.status === "unknown" && /title|accident/i.test(r.rule));
  if (titleUnknown && !(p?.links.carfax || p?.links.autocheck)) ask.push(p?.claims.cleanHistory ? `the ${p.claims.cleanHistory.replace(/^clean\s+/i, "")} report your ad mentions` : "a Carfax or AutoCheck report");
  if (i.seller.kind !== "private" && (p?.docFee == null || p?.feeTerms === "excluded")) ask.push("the out-the-door price in writing, with every fee listed");
  if (!sawOdometer || odoOff) ask.push("a clear photo of the odometer with the car running");
  if ((i.miles ?? 0) >= 100_000 || i.battery?.over) ask.push(`any service records${i.car.hybrid ? ", especially for the hybrid system" : ""}`);
  if (recalls.length) ask.push(`whether ${recalls.length === 1 ? `recall ${recalls[0].id} has` : `recalls ${recalls.map((r) => r.id).join(" and ")} have`} been done on this car`);
  const carLabel = [i.car.year, i.car.make, i.car.model, i.car.trim].filter(Boolean).join(" ") || i.name;
  const message = ask.length
    ? `Hi, I'm interested in the ${carLabel}${i.vin ? ` (VIN ${i.vin})` : ""} listed at ${usd(i.price)}. Before I come see it, could you send me: ${ask.map((a, k) => `${k + 1}) ${a}`).join("; ")}? Thank you.`
    : `Hi, I'm interested in the ${carLabel} listed at ${usd(i.price)}. Is it still available, and what is the out-the-door price? Thank you.`;
  const steps: BuyerReport["steps"] = [{ text: `Send the seller the message below${p?.phone ? `: ${p.phone}` : ""}.`, href: null }];
  if (p?.links.carfax || p?.links.autocheck) steps.push({ text: "Open the free history report the dealer links: check the title, accidents, owners and the odometer readings.", href: p.links.carfax ?? p.links.autocheck });
  if (i.vin) steps.push({ text: "Run the VIN through NICB VINCheck (free): theft and insurance total-loss records.", href: REF.nicbVincheck.href });
  if (i.vin && recalls.length) steps.push({ text: "Check this VIN for open recalls on NHTSA (free, one minute).", href: REF.nhtsaRecalls.href });
  steps.push({ text: `Get an inspection before you pay${i.car.make ? ` (a ${i.car.make} dealer or an independent shop${i.car.hybrid ? " that knows hybrids" : ""})` : ""}${i.car.hybrid ? ", including a hybrid battery health reading" : ""}. Use the list below.`, href: null });

  // What wasn't checked: the report's own gaps always kept (at most 4 from the caller), each clipped like cleanReport
  // reads them back, so the stored report and the one read back say the same.
  const gaps = [...i.gaps.slice(0, 4)];
  if (i.vin && !i.car.decoded && i.car.vinOk !== false) gaps.push("NHTSA's VIN decode didn't answer: the year, make and model are the listing's word, not the VIN's.");
  if (!p) gaps.push("The listing's page wasn't read this time: its description, fees and photos aren't in this report.");
  if (p && !i.photos) gaps.push("The photos weren't read this time.");
  if (!m) gaps.push("Not priced: no fair price or offer this time.");

  return {
    v: 1, key: i.key, url: i.url, name: i.name, ...(where ? { place: where } : {}), price: i.price, miles: i.miles, vin: i.vin, at: i.at,
    call, ...(call === "not-as-listed" ? { because: m && asks > m.likely ? "price" as const : "better-car" as const } : {}), headline: clip(i.verdict.headline, 300), why: why.slice(0, 6).map((w) => clip(w, 400)), by: i.verdict.by,
    conditions: conditions.slice(0, 6), instead,
    rules, car, timeline: life.timeline.slice(0, 8),
    story: [...(life.odometer ? [line(life.odometer.text, life.odometer.text.startsWith("No earlier") ? "estimate" : "record", "Listing history (MarketCheck)")] : []), ...life.story].slice(0, 6),
    photos: i.photos ? { read: photoReads.length, total: photoTotal, seen: i.photos.findings.slice(0, 8).map((f) => line(`${f.title}. ${f.text}`, "estimate", "VinVerdict's read of the listing photos")), missing } : null,
    seller,
    money: { fair, otd: otdOf(i), offer, leverage: leverage.slice(0, 5), alternatives: alts },
    costs, recalls, steps, message: clip(message, 900), phone: p?.phone ?? null,
    checklist: i.checklist.slice(0, 10).map((c) => clip(c, 240)),
    changeMind: [...new Set(i.verdict.changeMind)].slice(0, 4).map((c) => clip(c, 300)),
    gaps: gaps.filter((g, k, all) => all.indexOf(g) === k).slice(0, 8).map((g) => clip(g, 300)),
    evidence,
    ...(pc?.price ? { pagePrice: pc.price.page } : {}),
  };
}

/**
 * The same report with the AI's checked verdict in place of the code's, when the AI answered later (lib/searches/deep-ai).
 * Everything found stays; the AI can only make the call more careful, never less (its limits are the code's own).
 */
export function withVerdict(r: BuyerReport, was: string[], v: { decision: "skip" | "closer-look" | "strong"; headline: string; reasons: { text: string }[]; changeMind: string[]; by: "ai" | "code" }): BuyerReport {
  const old = new Set(was.map((x) => clip(x, 400)));
  const at = r.why.findIndex((w) => old.has(w));
  const kept = r.why.filter((w) => !old.has(w));
  const k = at < 0 ? kept.length : r.why.slice(0, at).filter((w) => !old.has(w)).length;
  const reasons = v.reasons.map((x) => clip(x.text, 400));
  const why = [...kept.slice(0, k), ...reasons, ...kept.slice(k)].filter((x, i, all) => all.indexOf(x) === i).slice(0, 6);
  const call: Call = v.decision === "skip" ? "skip" : r.call === "buy" && v.decision !== "strong" ? "buy-if" : r.call;
  return {
    ...r, call, headline: clip(v.headline, 300), why, by: v.by, changeMind: [...new Set(v.changeMind)].slice(0, 4).map((c) => clip(c, 300)),
    conditions: call === "buy-if" && r.call === "buy" ? [clip(`What the review raised is settled: ${reasons[0] ?? v.headline}`, 300)] : call === "skip" ? [] : r.conditions,
  };
}

/**
 * The quality gate (so a report is never useless again): what a buyer can't decide without. Returns the problems;
 * an empty list means the report is decision-ready.
 */
export function reportProblems(r: BuyerReport, had: { history: boolean }): string[] {
  const out: string[] = [];
  if (!r.headline && !r.why.length) out.push("no reason for the call");
  if (!r.rules.length) out.push("no rules scorecard");
  for (const x of r.rules) if (x.status === "unknown" && !x.settle && /title|accident/i.test(x.rule)) out.push(`no way to settle "${x.rule}"`);
  if (!r.money.fair && !r.gaps.some((g) => /priced/i.test(g))) out.push("no fair price and no reason why");
  if (had.history && r.timeline.length < 2) out.push("history on record but no timeline");
  if (r.call !== "buy" && r.call !== "skip" && !r.conditions.length) out.push("a conditional call with no conditions");
  if (r.call === "buy" && buyBlockers(r.evidence).length) out.push(`a Buy without positive evidence (${buyBlockers(r.evidence).length} missing)`);
  if (r.call === "buy" && r.pagePrice != null) out.push("a Buy while the listing's page asks another price");
  if (r.call !== "skip" && r.why.some((w) => /showed a different car/.test(w)) && r.evidence?.pageRead) out.push("another car's page read as this one's");
  if (/walk away above \$([\d,]+)/.test(r.money.offer ?? "") && Number(RegExp.$1.replace(/,/g, "")) >= r.price) out.push("a walk-away price at or above the asking price");
  const texts = [...r.car, ...r.story, ...r.seller, ...r.costs].map((l) => l.text);
  if (new Set(texts).size !== texts.length) out.push("the same line twice");
  if (!r.steps.length || !r.message) out.push("no next steps");
  return out;
}

/** How a report is kept: a `push_inbox` item of kind "digest" whose `detail` is this (no new table). */
export type StoredReport = { kind: "buyer-report"; report: BuyerReport };

/** The report's place on the Deep checks page (/reports#…), from its listing key. */
export function reportAnchor(key: string): string {
  return `r-${key.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80)}`;
}

/**
 * The report trimmed to fit the inbox (its `detail` holds at most 16 KB): the inspection list, then the extra
 * photo, cost and story lines go first, never the call, the rules, the money or the steps.
 */
export function fitReport(r: BuyerReport, maxChars = 12_000): BuyerReport {
  let out = r;
  const size = () => JSON.stringify(out).length;
  const cuts: ((x: BuyerReport) => BuyerReport)[] = [
    (x) => ({ ...x, checklist: x.checklist.slice(0, 5) }),
    (x) => ({ ...x, photos: x.photos ? { ...x.photos, seen: x.photos.seen.slice(0, 4) } : null }),
    (x) => ({ ...x, recalls: x.recalls.slice(0, 3) }),
    (x) => ({ ...x, costs: x.costs.slice(0, 3), story: x.story.slice(0, 4) }),
    (x) => ({ ...x, checklist: [], money: { ...x.money, alternatives: x.money.alternatives.slice(0, 2) } }),
    (x) => ({ ...x, timeline: x.timeline.slice(-5), car: x.car.slice(0, 3), seller: x.seller.slice(0, 3) }),
  ];
  for (const cut of cuts) {
    if (size() <= maxChars) break;
    out = cut(out);
  }
  return out;
}

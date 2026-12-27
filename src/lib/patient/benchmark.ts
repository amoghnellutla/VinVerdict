/**
 * How unusual a car's price is, against cars like it (Patient Buyer, 2026-12-27). A plain matched median that anyone can
 * check, next to the price model's own typical price: when the two disagree, that lowers the confidence and never adds
 * to the discount. The searches read the cheapest cars first and stop at his price limit, so this describes those cars,
 * not the whole market, and it says so. Advertised prices, never sales. Pure.
 */
import { generationOf } from "@/lib/cars/generations";
import { feeIsExact } from "@/lib/deal/fees";
import { dealerOf, type Reviewed } from "@/lib/searches/review";
import { listingKey } from "@/lib/searches/run-view";

/** How alike: this many model years and miles either way. */
const YEARS = 1;
const MILES = 20_000;
/** Fewer than this say nothing about a typical price. */
export const MIN_COHORT = 8;
/** One seller with more than this share of them sets the price, not the market. */
const ONE_SELLER = 0.4;
/** The median and the model this far apart: neither is trusted alone. */
const DISAGREE = 0.1;

export type Benchmark = {
  n: number;
  median: number;
  /** The middle half. */
  low: number;
  high: number;
  sellers: number;
  /** The biggest seller's share. */
  topShare: number;
  /** When the longest-unseen of them was last read. */
  oldest: string;
  /** Prices compared with the dealers' fees in them, or before fees. */
  withFees: boolean;
  /** Dollars under the median; negative when over. */
  under: number;
  /** Cars asking this little or less, itself left out. */
  cheaper: number;
  solid: boolean;
  /** Why it isn't solid, and what the comparison can't see. */
  doubts: string[];
  blind: string[];
};

export const vinOf = (r: Pick<Reviewed, "vin" | "car">) => (r.vin ?? r.car.vin ?? "").toUpperCase();
export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const feeKnown = (r: Reviewed) => r.car.seller === "private" || r.car.feesIncluded === true || (!!r.car.fee && feeIsExact(r.car.fee));

/** Each car once, however many sites and searches list it: by VIN, else by its year, miles and price; the last one read stands. */
export function onceEach(rows: Reviewed[]): Reviewed[] {
  const out = new Map<string, Reviewed>();
  for (const r of rows) {
    const k = vinOf(r) || `${r.car.year}|${r.car.miles}|${r.price}`;
    const had = out.get(k);
    if (!had || r.lastSeen > had.lastSeen) out.set(k, r);
  }
  return [...out.values()];
}

/** The cars a typical asking price is taken from: same car, similar age and miles, same kind of seller; bait, branded titles and this very car left out. */
export function cohortOf(subject: Reviewed, rows: Reviewed[]): Reviewed[] {
  const c = subject.car;
  const gen = generationOf(c.make, c.model, c.year);
  const vin = vinOf(subject);
  const mine = new Set([subject.url, ...subject.alsoOn.map((a) => a.url)].map(listingKey));
  if (!gen || c.year == null || c.miles == null) return [];
  const like = rows.filter((r) => {
    const x = r.car;
    if ((vin && vinOf(r) === vin) || mine.has(listingKey(r.url)) || r.stop || r.titleRisk || x.titleBranded || x.accident === "reported") return false;
    if (x.year == null || x.miles == null || x.hybrid !== c.hybrid || generationOf(x.make, x.model, x.year) !== gen) return false;
    return Math.abs(x.year - c.year!) <= YEARS && Math.abs(x.miles - c.miles!) <= MILES && (x.seller === "private") === (c.seller === "private");
  });
  return onceEach(like);
}

export function benchmark(subject: Reviewed, rows: Reviewed[]): Benchmark | null {
  const all = cohortOf(subject, rows);
  const paid = all.filter(feeKnown);
  // Like with like: with the fees when enough of them state theirs, else every asking price before fees.
  const withFees = feeKnown(subject) && paid.length >= MIN_COHORT;
  const used = withFees ? paid : all;
  if (used.length < MIN_COHORT) return null;
  const price = (r: Reviewed) => (withFees ? r.cost : r.price);
  const s = used.map(price).sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  const m = Math.round(median(s));
  const by = new Map<string, number>();
  for (const r of used) {
    const k = dealerOf(r) ?? r.url;
    by.set(k, (by.get(k) ?? 0) + 1);
  }
  const topShare = Math.max(...by.values()) / used.length;
  const gap = subject.typical == null ? null : Math.abs(subject.typical - m) / m;
  const doubts = [
    topShare > ONE_SELLER ? "one seller has too many of them" : null,
    gap == null ? "the price model has no figure to check it against" : gap > DISAGREE ? `the price model says $${Math.round(subject.typical!).toLocaleString("en-US")}` : null,
  ].filter((x): x is string => !!x);
  const noHistory = used.filter((r) => r.car.history?.accidents == null && r.car.accident == null).length;
  return {
    n: used.length, median: m, low: at(0.25), high: at(0.75), sellers: by.size, topShare, oldest: used.map((r) => r.lastSeen).sort()[0], withFees,
    under: m - price(subject), cheaper: s.filter((p) => p <= price(subject)).length, solid: !doubts.length, doubts,
    blind: ["condition", ...(noHistory ? [`the accident history of ${noHistory}`] : []), ...(withFees ? [] : ["the dealers' fees"])],
  };
}

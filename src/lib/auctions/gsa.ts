/**
 * Auction cars, part 1: GSA Auctions (US government surplus; the official free API, api.gsa.gov). Pure: the request
 * lives in `gsa-client.ts`. Amogh's rules (2026-12-06): only cars that run and drive with no damage, within 300 miles,
 * clean title never read as "no accidents", fees only from published terms (else "not known"), and "Bid at most $X"
 * so the bid plus fees and tax stays under the cheapest comparable car to buy outright.
 *
 * The API's lots carry a spec list (Make, Model, Model Year, Mileage, VIN, Open Recall, Fuel Type) and a plain
 * "Condition & Markings" section ("This lot is in salvage condition… involved in an accident… inoperable").
 * Government vehicles come with an SF-97 (evidence of title, used to register the car); one sold as salvage gets a
 * branded SF-97 (GSA Fleet internet sale terms, 2025).
 */

export type AuctionLot = {
  source: "gsa";
  id: string;
  title: string;
  year: number | null;
  make: string | null;
  model: string | null;
  vin: string | null;
  miles: number | null;
  hybrid: boolean | null;
  /** The lot's own condition words (plain text). */
  condition: string;
  openRecall: boolean | null;
  /** The current high bid (null: no bids yet). */
  bid: number | null;
  bidders: number | null;
  /** The last day of bidding (the API gives the date only; the lot page gives the time). */
  endsOn: string;
  city: string | null;
  state: string | null;
  zip: string | null;
  url: string;
  image: string | null;
  /** Payment and pickup instructions, as the lot gives them. */
  instruction: string;
  /** Why it fails Amogh's strict filter (damage, doesn't run...), or null when it passes. */
  rejected: string | null;
};

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const clean = (s: string | null | undefined) => (s ?? "").replace(/\.+$/, "").trim() || null;

/** One "<li>Name: value</li>" from the lot's spec list. */
function spec(info: string, name: string): string | null {
  const m = new RegExp(`<li>\\s*${name}\\s*:\\s*([^<]+)</li>`, "i").exec(info);
  return m ? clean(text(m[1])) : null;
}

/** A make as the rest of VinVerdict writes it ("Ford Motor Co." → "Ford", "Chevrolet." → "Chevrolet"). */
export function normalMake(make: string | null): string | null {
  if (!make) return null;
  const m = make.replace(/\.+/g, " ").replace(/\b(motor|motors|co|company|corp|corporation|inc|usa|na)\b/gi, " ").replace(/\s+/g, " ").trim();
  return m ? m.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w+/g, (w) => w.toLowerCase()) : null;
}

// Anything but a car that runs and drives with no damage (Amogh's strict filter). The lot's own words.
const REJECT: [RegExp, string][] = [
  [/\bsalvage\b/i, "sold in salvage condition"],
  [/\b(inoperable|will not start|won'?t start|does not start|does not run|doesn'?t run|not running|non[- ]?running|will need to be towed|must be towed)\b/i, "doesn't run or drive"],
  [/\b(accident|collision|wreck)\b/i, "was in an accident"],
  [/\b(flood|fire|hail)\b/i, "flood, fire or hail"],
  [/\b(body damage|damage is present|damaged|dents?|parts are missing|missing parts|repairs are required|needs? repairs?|repairable condition|poor condition|not road ?worthy|frame damage)\b/i, "has damage or needs repairs"],
  [/\b(scrap|for parts|parts only)\b/i, "sold for parts or scrap"],
  // GSA writes "Parts may be missing, and repairs may be required" on every lot: only a named missing part counts.
  [/\b(?:is|are) missing\b/i, "has missing parts"],
  [/\b(check engine|warning light|engine light|leaks?|leaking|strange noise|knock(?:ing)?|smokes?|smoking|overheat\w*|slips?|slipping|grinds?|grinding|dead battery|battery is dead|does not shift|transmission (?:issue|problem))\b/i, "has a mechanical problem"],
];

/** Why a lot fails the strict filter, or null when its condition words show nothing against it. */
export function rejectReason(condition: string): string | null {
  for (const [re, why] of REJECT) if (re.test(condition)) return why;
  return null;
}

/** The vehicle lots in a GSA Auctions API response (lots with a VIN or a mileage in their spec list). */
export function parseGsa(body: unknown): AuctionLot[] {
  const rows = (body as { Results?: unknown[] })?.Results;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((raw): AuctionLot[] => {
    const x = raw as Record<string, unknown>;
    const info = typeof x.lotInfo === "string" ? x.lotInfo : "";
    const vinRaw = spec(info, "VIN");
    const milesRaw = spec(info, "Mileage");
    if (!vinRaw && !milesRaw) return [];
    const vin = vinRaw && /^[A-HJ-NPR-Z0-9]{17}$/i.test(vinRaw) ? vinRaw.toUpperCase() : null;
    const miles = milesRaw ? Number(milesRaw.replace(/[^\d]/g, "")) : NaN;
    const year = Number(spec(info, "Model Year"));
    const cond = /Condition[^<]*<\/h4>([\s\S]*?)(?:<h4>|$)/i.exec(info);
    const condition = cond ? text(cond[1]).slice(0, 600) : "";
    const fuel = spec(info, "Fuel Type");
    const model = spec(info, "Model");
    const url = typeof x.itemDescURL === "string" && /^https:\/\/(www\.)?gsaauctions\.gov\//.test(x.itemDescURL) ? x.itemDescURL : null;
    const endsOn = typeof x.aucEndDt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.aucEndDt) ? x.aucEndDt : null;
    if (!url || !endsOn) return [];
    const recall = spec(info, "Open Recall");
    const zip = typeof x.propertyZip === "string" ? (/^\d{5}/.exec(x.propertyZip)?.[0] ?? null) : null;
    return [{
      source: "gsa",
      id: `gsa:${String(x.saleNo ?? "")}:${String(x.lotNo ?? "")}`,
      title: clean(text(String(x.itemName ?? ""))) ?? "Vehicle",
      year: Number.isInteger(year) && year > 1950 && year < 2100 ? year : null,
      make: normalMake(spec(info, "Make")),
      model,
      vin,
      miles: Number.isFinite(miles) && miles >= 0 && miles < 1_000_000 ? miles : null,
      hybrid: /hybrid|electric/i.test(`${fuel ?? ""} ${model ?? ""} ${x.itemName ?? ""}`) ? true : fuel ? false : null,
      condition,
      openRecall: recall ? /^yes/i.test(recall) : null,
      bid: typeof x.highBidAmount === "number" && x.highBidAmount > 0 ? x.highBidAmount : null,
      bidders: typeof x.biddersCount === "number" ? x.biddersCount : null,
      endsOn,
      city: clean(typeof x.propertyCity === "string" ? x.propertyCity : null),
      state: typeof x.propertyState === "string" && /^[A-Z]{2}$/.test(x.propertyState.trim()) ? x.propertyState.trim() : null,
      zip,
      url,
      image: typeof x.imageURL === "string" && /^https:\/\//.test(x.imageURL) ? x.imageURL : null,
      instruction: typeof x.instruction === "string" ? x.instruction.replace(/\s+/g, " ").trim().slice(0, 400) : "",
      rejected: rejectReason(condition),
    }];
  });
}

const name = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(plugin)?hybrid$/, "");

/** Whether a lot fits a saved search: make, model, years, hybrid, miles; within `maxMiles` of the search's ZIP. */
export function lotFits(
  lot: AuctionLot,
  s: { make: string; model: string; hybrid: boolean | null; minYear: number; maxYear: number; maxMiles: number | null },
  distance: number | null,
  within = 300,
): boolean {
  if (!lot.make || name(lot.make) !== name(s.make)) return false;
  const m = name(lot.model), want = name(s.model);
  if (!m || !(m.startsWith(want) || want.startsWith(m))) return false;
  if (lot.year == null || lot.year < s.minYear || lot.year > s.maxYear) return false;
  if (s.hybrid && lot.hybrid !== true) return false;
  if (s.maxMiles != null && lot.miles != null && lot.miles > s.maxMiles) return false;
  return distance == null || distance <= within;
}

/** Whole days from `now` to the end date (0 = ends today). */
export function daysLeft(endsOn: string, now = new Date()): number {
  const end = Date.UTC(+endsOn.slice(0, 4), +endsOn.slice(5, 7) - 1, +endsOn.slice(8, 10));
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((end - today) / 86_400_000);
}

/**
 * "Bid at most": the highest bid whose total (the bid, plus tax, title and registration as a private purchase, plus
 * the buyer's fee when known) stays under `ceiling`, the out-the-door cost of the cheapest comparable car to buy
 * outright. `totalAt(bid)` gives that total; null when it can't be worked out.
 */
export function bidAtMost(ceiling: number, totalAt: (bid: number) => number | null): number | null {
  if (!(ceiling > 0) || totalAt(0) == null) return null;
  let lo = 0, hi = Math.ceil(ceiling);
  if ((totalAt(lo) ?? Infinity) >= ceiling) return null;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if ((totalAt(mid) ?? Infinity) < ceiling) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo / 50) * 50;
}

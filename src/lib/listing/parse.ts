/**
 * Pull structured facts out of pasted listing text (PLAN.md §8, paste flow
 * step 2). Pure and best-effort: every field can be null/"unknown", and the
 * VIN decode and seller checklist fill the gaps later.
 *
 * The text is only ever read with regexes; it is never rendered as HTML or
 * executed (PLAN.md §9).
 */

import { classifyTransmission, type TransmissionKind } from "@/lib/nhtsa/parse";
import { feeOnPage, readFee, settledFee } from "@/lib/deal/page-fee";
import { checkVin, normalizeVin, vinFromTypo } from "@/lib/vin";
import { carsNamed, pageSubject, sameCar, unlistedMake, type Named } from "./subject";
import { hasUnnegated, normalizeText } from "./text";

export const MAX_LISTING_CHARS = 20_000;

export type TitleStatus = "clean" | "salvage" | "rebuilt" | "flood" | "lemon" | "branded" | "unknown";
export type AccidentStatus = "none" | "reported" | "unknown";
export type SellerType = "private" | "dealer" | "unknown";
/** How the car was used before, from history boxes ("Personal use only: Yes", "previous rental"). */
export type Usage = "personal" | "fleet" | "rental" | "unknown";

export type ParsedListing = {
  /** What the paste mostly was. */
  kind: "text" | "url" | "vin";
  url: string | null;
  sourceHost: string | null;
  vin: string | null;
  /** The VIN as typed, when it was read with O/I/Q as 0/1 ("4T1B11HK8JU14588O"). */
  vinTyped?: string;
  year: number | null;
  make: string | null;
  model: string | null;
  /**
   * The trim the ad names right after the model in its title ("Camry XLE", "Accord Hybrid EX-L"), from a fixed list of
   * trim names; null when it names none (Amogh, 2026-12-10: an XLE was priced as an LE because only the feed's trim
   * was used). The ad's own word wins over a feed's for this car.
   */
  trim?: string | null;
  /** The ad itself says the car is a hybrid ("Camry Hybrid", "Hybrid: Gas/Electric"); null when it doesn't say. */
  adHybrid?: boolean | null;
  price: number | null;
  /** Dealer documentation fee mentioned in the text, if any. */
  docFee: number | null;
  miles: number | null;
  transmission: TransmissionKind;
  titleStatus: TitleStatus;
  accident: AccidentStatus;
  exteriorColor: string | null;
  ownerCount: number | null;
  /** The ad says more than one owner without a count (Autotrader's "Multiple Owners", Cars.com's "1-owner vehicle: No"). */
  ownersMultiple?: boolean;
  /** The ad's history line says "accident or damage" (Autotrader's "Accident or Damage Reported"): which one, and how bad, isn't said. */
  accidentOrDamage?: boolean;
  /** The ad's own MPG ("40 City / 38 Highway"): shown, labelled as the listing's, when the EPA figure isn't there. */
  adMpg?: { city: number; hwy: number } | null;
  sellerType: SellerType;
  usage: Usage;
  zip: string | null;
  /** Where the car is, as the ad's own "City, ST" line near its top says ("San Jose, CA"); null when it doesn't. */
  place?: string | null;
  /** "969 mi away" on sites that show distance from the buyer. */
  distanceMiles: number | null;
  /** US phone numbers in the text, as 10 digits (for the "same phone on several listings" check). */
  phones: string[];
  /** The dealer's name when the page shows it above its opening hours ("DCH Wappingers Falls Toyota / Open Today|9:00 AM"). */
  dealerName?: string | null;
  /**
   * The dealer's card with its street address, when the page has exactly one (Autotrader shows it after "Check out
   * similar styles from this dealer": name, rating, "3400 Capital Blvd, Raleigh, NC 27604", phone, hours).
   */
  dealerCard?: { name: string; city: string; state: string; zip: string } | null;
  /**
   * Facts the ad gives two different answers for ("$29,995" and "$27,995" with nothing saying which is the
   * price). The field itself is then null: VinVerdict shows "not sure" and the ad's choices, never a guess.
   * Only present when there is at least one.
   */
  unsure?: Unsure[];
  /** Every car the page names, when it names several and nothing says which one is for sale (lib/listing/subject). */
  carsNamed?: Named[];
  /** The ad's arithmetic when its price isn't the cash price (balance after a required down, required products). */
  priceTerms?: PriceTerms;
  /** The advertised price when it isn't the cash price (it needs a down payment, the dealer's financing or a trade-in, or leaves out a required product): `price` is null then. */
  advertised?: number;
  /** The ad gives the odometer only in kilometers: that figure (`miles` is it converted). */
  odometerKm?: number;
  /** A cash price and a lower price only with the dealer's financing: `price` is the cash price. */
  priceOptions?: { cash: number; financing: number; condition: string };
  /**
   * Dealer products the ad prices without saying whether they're required or already in the price ("Protection package
   * $1,495"), next to a plain price: never added, but the price is then only the least it can be.
   */
  addonsUnclear?: Addon[];
  /** The ad says dealer fees are added without giving the amount ("plus tax, title and fees"): unknown, not $0. */
  feeUnstated?: true;
  /** Odometer readings the ad dates in the past (an inspection, a service), kept apart from today's reading. */
  earlierMiles?: EarlierReading[];
  /** Facts the buyer entered or picked on the result ("What we read from the ad"), shown as "you entered". */
  fixed?: FixField[];
  /** The free AI's second reading, when the buyer asked for one: what it agreed on, added (with its quote) or disagreed on. */
  aiRead?: { field: "year" | "make" | "model" | "price" | "miles" | "exteriorColor"; value: number | string; quote: string; outcome: "agreed" | "added" | "disagreed" }[];
};

export type FixField = "year" | "make" | "model" | "price" | "docFee" | "miles" | "exteriorColor" | "titleStatus" | "sellerType";
export type UnsureField = "price" | "miles" | "year" | "make" | "model" | "exteriorColor";
/**
 * A field with more than one reading. `values` are the choices (the ad's first); `said` is set when the other readings
 * come from the seller's messages, in the order given ("198,000, then 148,000, then 198,000"): the ad didn't say them.
 */
export type Unsure = { field: UnsureField; values: (number | string)[]; said?: number[] };

// Brands in scope first (PLAN.md §1), then common others so text still parses.
export const MODELS: Record<string, string[]> = {
  Toyota: ["Camry", "Corolla Cross", "Corolla", "RAV4", "Highlander", "Prius", "Avalon", "4Runner", "Tacoma", "Tundra", "Sienna", "Venza", "C-HR", "Yaris", "Sequoia", "bZ4X", "Crown", "Grand Highlander"],
  Honda: ["Accord", "Civic", "CR-V", "HR-V", "Pilot", "Odyssey", "Fit", "Insight", "Passport", "Ridgeline", "Clarity", "Prologue"],
  Lexus: ["ES", "IS", "GS", "LS", "RX", "NX", "UX", "GX", "LX", "RC", "TX"],
  Acura: ["TLX", "ILX", "RLX", "TSX", "RDX", "MDX", "Integra", "ZDX"],
  Mazda: ["Mazda3", "Mazda5", "Mazda6", "CX-30", "CX-3", "CX-5", "CX-50", "CX-70", "CX-7", "CX-9", "CX-90", "MX-5 Miata", "Tribute"],
  Subaru: ["Outback", "Forester", "Crosstrek", "Impreza", "Legacy", "Ascent", "WRX", "BRZ"],
  Hyundai: ["Elantra", "Sonata", "Tucson", "Santa Fe", "Kona", "Palisade", "Accent", "Venue", "Ioniq"],
  Kia: ["Optima", "K5", "Forte", "Rio", "Sorento", "Sportage", "Soul", "Telluride", "Niro", "Seltos"],
  Nissan: ["Altima", "Sentra", "Maxima", "Versa", "Rogue", "Murano", "Pathfinder", "Kicks", "Leaf"],
  Ford: ["Fusion", "Focus", "Escape", "Explorer", "Edge", "F-150", "Mustang", "Bronco"],
  Chevrolet: ["Malibu", "Cruze", "Impala", "Equinox", "Traverse", "Silverado", "Bolt", "Trax"],
  // Makes people paste even though the app is tuned for Toyota and Honda. Their model names
  // only count after the make ("Model 3", "Compass" and "Sierra" are ordinary words alone).
  // Not "Ram", "Mini" or "Lincoln": they're too common as plain words ("mini van", "Lincoln, NE").
  BMW: ["3 Series", "5 Series", "7 Series", "X1", "X2", "X3", "X4", "X5", "X6", "X7", "i4", "iX"],
  "Mercedes-Benz": ["C-Class", "E-Class", "S-Class", "CLA", "GLA", "GLB", "GLC", "GLE", "GLS"],
  Audi: ["A3", "A4", "A5", "A6", "Q3", "Q5", "Q7", "Q8", "e-tron"],
  Volkswagen: ["Jetta", "Passat", "Tiguan", "Atlas", "Golf", "Taos", "ID.4"],
  Jeep: ["Grand Cherokee", "Cherokee", "Wrangler", "Compass", "Renegade", "Gladiator"],
  Tesla: ["Model 3", "Model Y", "Model S", "Model X"],
  GMC: ["Sierra", "Terrain", "Acadia", "Yukon"],
  Dodge: ["Charger", "Challenger", "Durango", "Grand Caravan"],
  Volvo: ["XC40", "XC60", "XC90", "S60"],
  Buick: ["Encore", "Enclave", "Envision"],
  Cadillac: ["Escalade", "XT4", "XT5", "XT6", "CT5"],
  Infiniti: ["Q50", "QX50", "QX60"],
  Mitsubishi: ["Outlander", "Mirage", "Eclipse Cross"],
  Porsche: ["911", "718", "Cayenne", "Macan", "Panamera", "Taycan"],
  // Longest names first: "Range Rover Sport" must not read as "Range Rover" (real case 31).
  "Land Rover": ["Range Rover Sport", "Range Rover Velar", "Range Rover Evoque", "Range Rover", "Discovery Sport", "Discovery", "Defender", "LR4", "LR3", "LR2"],
  Jaguar: ["F-Pace", "E-Pace", "I-Pace", "F-Type", "XF", "XE", "XJ"],
  Genesis: ["GV80", "GV70", "GV60", "G90", "G80", "G70"],
  "Alfa Romeo": ["Giulia", "Stelvio", "Tonale"],
  Maserati: ["Ghibli", "Levante", "Quattroporte", "Grecale"],
  Chrysler: ["Pacifica", "300", "Voyager", "Town & Country"],
  Fiat: ["500X", "500L", "500"],
  // The MKZ Hybrid shows up in hybrid-sedan searches (run of Dec 16, 1:34 PM).
  Lincoln: ["MKZ", "MKX", "MKC", "Continental", "Nautilus", "Aviator", "Corsair", "Navigator"],
  Rivian: ["R1S", "R1T"],
};
/** Makes whose model names are matched only after the make is named. */
export const MODEL_NEEDS_MAKE = new Set(["Lincoln", "Land Rover", "Jaguar", "Genesis", "Alfa Romeo", "Maserati", "Chrysler", "Fiat", "Rivian", "Porsche", "BMW", "Mercedes-Benz", "Audi", "Volkswagen", "Jeep", "Tesla", "GMC", "Dodge", "Volvo", "Buick", "Cadillac", "Infiniti", "Mitsubishi"]);
export const MAKE_ALIASES: Record<string, string> = { chevy: "Chevrolet", vw: "Volkswagen", mercedes: "Mercedes-Benz", benz: "Mercedes-Benz" };

const COLORS = ["black", "white", "silver", "gray", "grey", "blue", "red", "green", "brown", "beige", "gold", "tan", "orange", "yellow", "purple", "maroon", "burgundy", "charcoal", "pearl"];
/** Makes the reader knows (for checking a make the buyer types in). */
export const KNOWN_MAKES: readonly string[] = Object.keys(MODELS);

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function parseNumber(num: string, k?: string): number {
  const n = Number(num.replace(/,/g, ""));
  return k ? Math.round(n * 1000) : n;
}

// Links a listing page often contains that are never the listing itself: the seller's
// walk-around video, social profiles, photo albums, maps, and history-report links.
const NOT_LISTING_HOST = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|instagram\.com|tiktok\.com|twitter\.com|x\.com|imgur\.com|dropbox\.com|maps\.app\.goo\.gl|goo\.gl|carfax\.com|autocheck\.com|nhtsa\.gov|vehiclehistory\.gov)$/;

function findUrl(raw: string): { url: string | null; host: string | null } {
  for (const m of raw.matchAll(/https?:\/\/[^\s<>"')]+/gi)) {
    try {
      const u = new URL(m[0]);
      const host = u.hostname.replace(/^www\./, "");
      if (NOT_LISTING_HOST.test(host) || (host === "google.com" && /^\/maps/.test(u.pathname))) continue;
      // A site's home page ("Register at https://www.salvagereseller.com") isn't a listing.
      if (u.pathname.replace(/\/+$/, "") === "" && !u.search) continue;
      return { url: u.toString(), host };
    } catch {
      // not a valid URL: try the next one
    }
  }
  return { url: null, host: null };
}

function findVin(raw: string): { vin: string | null; typed: string | null } {
  // Candidates: 17-char runs of VIN characters that contain at least one digit and one letter.
  const candidates = (raw.toUpperCase().match(/\b[A-HJ-NPR-Z0-9]{17}\b/g) ?? []).filter(
    (c) => /\d/.test(c) && /[A-Z]/.test(c),
  );
  const good = candidates.find((c) => checkVin(c).ok);
  if (good) return { vin: good, typed: null };
  // A VIN glued to the word before it on a dealer page ("STOCKT210938AVIN4T1C31AK8RU067425"): only right after
  // "VIN", and only when the check digit passes.
  for (const m of raw.toUpperCase().matchAll(/VIN\s*[:#]?\s*([A-HJ-NPR-Z0-9]{17})(?![A-HJ-NPR-Z0-9])/g)) {
    if (checkVin(m[1]).ok) return { vin: m[1], typed: null };
  }
  // A VIN typed by hand: with spaces or dashes, or O/I/Q for 0/1 ("4T1B 11HK 8JU1 4588O"). Only the
  // whole paste or the characters right after "VIN", and only when the check digit then passes.
  const whole = raw.toUpperCase().replace(/\bVIN(?:\s*(?:NUMBER|NO\.?|#))?\b|[\s#:.\-()]/g, "");
  const after = /\bVIN(?:\s*(?:number|no\.?|#))?\s*[:#]?\s*((?:[A-Z0-9]+[\s-]?){1,6})/i.exec(raw)?.[1] ?? "";
  const words = after.trim().split(/[\s-]+/);
  const joined = words.map((_, i) => words.slice(0, i + 1).join("")).find((j) => j.length === 17) ?? "";
  for (const typed of [whole, joined]) {
    if (typed.length !== 17) continue;
    const vin = vinFromTypo(typed);
    if (vin) return { vin, typed: typed.toUpperCase() };
  }
  // Otherwise keep the first so the scam rules can flag it.
  return { vin: candidates.length ? normalizeVin(candidates[0]) : null, typed: null };
}

/**
 * The known model of `make` that `after` starts with ("cherokee trailhawk…" → "Cherokee"), longest name first so
 * "Grand Cherokee" wins over "Cherokee". Null when the words aren't a model VinVerdict knows.
 */
export function modelNamed(make: string, after: string): string | null {
  const models = [...(MODELS[make] ?? [])].sort((a, b) => b.length - a.length);
  const head = squash(after.slice(0, 30));
  return models.find((m) => head.startsWith(squash(m))) ?? null;
}

function findMakeModel(text: string): { make: string | null; model: string | null; at: number } {
  let best: { make: string; model: string | null; at: number } | null = null;
  const modelAfter = (make: string, after: string) => {
    const head = squash(after.slice(0, 30));
    // Longest name first, so "CX-50" isn't read as "CX-5" or "Grand Cherokee" as "Cherokee".
    return [...(MODELS[make] ?? [])].sort((a, b) => b.length - a.length).find((m) => head.startsWith(squash(m))) ?? null;
  };
  // The make's first mention with a model right after it ("Toyota of Ashland … Used 2024 Toyota Camry" is a
  // Camry, not a Toyota with no model). Across makes, the earliest mention wins as before.
  const consider = (make: string, re: RegExp, len: number) => {
    let first: { make: string; model: string | null; at: number } | null = null;
    for (const m of text.matchAll(re)) {
      const model = modelAfter(make, text.slice(m.index + len));
      first ??= { make, model, at: m.index };
      if (model) {
        first = { ...first, model };
        break;
      }
    }
    if (first && (!best || first.at < (best as { at: number }).at)) best = first;
  };
  for (const make of Object.keys(MODELS)) consider(make, new RegExp(`\\b${make.toLowerCase()}\\b`, "g"), make.length);
  for (const [alias, make] of Object.entries(MAKE_ALIASES)) consider(make, new RegExp(`\\b${alias}\\b`, "g"), alias.length);
  // The make was named, but not next to a model: it's in a dealer's name ("DCH Wappingers Falls Toyota
  // Open Today"), while the heading says "2020 Camry". A model right after a year is the car itself:
  // this make's models first, then any make's (a Toyota dealer selling a "2019 Accord").
  if (best && !(best as { model: string | null }).model) {
    const found = best as { make: string; model: string | null; at: number };
    const makes = [found.make, ...Object.keys(MODELS).filter((x) => x !== found.make)];
    for (const make of makes) {
      const hit = [...(MODELS[make] ?? [])]
        .filter((model) => make === found.make || model.length >= 3)
        .sort((a, b) => b.length - a.length)
        .map((model) => ({ model, m: new RegExp(`\\b(?:19[89]\\d|20[0-4]\\d) ${model.toLowerCase().replace(/[-]/g, "[- ]?")}\\b`).exec(text) }))
        .filter((x) => x.m)
        .sort((a, b) => a.m!.index - b.m!.index)[0];
      if (hit) {
        best = { make, model: hit.model, at: hit.m!.index + 5 };
        break;
      }
    }
  }
  // No make named: a model name alone ("2017 accord") is enough.
  if (!best) {
    for (const [make, models] of Object.entries(MODELS)) {
      if (MODEL_NEEDS_MAKE.has(make)) continue;
      for (const model of models) {
        if (model.length < 3) continue; // "ES", "IS" are too ambiguous alone
        const m = new RegExp(`\\b${model.toLowerCase().replace(/[-]/g, "[- ]?")}\\b`).exec(text);
        if (m && (!best || m.index < (best as { at: number }).at)) best = { make, model, at: m.index };
      }
    }
  }
  return best ?? { make: null, model: null, at: -1 };
}

/** Where the text (normalized) names this car's make or, without it, its model, right after its year. -1 when it doesn't. */
function placeOf(text: string, c: Named): number {
  const m = new RegExp(`\\b${Number(c.year)} (?:[a-z-]+ )??(?=(?:${[c.make, c.model, ...Object.entries(MAKE_ALIASES).filter(([, m]) => m === c.make).map(([a]) => a)].filter((x): x is string => !!x).map((x) => x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[- ]/g, "[- ]?")).join("|")})\\b)`).exec(text);
  return m ? m.index + m[0].length : -1;
}

function findYear(text: string, makeAt: number): number | null {
  const max = new Date().getFullYear() + 1;
  // Not the dealer's own dates: "serving Utah since 2007", "established in 1998", "© 2025 Dealer Inc".
  const years = [...text.matchAll(/(?<![$\d,.])(?<!(?:\b(?:since|established(?: in)?|founded(?: in)?|est\.?|copyright)|©)\s?)\b(19[89]\d|20[0-4]\d)\b(?!\s*(?:k\b|,\d{3}|miles|mi\b))/g)]
    .map((m) => ({ y: Number(m[1]), at: m.index }))
    .filter(({ y }) => y >= 1981 && y <= max);
  if (years.length === 0) {
    // Short texts: "08 accord", "'15 camry" (two digits right before the make or model).
    const two = makeAt > 0 ? text.slice(Math.max(0, makeAt - 12), makeAt).match(/(?:^|[\s(])'?(\d{2})\s+(?:[a-z]+\s+)?$/) : null;
    if (two) {
      const yy = Number(two[1]);
      const y = yy <= max % 100 ? 2000 + yy : 1900 + yy;
      if (y >= 1981 && y <= max) return y;
    }
    return null;
  }
  if (makeAt >= 0) {
    // The year usually sits right before the make: "2017 Honda Accord".
    const near = years.filter(({ at }) => at < makeAt && makeAt - at <= 8);
    if (near.length) return near[near.length - 1].y;
  }
  return years[0].y;
}

// Fees a dealer charges itself (not the state's title, tag, registration or tax).
const DEALER_FEE_WORDS = String.raw`(?:dealer|doc(?:ument(?:ation|ary)?)?\.?|prep(?:aration)?|processing|service|reconditioning|recon|admin(?:istrative)?|handling|electronic(?: filing)?|e-?filing|filing|delivery|certification|cpo|etch(?:ing)?|dealer-installed|protection|appearance)`;
const STATE_FEE_WORDS = String.raw`(?:title|tags?|temp tag|registration|licen[cs]e|plates?|state|dmv|inspection|tire|government|tax(?:es)?)`;

/**
 * Amounts the ad adds to or takes off a price: dealer and state fees ("Doc Fee + $398", "$699 prep fee") and
 * discounts ("Dealer Discount $2,000", "$500 off", "Price drop $600"). Used to tell a price stack
 * (list price, discount, sale price, fees, total) from two prices that disagree.
 */
function priceAdjustments(text: string): { fees: { n: number; dealer: boolean }[]; discounts: number[] } {
  const amt = String.raw`\$\s?(\d{1,2},\d{3}|\d{1,4})(?:\.\d{2})?\b`;
  const fees: { n: number; dealer: boolean }[] = [];
  const kinds = new RegExp(`(${DEALER_FEE_WORDS}|${STATE_FEE_WORDS})`);
  for (const m of text.matchAll(new RegExp(String.raw`\b((?:[a-z-]+\.? ){0,3})fees?\b[^$\d]{0,15}${amt}`, "g"))) {
    const n = parseNumber(m[2]);
    if (n > 0 && n <= 5_000) fees.push({ n, dealer: !new RegExp(`\\b${STATE_FEE_WORDS}\\b`).test(m[1]) && (kinds.test(m[1]) || m[1].trim() === "") });
  }
  // "$699 prep fee", but not "$599 / Electronic Filing Fee $89" (the next line's label, with its own amount).
  for (const m of text.matchAll(new RegExp(`${amt}\\s*((?:${DEALER_FEE_WORDS}|${STATE_FEE_WORDS})(?: ${DEALER_FEE_WORDS}){0,2}) fees?\\b(?![^$\\d]{0,12}\\$?\\s?\\d)`, "g"))) {
    const n = parseNumber(m[1]);
    if (n > 0 && n <= 5_000) fees.push({ n, dealer: !new RegExp(`\\b${STATE_FEE_WORDS}\\b`).test(m[2]) });
  }
  const discounts: number[] = [];
  for (const m of text.matchAll(/\b(?:discount|savings?|you save|save|rebate|price (?:drop|cut|reduction)(?:ped)?|dropped|reduced(?: by)?|(?:went|gone) down by|decreased by|lowered by|dealer cash|incentives?|bonus cash|markdown)\b[^$\d]{0,12}-?\$\s?(\d{1,3}(?:,\d{3})+|\d+)/g)) {
    discounts.push(parseNumber(m[1]));
  }
  for (const m of text.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)\s*(?:off|price (?:drop|cut)|discount|savings|rebate|markdown)\b/g)) {
    discounts.push(parseNumber(m[1]));
  }
  return { fees, discounts };
}

/**
 * The dealer's fees when the ad states a total and its fees add up to it exactly: "Sale Price $21,450 /
 * Documentation Fee $599 / Electronic Filing Fee $89 / Total Price $22,138" is $688 of dealer fees, so the
 * page's total matches the ad's. State fees in the stack are left to the out-the-door estimate. Null otherwise.
 */
function feesToTotal(text: string, price: number | null): number | null {
  if (price == null) return null;
  const totals = [...text.matchAll(/\btotal(?: price)?:? \$\s?(\d{1,3}(?:,\d{3})+)/g)].map((m) => parseNumber(m[1]));
  const { fees } = priceAdjustments(text);
  const dealer = fees.filter((f) => f.dealer).reduce((s, f) => s + f.n, 0);
  const all = fees.reduce((s, f) => s + f.n, 0);
  for (const t of totals) {
    if (dealer > 0 && (t - price === dealer || t - price === all)) return dealer;
  }
  return null;
}

/**
 * A price that only holds under a condition the ad states: "Price reflects $2,995 down payment", "price is the remaining
 * balance after a required down payment of $2,995", "price requires dealer financing" or a trade-in. That price isn't
 * the cash price, so the ad's price becomes "not sure" with the condition said, and nothing downstream (the fees, the
 * out-the-door cost, the price check, the dealer message) uses it as the cash price. "Price does not require a down
 * payment" is no condition. Returns what to say, or null.
 */
/**
 * The ad's own arithmetic behind a price that isn't the cash price: a balance left after a required down payment,
 * and dealer products the ad says are required and not in the price. Kept as data so a later seller message ("we
 * removed the package") gives a separate scenario next to the ad's figure, and the header can show one total.
 */
export type PriceTerms = {
  advertised: number;
  /** The required down payment when the advertised price is the balance after it. */
  down: number | null;
  fee: number | null;
  addons: Addon[];
  /** The "was" price the ad gives, when it isn't the total itself. */
  was: number | null;
  /** Amounts of required products the seller later said were removed (seller-reported, not the ad's). */
  removed?: number[];
};

/**
 * The ad's implied total before tax and registration (every required product the ad lists), and the seller-reported one.
 * `total` is the least the ad's own numbers add up to. `potential` is set when the ad prices a product without saying
 * whether it's required or already in the price: the total if it turns out to be both (never a certain figure).
 */
export function termsTotals(t: PriceTerms): { total: number; over: number; revised: number | null; potential: number | null; unclear: Addon[] } {
  const base = t.advertised + (t.down ?? 0) + (t.fee ?? 0);
  const req = t.addons.filter((x) => x.status === "required");
  const total = base + req.reduce((s, x) => s + x.amount, 0);
  const left = req.filter((x) => !t.removed?.includes(x.amount));
  const unclear = t.addons.filter((x) => x.status === "unclear");
  return {
    total, over: total - t.advertised, revised: left.length < req.length ? base + left.reduce((s, x) => s + x.amount, 0) : null,
    potential: unclear.length ? total + unclear.reduce((s, x) => s + x.amount, 0) : null, unclear,
  };
}

/** "the $1,495 protection package is" / "the $1,495 protection package and the $995 etch are": the unclear products, named. */
export const unclearNames = (unclear: Addon[]) => `${unclear.map((x) => `the ${usdText(x.amount)} ${x.label}`).join(" and ")} ${unclear.length > 1 ? "are" : "is"}`;

/** `lined`: the same text with the ad's line breaks kept, so a product on its own line is read apart from a fee line. */
export function priceTermsData(text: string, price: number | null, fee: number | null, lined: string = text): PriceTerms | null {
  if (price == null) return null;
  const amt = String.raw`\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})`;
  if (/\bprice (?:does not|doesn'?t|won'?t) require (?:a |any )?down|\bno down payment (?:is )?(?:required|needed)|\$0 down\b/.test(text)) return null;
  // A pattern with the price in it is built anew for every price, so it's tried only on words it could match.
  const after = !/\bafter\b/.test(text) ? null :
    new RegExp(String.raw`\b(?:remaining )?balance (?:due )?after (?:a |the )?(?:required |mandatory )?(?:down payment|deposit) of ${amt}`).exec(text) ??
    new RegExp(String.raw`\bprice\b[^.!?]{0,60}\bafter (?:a |the )?(?:required |mandatory )?${amt} (?:down|deposit)`).exec(text) ??
    // "$15,900 after a $2,000 down payment": this price, directly followed by the condition.
    new RegExp(String.raw`\$\s?${price.toLocaleString("en-US").replace(/,/g, ",?")}\b(?:\s+is)?(?: the| what'?s)?(?: (?:remaining )?balance| left)?\s+after (?:a |the |your )?(?:required |mandatory )?${amt} (?:down|deposit)`).exec(text);
  // Dealer products the ad itself says are required and not in the price are added; optional ones and ones already in
  // the price aren't; one whose status the ad doesn't give is asked about, never added (a name isn't a requirement).
  const addons = addonsOf(lined);
  if (!after && !addons.some((x) => x.status === "required")) return null;
  const down = after ? parseNumber(after[1]) : null;
  const extra = addons.filter((x) => x.status === "required").reduce((s, x) => s + x.amount, 0);
  const car = price + (down ?? 0);
  const was = down != null ? [...text.matchAll(new RegExp(String.raw`\b(?:was|previously|originally|reduced from)\s*:?\s*${amt}`, "g"))].map((m) => parseNumber(m[1])).find((n) => n !== car && n !== car + extra) ?? null : null;
  return { advertised: price, down, fee, addons, was };
}

/**
 * "Cash price $16,900. Finance price $14,900 only if financed through dealer": two labelled prices, the lower one only
 * with the dealer's financing. Null unless both are labelled and differ.
 */
export function priceOptionsOf(text: string): { cash: number; financing: number; condition: string } | null {
  const amt = String.raw`\$\s?(\d{1,3}(?:,\d{3})+|\d{4,6})`;
  const cash = new RegExp(String.raw`\bcash (?:price|deal|buyers?)\b:?\s*(?:is\s*)?${amt}`).exec(text);
  const fin =
    new RegExp(String.raw`\b(?:finance|financing|financed) price\b:?\s*(?:is\s*)?${amt}`).exec(text) ??
    new RegExp(String.raw`\bprice (?:with|w/|when you use) (?:dealer |our |in-house )?financing\b:?\s*${amt}`).exec(text) ??
    new RegExp(String.raw`${amt} (?:only )?(?:with|w/|if you use|when you use|if financed (?:through|with)) (?:the )?(?:dealer |our |in-house )?(?:financing|dealer|us)\b`).exec(text);
  if (!cash || !fin) return null;
  const c = parseNumber(cash[1]);
  const f = parseNumber(fin[1]);
  if (c === f || c < 500 || f < 500) return null;
  const approved = /\bwith approved credit|\boac\b|\bwac\b/.test(text) ? " and qualify (with approved credit)" : " and qualify";
  return { cash: c, financing: f, condition: `only if you finance through the dealer${approved}` };
}

/** "Asking $14,500-$15,000", "$14,500 to $15,000 obo": a range that starts at the price read. Null otherwise. */
function priceRangeOf(text: string, price: number): [number, number] | null {
  if (!/\$\s?[\d,.]+\s*(?:-|–|—|to)\s*\$?\s?\d/.test(text)) return null;
  const p = price.toLocaleString("en-US").replace(/,/g, ",?");
  const m = new RegExp(String.raw`\$\s?${p}\b\s*(?:-|–|—|to)\s*\$?\s?(\d{1,3}(?:,\d{3})+|\d{4,6})\b(?!\s*(?:/|per\b|a month|mo\b|monthly))`).exec(text);
  if (!m) return null;
  const before = text.slice(Math.max(0, m.index - 30), m.index);
  if (/\b(?:market|value|kbb|edmunds|book|similar|range|estimate[ds]?|payments?)\b[^.!?]*$/.test(before)) return null;
  const hi = parseNumber(m[1]);
  return hi > price && hi <= price * 1.5 ? [price, hi] : null;
}

/** The terms in words, the ad's figure first, then any seller-reported change. */
export function termsText(t: PriceTerms): string {
  const p = usdText(t.advertised);
  const required = t.addons.filter((x) => x.status === "required");
  const addonNotes = t.addons
    .filter((x) => x.status === "optional" || x.status === "unclear")
    .map((x) => (x.status === "optional" ? ` The ${usdText(x.amount)} ${x.label} is optional: you can decline it.` : ` Ask whether the ${usdText(x.amount)} ${x.label} is required, and whether it's in the price.`))
    .join("");
  const { over, revised, potential, unclear, total } = termsTotals(t);
  // A product priced without its status: the ad's figure is a floor, and the total if it's required and extra is said.
  const maybe = potential != null ? ` That's at least ${usdText(total)}; potentially ${usdText(potential)} if ${unclearNames(unclear)} mandatory and not in the price.` : "";
  const gone = required.filter((x) => t.removed?.includes(x.amount));
  const scenario = revised != null
    ? ` The seller says the ${gone.map((x) => `${usdText(x.amount)} ${x.label}`).join(" and the ")} ${gone.length > 1 ? "were" : "was"} removed: ${usdText(revised)} before tax and registration in that case. Get that in writing; the ad's figure stays until then.`
    : "";
  const base = t.advertised + (t.down ?? 0) + (t.fee ?? 0);
  const withAddons = required.map((x, i) => `${usdText(base + required.slice(0, i + 1).reduce((s, y) => s + y.amount, 0))} with the required ${usdText(x.amount)} ${x.label}`).join(", ");
  const was = t.was ? `, more than the ${usdText(t.was)} it says it was` : "";
  if (t.down != null) {
    const car = t.advertised + t.down;
    if (required.length) {
      return `${p} is what's left after a required ${usdText(t.down)} down: ${usdText(car)} for the car${t.fee ? `, ${usdText(car + t.fee)} with the ${usdText(t.fee)} fee` : ""}, ${withAddons}, before tax and registration (${usdText(over)} more than the advertised ${p})${was}. Ask for the cash price in writing.${maybe}${addonNotes}${scenario}`.replace(/\.$/, "");
    }
    return `${p} is what's left after a required ${usdText(t.down)} down: ${usdText(car)} for the car${t.fee ? `, ${usdText(car + t.fee)} with the ${usdText(t.fee)} fee before tax and registration` : ""}${was}. Ask for the cash price in writing${maybe || addonNotes ? `.${maybe}${addonNotes}`.replace(/\.$/, "") : ""}`;
  }
  return `${p} plus required dealer products: ${t.fee ? `${usdText(base)} with the ${usdText(t.fee)} fee, ` : ""}${withAddons}, before tax and registration (${usdText(over)} more than the advertised ${p}). Ask for the price without them, in writing.${maybe}${addonNotes}${scenario}`.replace(/\.$/, "");
}

/**
 * Required products a seller's message says were removed ("We removed the $1,495 protection package"): the amounts of
 * the ad's required products it names, by amount or by the product's name. A denial or a question removes nothing.
 */
export function removedCharges(reply: string, t: PriceTerms): number[] {
  const out: number[] = [];
  for (const s of reply.split(/(?<=[.!?])\s+|\n+/)) {
    const n = normalizeText(s);
    if (/\?\s*$/.test(s) || !/\b(?:removed?|took (?:it |that |the \S+ )?off|taken off|dropped|waived|no longer (?:required|mandatory|needed))\b/.test(n)) continue;
    if (/\b(?:not|haven'?t|hasn'?t|didn'?t|can'?t|cannot|won'?t|couldn'?t|never|unable to)\b[^.!?]{0,15}\b(?:remove|removed|take|waive|drop)/.test(n)) continue;
    const amounts = [...n.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d{2,5})\b/g)].map((m) => parseNumber(m[1]));
    for (const x of t.addons) {
      if (x.status !== "required" || out.includes(x.amount)) continue;
      if (amounts.length ? amounts.includes(x.amount) : n.includes(x.label.split(" ")[0])) out.push(x.amount);
    }
  }
  return out;
}

/** `terms`: what `priceTermsData` read from these words, when the caller has it already. */
export function priceTermsOf(text: string, price: number | null, fee: number | null, lined: string = text, terms = priceTermsData(text, price, fee, lined)): string | null {
  if (price == null) return null;
  if (terms) return termsText(terms);
  const amt = String.raw`\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})`;
  const p = usdText(price);
  if (/\bprice (?:does not|doesn'?t|won'?t) require (?:a |any )?down|\bno down payment (?:is )?(?:required|needed)|\$0 down\b/.test(text)) return null;
  const down =
    new RegExp(String.raw`\bprice (?:reflects|includes|assumes|requires|is with|is based on|based on|with) (?:a |an )?${amt} down\b`).exec(text) ??
    new RegExp(String.raw`\bprice (?:reflects|includes|assumes|requires|is based on|based on) (?:a |an )?(?:required )?down payment of ${amt}`).exec(text) ??
    // "Advertised price of $15,900 requires $2,000 down payment", "price shown with $2,000 down".
    new RegExp(String.raw`\bprice (?:of \$\s?[\d,]+ |shown |listed )?(?:reflects|includes|assumes|requires|is with|is based on|based on|with) (?:a |an )?(?:required )?${amt} (?:cash )?down(?: payment)?\b`).exec(text);
  if (down) return `${p} only with ${usdText(parseNumber(down[1]))} down (the ad doesn't say whether that's part of the price or on top of it). Ask for the cash price in writing`;
  if (/\bprice (?:reflects|includes|requires|assumes|is with|is based on|based on|available only with|only with|valid only with|contingent on) (?:dealer |in-house |our |approved )?financing\b|\bmust finance (?:with|through) (?:us|the dealer|our)\b/.test(text)) {
    return `${p} only with the dealer's financing. Ask for the cash price in writing`;
  }
  // "Price reflects $1,000 trade-in bonus", "$15,900 with trade-in", "price requires a trade" (not "no trade required").
  if (/\bprice (?:reflects|includes|requires|assumes|is with|is based on|based on|valid only with|contingent on) (?:a |an |your )?(?:\$\s?[\d,]+ )?(?:qualifying )?trade(?:[- ]?in)?\b/.test(text) || /\btrade[- ]?in\b/.test(text) && new RegExp(String.raw`\$\s?${price.toLocaleString("en-US").replace(/,/g, ",?")}\b (?:only )?(?:with|w/|requires) (?:a |an |your )?(?:qualifying )?trade[- ]?in\b`).test(text)) {
    return `${p} only with a trade-in. Ask for the price without one, in writing`;
  }
  return null;
}
const usdText = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

export type Addon = { label: string; amount: number; status: "required" | "included" | "optional" | "unclear" };
const ADDON = /\b((?:[a-z]+ and )?[a-z]+ (?:package|pkg)|(?:window )?tint(?:ing)?|nitrogen(?: tires?)?|(?:vin )?etch(?:ing)?|anti-?theft(?: system)?|paint protection|lojack|gps tracking|add-?on)\b/;
/** Dealer products priced in the ad ("Mandatory dealer-installed protection package $1,495 not included in advertised price"), each once. */
export function addonsOf(text: string): Addon[] {
  const out: Addon[] = [];
  for (const s of text.split(/(?<=[.!?])\s+|\n+/)) {
    const name = ADDON.exec(s);
    const money = /\$\s?(\d{1,3}(?:,\d{3})+|\d{2,5})\b/.exec(s);
    if (!name || !money || /\b(?:down payment|doc(?:umentation)? fee|per month|\/mo)\b/.test(s)) continue;
    const amount = parseNumber(money[1]);
    if (!(amount > 0 && amount < 10_000)) continue;
    const required = /\b(?:mandatory|required|must be (?:purchased|added|paid)|non-?negotiable|not optional|on (?:every|all) (?:vehicles?|cars?))\b/.test(s) && !/\b(?:not (?:mandatory|required)|optional)\b/.test(s);
    const excluded = /\bnot included\b|\b(?:does|do) not include\b|\bdoesn'?t include\b|\bexcludes?\b|\bnot in(?:cluded in)? the (?:advertised |listed |internet )?price\b|\bexcluded\b|\bextra\b|\bin addition\b|\bon top\b|\badded to\b|\bplus\b/.test(s);
    const included = !excluded && /\b(?:included|includes|reflected) in (?:the )?(?:advertised |listed |internet |sale )?price\b|\bprice includes\b/.test(s);
    const status: Addon["status"] = included ? "included" : required && excluded ? "required" : /\boptional\b|\bavailable\b/.test(s) && !required ? "optional" : "unclear";
    const label = name[1].replace(/\bpkg\b/, "package");
    if (!out.some((x) => x.label === label && x.amount === amount)) out.push({ label, amount, status });
  }
  return out;
}

const FEE_IN_PRICE = /\b(?:fees?|charges?)\b[^.!?$\d]{0,12}(?:\(?\$\s?[\d,]+(?:\.\d{2})?\)?)?[^.!?$\d]{0,8}\b(?:included|incl)\b(?! in (?:the )?(?:out[- ]the[- ]door|otd|total))|\b(?:includes|including|incl\.?)\s+(?:a |an |the |all )?\$\s?[\d,]+(?:\.\d{2})?\s+(?:[a-z]+ ){0,3}(?:fee|charge)/i;
/** The dealer's fee in the ad's words. `settled`: the ad speaks of one, so none may be worked out from two prices. */
function findDocFee(text: string, page: string, state: string | null): { fee: number | null; settled: boolean } {
  const ok = (n: number) => n > 0 && n <= 3_000;
  // Autotrader's price box lists each fee between the listing price and the total:
  // "Listing Price $11,995 Title Fee + $18 Temp Tag Fee + $23 Doc Fee + $398 Total Price $12,434".
  // Add up the dealer's own fees only: title, tag and registration are state fees that the
  // out-the-door cost adds itself (the box's "Dealer fees ($439)" total would count them twice).
  // A dealer's own box on Craigslist reads the same with "Sale Price" and "+$85" (Dec 17: "Sale Price $19,688 / Dealer
  // Documentation Fee +$85 / Electronic Filing Charge +$37 / Emissions Testing Charge +$50 / Total Price $19,860").
  const box = text.match(/\b(?:listing|sale) price \$[\d,]+ (.{0,300}?)\btotal price\b/);
  if (box) {
    // "Document Preparation Charge + $85": some boxes say charge instead of fee.
    const items = [...box[1].matchAll(/([a-z][a-z &-]{0,40}?) (?:fees?|charges?) \+ ?\$(\d{1,2},\d{3}|\d{1,4})/g)];
    if (items.length) {
      // "Doc & Title Prep Fees + $784" is the dealer's (doc and prep), even though it names the title.
      const dealer = items.filter((m) => /\b(doc|documentation|dealer|prep|processing|admin)\b/.test(m[1]) || !/\b(title|tags?|registration|licen[cs]e|plates?|tax(es)?|state|dmv|government)\b/.test(m[1]));
      const sum = dealer.reduce((n, m) => n + Number(m[2].replace(",", "")), 0);
      return { fee: ok(sum) ? sum : null, settled: true };
    }
  }
  // Everything else goes through the one fee reader the board and the deep check use (lib/deal/page-fee): the fee of the
  // state the car is sold in, and an unclear one (a range, for financed cars, two amounts) is unknown, never a number.
  let read = readFee(page);
  // Three more names an ad has for a dealer's fee, read by the same rules.
  if (read.kind === "none") read = readFee(page.replace(/(?<!\btitle )\b(?:prep(?:aration)?|reconditioning|electronic filing) (fees?|charges?)\b/gi, "dealer $1"));
  if (read.kind !== "none") {
    // "Doc fee $599 included in price" (no "is"): in the price already. "No additional dealer fees", which Autotrader
    // prints for an auction broker too, says nothing beyond the page: not a promise of $0.
    const inPrice = read.kind === "amount" && FEE_IN_PRICE.test(read.quote) && !/\b(?:not|isn['’]?t|aren['’]?t) (?:included|incl)\b/i.test(read.quote);
    if (inPrice || (read.kind === "zero" && /\bno (?:additional|extra) /i.test(read.quote))) return { fee: null, settled: true };
    const fee = feeOnPage(settledFee(read), [], { price: -1, state });
    return { fee: fee && "amount" in fee ? fee.amount : null, settled: true };
  }
  // "$15,900 + $699 doc": a fee without the word "fee", when the ad adds it on.
  const m = text.match(/(?:\+|\bplus)\s*(?:a |the )?\$\s?(\d{2,4})\s+(?:dealer )?(?:doc(?:ument(?:ation|ary))?|processing|admin|dealer)\b(?!\s*(?:fees?|charges?)\b)/);
  const n = m ? Number(m[1]) : 0;
  return ok(n) && n <= 2_000 ? { fee: n, settled: true } : { fee: null, settled: false };
}

// Amounts that are about the price but aren't the asking price:
// "MSRP $31,450", "IMV of $20,009", "was $16,000", "save $1,500".
// A minus glued to the dollar sign ("-$1,500") is a discount; "EX-L - $11,900" is not.
// "paid $18k for it", "KBB says it's worth $15k", "Edmunds suggested price", "total of all payments", "amount financed".
const NOT_ASKING_BEFORE = /(?:\b(?:msrp|retail|original|list|market (?:value|price|average|avg)|kbb(?: value)?|book value|trade-in value|trade-in|imv of|imv|was|was asking|reduced from|originally|previously|save|savings|discount|rebate|owe|owe about|payoff|paid|bought (?:it )?(?:for|at)|worth|valued at|appraised at|suggested(?: price)?|fair (?:market|purchase) (?:price|value)|true market value|tmv|(?:est\.?|estimated) value|average|avg|total of (?:all )?payments|amount financed|financed|down payment|(?:total )?loan amount|interest paid|(?:estimated )?sales tax(?: \([\d.]+%\))?|with (?:est\.?|estimated) (?:taxes and )?fees|monthly payment|payment|up to)\s*:?\s*|-)$/;
// (CarGurus prints "Fees not disclosed" under the asking price: a note about it, not a fee; it hid the price, Dec 25.)
// "$460 below market", "$1,200 price drop", "$150/mo", "$500 deposit", "$199 processing fee", "$17,937 amount financed", "$969 delivery fee".
const NOT_ASKING_AFTER = new RegExp(
  // A fee name with no amount of its own after it names this amount ("$969 Delivery Fee"); "$21,995 Dealer Prep Fee $699" doesn't.
  String.raw`^\s*\*?\s*(?:(?:${DEALER_FEE_WORDS}|${STATE_FEE_WORDS})(?: [a-z-]+)? fees?\b(?![^$\d]{0,12}\$?\s?\d)|` +
    /(?:\/|per\b|a month|monthly|down|deposit|fee(?!s not (?:disclosed|included|specified)\b)|doc|processing|below|under|above|over|off|less|(?:price )?drop(?:ped)?\b(?!s? (?:notifications?|alerts?)\b)(?![^$\d]{0,20}\$\s?\d)|savings|in savings|to the bank|in (?:repairs|work|upgrades|mods|parts)|refundable|amount financed|financed|total of|invested|market value|value\b|trade|est(?:imated)?\.? (?:value|payment))/.source +
    ")",
);

type PriceRead = { price: number | null; docFee?: number; unsure?: number[] };

/**
 * The asking price, and whether the ad agrees with itself. Every amount that could be the price is collected,
 * not just the first. A price stack is fine: "$29,995 / Dealer Discount $2,000 / $27,995" (the price is
 * $27,995) or "Retail $21,995 / Prep Fee $699 / Your Price $22,694" (price $21,995 plus a $699 dealer fee).
 * Two prices that nothing in the ad explains make the price unsure: the page asks instead of guessing.
 */
function readPrice(text: string, docFee: number | null, checkText: string, mixed: boolean): PriceRead {
  // A price box whose lines add up exactly ("Sale Price $19,688 / ... Fee +$85 / ... Charge +$37 / ... Charge +$50 /
  // Total Price $19,860") settles it: the price is the box's first line, however the page's lines are joined.
  const box = text.match(/\b(?:listing|sale) price \$(\d{1,3}(?:,\d{3})+) (.{0,300}?)\btotal price:? \$(\d{1,3}(?:,\d{3})+)/);
  if (box) {
    const lines = [...box[2].matchAll(/(?:fees?|charges?) \+ ?\$(\d{1,2},\d{3}|\d{1,4})\b/g)].reduce((n, m) => n + parseNumber(m[1]), 0);
    const price = parseNumber(box[1]);
    if (lines > 0 && price + lines === parseNumber(box[3])) return { price };
  }
  const outTheDoor = pricedOutTheDoor(text);
  if (outTheDoor !== null) return { price: outTheDoor };
  const all = priceCandidates(text);
  if (!all.length) {
    // "Retail $14,995" as the page's only price (many small dealers' sites): that's the asking price. Only when every
    // "Retail" amount agrees and nothing else is a price; next to another price, "Retail" stays a reference price.
    const retail = [...new Set([...text.matchAll(/\bretail(?: price)?:?\s*\$\s?(\d{1,3}(?:,\d{3})+)\b/g)].map((m) => Number(m[1].replace(/,/g, ""))))];
    return retail.length === 1 && retail[0] >= 500 && retail[0] <= 1_000_000 ? { price: retail[0] } : { price: null };
  }
  const top = all[0].n;
  return reconcilePrice(top, priceCandidates(checkText), text, docFee, mixed);
}

/**
 * The car's price from a page's own out-the-door sum: "Vehicle price $8,500.00 / Florida title fee $75.00 / Registration
 * $289.85 / sales tax $510.00 / Out-the-door price $9,374.85". The bigger number is the same price with the state's
 * money on top, not a second price. Only when lines between them add up to the total to the cent; null otherwise.
 */
function pricedOutTheDoor(text: string): number | null {
  const money = String.raw`\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d\d)?)(?![\d,])`;
  const cents = (s: string) => Math.round(Number(s.replace(/,/g, "")) * 100);
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:vehicle|sale|selling|asking) price:?\s*(?:taxable\s*)?${money}`, "g"))) {
    const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 1_200);
    const end = new RegExp(String.raw`\bout[- ]the[- ]door (?:price|total):?\s*${money}`).exec(rest);
    if (!end) continue;
    const price = cents(m[1]);
    const over = cents(end[1]) - price;
    const lines = [...rest.slice(0, end.index).matchAll(new RegExp(money, "g"))].map((x) => cents(x[1])).slice(0, 14);
    if (price < 50_000 || over <= 0) continue;
    // Some amounts there explain a line ("6% of $8,500.00") and aren't lines themselves, so any of them may be left out.
    let sums = new Set([0]);
    for (const n of lines) sums = new Set([...sums, ...[...sums].map((s) => s + n).filter((s) => s <= over)]);
    // The page may print the total above the sum too. Any other price up there is a question, not something this sum settles.
    if (sums.has(over) && priceCandidates(text.slice(0, m.index)).every((x) => x.n === price / 100 || Math.floor(x.n) === Math.floor((price + over) / 100))) return price / 100;
  }
  return null;
}

/** An amount the ad marks as another country's money ("CAD $13,000", "C$13,000", "$13,000 Canadian", "$214,000 MXN"): never a US price. "$13,000 / Canadian car" is about the car, and "Riverside, CA$9,500" is California. */
const FOREIGN_MONEY = /(?:\b(?:cad|cdn|mxn|aud|nzd)\s?\$?|(?:(?<!,\s?)\bca|\b(?:c|mx|au|nz))\$)\s?\d[\d,]*(?:\.\d\d)?|\$\s?\d[\d,]*(?:\.\d\d)?\s?(?:cad|cdn|mxn|aud|nzd|canadian(?! (?:cars?|vehicles?|trucks?|suvs?|sedans?|import(?:s|ed)?|specs?|models?|versions?|titles?|titled|built|made|owned|market|history|registration)\b)|pesos?)\b/gi;

/** Amounts that could be the asking price, in order of trust: labelled, then a bare number with a price word, then any dollar amount. */
function priceCandidates(text: string): { n: number; labelled: boolean }[] {
  // Up to $1M (the same limit as the price check): exotic cars are real listings, and a cap that's too low makes an option's
  // price ("$630") win instead (case 28, a $435,640 Porsche).
  const ok = (n: number) => n >= 500 && n <= 1_000_000;
  const num = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?\b`;
  const all: { n: number; labelled: boolean }[] = [];
  const take = (n: number, labelled: boolean) => {
    if (ok(n)) all.push({ n, labelled });
  };
  // 1) Labelled: "asking $9,000", "price: 9500", "internet price $25,495", "$9k obo"
  const labelRe = new RegExp(String.raw`\b(asking|price|priced at|selling for|for sale for)\b[:\s]*\$?\s*${num}`, "g");
  for (const m of text.matchAll(labelRe)) {
    const before = text.slice(Math.max(0, m.index - 25), m.index);
    if (/\b(msrp|retail|original|list|market|was|was asking|suggested|fair purchase|fair market|kbb|edmunds|book|purchase|paid)\s*$/.test(before)) continue;
    // "Doc fee included in price / 62,410 miles": a line ending in "price" followed by the mileage line. A number with no
    // dollar sign and a distance unit after it is the odometer, not a price.
    if (!m[0].includes("$") && /^\s*(?:miles?\b|mi\b|km\b|kms\b|kilomet)/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 14))) continue;
    if (/^\s*(?:below|under|above|over|off|less than)\b/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 14))) continue;
    take(parseNumber(m[2], m[3]), true);
  }
  // 2) A bare number with a price word after it: "4500 cash", "7,800 obo", "9k firm".
  for (const m of text.matchAll(/(?<![\d,.$])(\d{1,3}(?:,\d{3})+|\d{3,6}|\d{1,3}(?:\.\d)?(?=\s*k\b))\s*(k)?\s*(?:cash|obo|or best offer|firm|negotiable|or trade)\b/g)) {
    take(parseNumber(m[1], m[2]), true);
  }
  // 3) Dollar amounts that aren't a payment, deposit, fee, saving or reference price.
  for (const m of text.matchAll(new RegExp(String.raw`\$\s?${num}`, "g"))) {
    const before = text.slice(Math.max(0, m.index - 25), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 25);
    // "$15,200$16,000": Facebook's new price glued to the crossed-out old one.
    // "Great price: $1,120 below market" is a saving whatever comes before it (step 1 too).
    if (NOT_ASKING_BEFORE.test(before) || NOT_ASKING_AFTER.test(after) || /\$[\d,]+(?:\.\d+)?$/.test(before)) continue;
    take(parseNumber(m[1], m[2]), false);
  }
  return all;
}

function reconcilePrice(top: number, all: { n: number; labelled: boolean }[], text: string, docFee: number | null, mixed: boolean): PriceRead {
  // Same-size amounts must be explained by the ad's own fees or discounts; a labelled price far above the one
  // read (a "$1,500" headline that is really the down payment of a "Total price $18,990") must be too.
  const { fees, discounts } = priceAdjustments(text);
  const steps = [...new Set([...fees.map((f) => f.n), ...discounts, ...(docFee ? [docFee] : [])])];
  const sums = [fees.reduce((s, f) => s + f.n, 0), fees.filter((f) => f.dealer).reduce((s, f) => s + f.n, 0)].filter((n) => n > 0);
  const explains = (d: number) => steps.includes(d) || sums.includes(d);
  // "$9,995 / Vehicle Price $10,995 $9,995": the old price, crossed out on the page, right before today's (the dealer page of
  // a 2017 Accord Hybrid, Dec 30). Only when today's price is also printed by itself, and nothing ties it to a condition.
  const crossedOut = (v: number) => {
    const [was, now] = [v, top].map((n) => `\\$\\s?${n.toLocaleString("en-US")}(?:\\.00)?(?![\\d,.]*\\d)`);
    const pair = new RegExp(`\\bprice:?\\s*${was}\\s+${now}(?!\\s*(?:\\(?(?:if|with|w/|when|after|cash|down|financ)))`);
    return v > top && pair.test(text) && (text.match(new RegExp(now, "g")) ?? []).length > 1;
  };
  const toCheck = [...new Set(all.filter(({ n, labelled }) => n !== top && (mixed || (n >= top / 2 && n <= top * 2) || (labelled && n > top * 2))).map((x) => x.n))].filter((n) => !crossedOut(n));
  const known = new Set([top]);
  let left = toCheck;
  for (let changed = true; changed && left.length; ) {
    changed = false;
    left = left.filter((v) => {
      if ([...known].some((k) => explains(Math.abs(v - k)))) {
        known.add(v);
        changed = true;
        return false;
      }
      return true;
    });
  }
  if (left.length) return { price: null, unsure: [top, ...left] };

  // The first amount read was a total or a pre-discount price: the price is the one a fee or discount below it.
  const below = toCheck.filter((v) => v < top && explains(top - v)).sort((a, b) => b - a)[0];
  if (below === undefined) return { price: top };
  const d = top - below;
  const asFee = fees.find((f) => f.n === d) ?? (sums[1] === d ? { n: d, dealer: true } : undefined);
  if (asFee && !discounts.includes(d)) return { price: below, ...(asFee.dealer && !docFee ? { docFee: d } : {}) };
  return { price: below };
}

// Mileage that isn't the odometer: service history ("new tires at 140k miles",
// "oil every 5,000 miles", "brakes 2k miles ago"), distance ("969 mi away"),
// warranties ("100,000 miles powertrain"), and the model's lifespan in a dealer's write-up ("known for reaching
// 200,000 miles and beyond", "batteries still going well beyond 150,000 miles").
// "valid until 12/2027 or 150,000 miles": the other half of a time-or-miles limit.
const MILES_NOT_ODO_BEFORE = /\b(?:at|every|each|by|until|before|after|within|up to|over|for|next|last|from|in|asking|price|beyond|past|than|reach(?:ing|es|ed)?|surpass(?:ing|es|ed)?|exceed(?:ing|s|ed)?)\s*$|\b(?:until|up to|through|thru)\b[^.!?]{0,20}\bor\s*$|[-/$]$/;
const MILES_NOT_ODO_AFTER = /^\.?\s*(?:(?:driven |on average )?(?:per|a|each|every) (?:year|month|week|day)\b|away|from|radius|range|per\b|\/|ago|of (?:warranty|coverage|range)|warranty|powertrain|limited|bumper|return|buy-?back|guarantee|coverage|on (?:the )?(?:new |current )?(?:tires|brakes|battery|engine|motor|transmission|trans|rebuild|pads)|later|left|interval|service|or (?:less|fewer|under|below|more|longer)|and (?:beyond|more|up)\b|\+)/;

/**
 * A reading the ad dates in the past ("New Jersey inspection on 07/14/2025 recorded 136,710 miles", "serviced 03/2024 at
 * 80,412 mi"): a record of what the odometer read then, not a second answer for what it reads now. `miles` is in miles
 * (kilometers converted), `asGiven` and `unit` as the ad wrote them.
 */
export type EarlierReading = { miles: number; asGiven: number; unit: "mi" | "km"; date: string; event: string; quote: string };
const KM_PER_MI = 1.609344;
const PAST_DATE = String.raw`\b(?:\d{1,2}/\d{1,2}/(?:\d{4}|\d{2})|\d{1,2}/\d{4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.? (?:\d{1,2},? )?\d{4})\b`;
const RECORD_EVENT = /\b(state inspection|inspection|inspected|emissions|smog|oil change|service record|serviced|service|maintenance|registration|registered|carfax|autocheck|history report|report|record|title|appraisal|auction|purchased|bought|sold)\b/;
export function earlierReadings(text: string): EarlierReading[] {
  const out: EarlierReading[] = [];
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    const date = new RegExp(PAST_DATE).exec(s);
    const event = RECORD_EVENT.exec(s);
    // A limit or a due date isn't a reading ("warranty until 12/2027 or 100,000 miles", "next service due 06/2026 at 95,000").
    if (!date || !event || /\b(?:until|expires?|valid|warranty|due|next|coverage|or (?:whichever|\d))\b/.test(s)) continue;
    // The year must be past or this year: a dated reading is history.
    const yy = /(\d{4})/.exec(date[0])?.[1] ?? `20${date[0].slice(-2)}`;
    if (Number(yy) > new Date().getFullYear()) continue;
    for (const m of s.matchAll(/(?<![\d,.$])(\d{1,3}(?:,\d{3})+|\d{4,6})\s*(miles|mi|km|kms|kilomet(?:er|re)s?)\b/g)) {
      const asGiven = parseNumber(m[1]);
      const km = /^k/.test(m[2]);
      if (asGiven < 1_000 || asGiven > 900_000) continue;
      out.push({ miles: km ? Math.round(asGiven / KM_PER_MI) : asGiven, asGiven, unit: km ? "km" : "mi", date: date[0], event: event[1], quote: s.trim() });
    }
  }
  return out;
}

/** Two odometer readings that are the same reading ("36k miles" and "36,412 miles"). */
const sameMiles = (a: number, b: number) => Math.abs(a - b) <= Math.max(1_000, Math.max(a, b) * 0.02);

/**
 * The odometer reading. Every labelled or "N miles" reading is collected: two that disagree
 * ("Mileage: 48,211" and "61,020 mi" from another car) make the miles unsure instead of a guess.
 */
function readMiles(page: string): { miles: number | null; unsure?: number[] } {
  // "Call for price 41,880 miles" on one line: the price that isn't given doesn't introduce the odometer.
  const text = page.replace(/\b(?:call|contact|ask|text|e-?mail|message|inquire)(?: us| dealer| seller)? for (?:the |our |a )?price\b/g, "$&.");
  const ok = (n: number) => n >= 0 && n <= 600_000;
  const num = String.raw`(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?`;
  const seen: number[] = [];
  // 1) Labelled: "mileage: 31,200", "odometer: 112000", "Mileage 183,086", "miles: 40000", "driven 98,450 miles".
  // A spec table's "Miles⇥98,185" row (a space once the text is normalised) is labelled too, when "miles" isn't
  // itself the end of a reading ("100,000 miles 15,995" isn't 15,995 miles).
  const labelled = new RegExp(String.raw`(?:\b(?:mileage|odometer|odo|miles:|driven)|(?<![\dk]\s?)\bmiles(?=\s\d{1,3}(?:,\d{3})+\b))\s*:?\s*${num}\b`, "g");
  for (const m of text.matchAll(labelled)) {
    // "Odometer: 84,000 km (52,195 miles)": kilometres aren't miles; the miles are read below.
    if (/^\s*(?:km|kms|kilomet)/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 10))) continue;
    // "This LOW MILEAGE 2013 Toyota Camry...": a model year after the word, not 2,013 miles (a dealer's card, Dec 11:
    // it made the real "90,672 mi." unsure).
    if (!m[2] && /^(?:19[89]\d|20[0-4]\d)$/.test(m[1]) && /^\s*(?!mi\b|miles\b)[a-z]/i.test(text.slice(m.index + m[0].length, m.index + m[0].length + 12))) continue;
    // "...with similar mileage" and, on the next line, "3-Year Reliability Forecast": a span of time, not 3 miles. "98,000 miles: 1 owner" isn't 1 mile either.
    if (/^[\s-]*(?:years?|yrs?|months?|mos?|days?|(?:previous |prior )?owners?|accidents?|keys?)\b/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 20))) continue;
    const n = parseNumber(m[1], m[2]);
    if (ok(n) && n > 0) seen.push(n);
  }
  // 2) "183,086 mi", "150k miles", "4,100 original miles", "42k on it" - ones that aren't service history.
  const free = new RegExp(String.raw`(?<![\d,.$])${num}\s*(?:(?:original|actual|true|highway|hwy|total)\s+)?(?:miles\b(?!\s*:\s*(?:\d{1,3},\d{3}|\d{5,6}|\d{2,3}(?:\.\d)?\s*k)\b)|mi\b|mileage\b(?!:?\s*\d)|on (?:it|the clock|the odometer)\b)`, "g");
  for (const m of text.matchAll(free)) {
    // Only the words on the reading's own line count before it (when the text keeps its lines).
    const before = text.slice(Math.max(0, m.index - 25), m.index).split("\n").pop()!;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 30);
    if (MILES_NOT_ODO_BEFORE.test(before) || MILES_NOT_ODO_AFTER.test(after)) continue;
    const n = parseNumber(m[1], m[2]);
    if (ok(n)) seen.push(n);
  }
  if (seen.length) {
    // Small numbers ("250 miles of range", "5 miles from downtown") aren't a second odometer reading.
    const others = seen.filter((n) => n >= 1_000 && seen[0] >= 1_000 && !sameMiles(n, seen[0]));
    const distinct = others.filter((n, i) => others.findIndex((o) => sameMiles(o, n)) === i);
    return distinct.length ? { miles: null, unsure: [seen[0], ...distinct] } : { miles: seen[0] };
  }
  // "96,560 km" and no reading in miles: converted (the ad's km figure is kept in `odometerKm`).
  const km = odometerKmOf(text);
  if (km != null) return { miles: Math.round(km / KM_PER_MI) };
  return { miles: findShortMiles(text) };
}

/** An odometer reading the ad gives only in kilometers ("96,560 km", "odometer: 155,000 kms"), or null. */
function odometerKmOf(text: string): number | null {
  for (const m of text.matchAll(/(?<![\d,.$])(\d{1,3}(?:,\d{3})+|\d{4,6})\s*(?:km|kms|kilomet(?:er|re)s?)\b/g)) {
    const before = text.slice(Math.max(0, m.index - 25), m.index).split("\n").pop()!;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 30);
    if (MILES_NOT_ODO_BEFORE.test(before) || MILES_NOT_ODO_AFTER.test(after)) continue;
    const n = parseNumber(m[1]);
    if (n >= 1_000 && n <= 900_000) return n;
  }
  return null;
}

function findShortMiles(text: string): number | null {
  // 3) Short texts: a bare "165k" that isn't money ("$9k", "9k cash/obo/firm/down") or service history.
  for (const m of text.matchAll(/(?<![\d,.$])(\d{2,3}(?:\.\d)?)\s*k\b(?!\s*(?:cash|obo|firm|down|or best|negotiable|\$|kms?\b|kilomet))/g)) {
    const before = text.slice(Math.max(0, m.index - 25), m.index);
    if (/\b(?:asking|price|for|at|every|by|after|before)\s*$|\$\s*$/.test(before)) continue;
    const n = parseNumber(m[1], "k");
    if (n >= 10_000 && n <= 400_000) return n;
  }
  return null;
}

function findDistance(text: string): number | null {
  const m = text.match(/(\d{1,3}(?:,\d{3})+|\d+)\s*(?:mi|miles)\.? away\b/);
  return m ? parseNumber(m[1]) : null;
}

// A history report lists the brands it looked for next to its answer ("Salvage | Junk | Rebuilt | Fire | Flood | Hail |
// Lemon: Guaranteed No Problem"). Three or more in a row are that list, never this car's title; the answer is what counts.
const BRAND = String.raw`(?:salvage(?: title| record)?s?|junk(?:ed)?|rebuilt|rebuildable|fire|flood|hail|lemon|damaged|abandoned|gr[ae]y market|insurance loss|not actual(?: mileage)?|exceeds mechanical limits)`;
const BRAND_LIST = new RegExp(String.raw`\b${BRAND}(?:\s*[|,/•·]\s*(?:or )?${BRAND}){2,}\b(?:\s*[|:]?\s*(?:owner \d+ )?((?:guaranteed )?no problem|no (?:problems?|issues?)(?: reported| found)?|problem (?:reported|found)|alert))?`, "g");

function findTitle(page: string): TitleStatus {
  const answers: string[] = [];
  const text = page.replace(BRAND_LIST, (_, a?: string) => {
    if (a) answers.push(a);
    return " ";
  });
  if (answers.some((a) => /^(?:problem|alert)/.test(a))) return "branded";
  const said = titleSaid(text);
  return said === "unknown" && answers.length ? "clean" : said;
}

function titleSaid(text: string): TitleStatus {
  // Cars.com: "Clean title: No" means the title is branded.
  // Needs the colon (or the box's next label / end of text) so "clean title no accidents" stays clean.
  if (/\bclean title:\s*no\b|\bclean title no(?= open recall| personal use| 1-owner|$)/.test(text)) return "branded";
  // "Rebuilt salvage title", "rebuilt from salvage": salvaged once, now repaired and re-titled.
  if (hasUnnegated(text, /\brebuilt[- ]salvage\b|\bsalvage[- ]rebuilt\b|\brebuilt (?:from|after) (?:a )?salvage\b|\bsalvaged?\b[^.]{0,40}\b(?:now|has) (?:a )?rebuilt\b/)) return "rebuilt";
  if (hasUnnegated(text, /\bsalvaged?\b/)) return "salvage";
  // The ad itself says an insurer wrote the car off ("Vehicle Totaled by Insurance due to Cosmetic Hail Damage"):
  // an insurance total loss gets a salvage brand, whatever the title is called now. A history summary says it as
  // "Total loss reported" (Dec 26: Auto Search excluded such a car, the same page pasted showed nothing).
  if (hasUnnegated(text, /\btotall?ed by (?:the |an? )?insur(?:ance|er)\b|\binsurance total loss\b|\b(?:declared|deemed|ruled) (?:a )?total loss\b|\btotal loss (?:event )?(?:reported|indicated)\b(?!:? (?:no|none)\b)/)) return "branded";
  // "Rebuilt engine" is a repair, not a title. But Craigslist's fields run together once pasted
  // ("title status: rebuilt transmission: automatic"), so a word followed by a colon is the next field.
  // Sellers' shorthand "R title", "r-title", "R/title" (Dec 15: a 2023 Accord Hybrid on Facebook said only "38k miles
  // r-title"). Not "s title": "the car's title" would read as salvage.
  if (hasUnnegated(text, /\b(rebuilt|rebuild|reconstructed|restored) title\b|\brebuilt\b(?! (?:engine|transmission|motor|trans)\b(?!:))|(?<![\w'\u2019])r[- /]title\b/)) return "rebuilt";
  if (hasUnnegated(text.replace(/\bfree (?:from|of) (?:any )?(?:water|flood)(?: or (?:water|flood))? damage\b/g, " "), /\bflood(ed)?\b|water damage/)) return "flood";
  // The lemon-law brand, not "lemon yellow paint" or a "lemon tree air freshener".
  if (hasUnnegated(text, /\blemon[- ](law|title|buy ?back|brand)|\b(is|was|a|declared|deemed) (a )?lemon\b(?! (yellow|green|tree|scent|fresh|colou?r|paint))|\bmanufacturer buy ?back\b/)) return "lemon";
  // Craigslist's "title status: parts only" is a junk-type brand: the car can't be registered for the road.
  if (hasUnnegated(text, /\bbranded title\b|\b(junk|non-?repairable) title\b|\btitle (status:? )?(is )?(junk|non-?repairable|parts only)\b/)) return "branded";
  // "clean title", "title is clean", Craigslist's "title status: clean", "clean NJ title",
  // "clean blue title", "clean and clear title", eBay's "Vehicle Title: Clean". ("Clear title" alone means no lien, not no brand.)
  if (/\bclean (and clear |blue |[a-z]{2} )?(title|carfax|autocheck)\b|title:? (status:? )?(is )?clean\b/.test(text)) return "clean";
  return "unknown";
}

// Safety features whose names contain crash words but say nothing about the
// car's history: Toyota "Pre-Collision System", Honda "Collision Mitigation
// Braking", "Forward Collision Warning", a dealer's "collision center".
const SAFETY_FEATURE = /\bpre-?collision\b|\b(?:forward|front|rear|cross[- ]traffic) collision\b|\bcollision (?:mitigation|warning|avoidance|alert|detection|braking|prevention|center|centre|repair shop)\b|\baccident avoidance\b|\bpost-?collision\b|\banti[- ]?collision\b|\baccident data(?: recorder)?\b|\bcollision (?:safety|sensors?)\b/g;

// History boxes on dealer sites. These are the strongest signals, so they win
// over anything else in the text (reviews, ads, feature lists).
//   Cars.com  "Accidents or damage: None reported" / "At least 1 accident or damage reported"
//   AutoTrader (AutoCheck)  "Accident or Damage Reported"
//   CarGurus / CarMax / Carvana  "No accidents reported" / "1 accident reported"
const HISTORY_ACCIDENT = /\bat least (?:1|one) accident\b|\b[1-9] (?:accidents?|damage events?)(?: or damage)? reported\b|\baccidents? or damage:? (?:at least )?[1-9]\b|\baccidents? (?:or damage )?reported\b|\bdamage reported\b/;
const HISTORY_NONE = /\b(?:0|zero|no) accidents? (?:or damage )?reported\b|\baccidents? or damage:? none reported\b|\bno accidents? (?:or damage )?reported\b|\bno accidents? or damage\b|\b0 accidents\b|\bno reported accidents\b|\bclean carfax\b/;
const SAID_NONE = /\bno accidents?\b|\baccidents?\s*[?:\-–—]+\s*(?:no|none|nope|zero|0)\b(?![- ]?(?:injur|one (?:was )?hurt))|\baccident[- ]free\b|never (?:been )?in an accident|\bzero accidents\b|\bno damage\b|\bno significant damage\b|\bnever (?:been )?wrecked\b|\bno wrecks?\b/;
const SAID_ACCIDENT = /\baccidents?\b|\bcollision\b|fender[- ]bender|\b(?:frame|structural|front[- ]end|rear[- ]end|body|hail) damage\b|airbags? (?:deployed|popped)|\bwas hit\b|\b(?:front|rear|side)[- ]hit\b|got hit|been hit|rear[- ]ended|\btotaled\b|\bwreck(?:ed|s)?\b|\bhit (?:a |by a )?(?:deer|pole|curb|car|truck|guardrail)\b/;

// "Accident" naming what a history report covers, not saying this car had one: "Verified ownership, accident, and
// title history" (Cars.com), "accident history", "accident records". ("The police accident report" still counts.)
const ACCIDENT_AS_REPORT_TOPIC = /\b(?:ownership,? )?accidents?,? (?:(?:and |& )?(?:title|ownership|service|damage) )?(?:history|records?|checks?)\b/g;

/** What a cover pays for, and a whole list denied at once ("never had any accident or body damage"): neither says this car had one. */
const NOT_THIS_CARS = /\b(?:covers?|protects? (?:against|from)) (?:\w+ ){0,2}(?:collision|body|hail|front[- ]end|rear[- ]end) damage\b|\bnever had (?:an?y? )?accidents? (?:or|nor) (?:\w+ )?damage\b/g;

/** One accident of this car's, in the seller's words: "minor accident in 2022, rear bumper replaced", "was in a small accident". */
const OWN_ACCIDENT = /\b(?:minor|small|light|slight|prior|previous|one|1) (?:front[- ]end |rear[- ]end |parking lot )?(?:accident|collision|fender[- ]bender)\b[^.!?]{0,60}\b(?:repaired|replaced|fixed|repainted)\b|\b(?:car|it|vehicle) (?:was|has been) (?:in|involved in) (?:a|an|one) (?:minor |small |light )?(?:accident|collision|fender[- ]bender)\b/;

function findAccident(text: string): AccidentStatus {
  const t = text.replace(SAFETY_FEATURE, " ").replace(ACCIDENT_AS_REPORT_TOPIC, " ").replace(NOT_THIS_CARS, " ");
  // "0 accidents reported" (CarGurus) contains "accidents reported": "none" phrases come out first.
  if (hasUnnegated(t.replace(new RegExp(HISTORY_NONE.source, "g"), " "), HISTORY_ACCIDENT)) return "reported";
  // A history box that says none, and the seller naming one accident and what was fixed: the two disagree, and the bad
  // news counts (Dec 26: Auto Search held such a car for review, the same page pasted said "none").
  if (hasUnnegated(t.replace(new RegExp(HISTORY_NONE.source, "g"), " "), OWN_ACCIDENT)) return "reported";
  if (HISTORY_NONE.test(t)) return "none";
  // Free text: remove "no accidents"-style phrases first so their words don't count as a report.
  const rest = t.replace(new RegExp(HISTORY_NONE.source, "g"), " ").replace(new RegExp(SAID_NONE.source, "g"), " ");
  if (hasUnnegated(rest, SAID_ACCIDENT)) return "reported";
  if (SAID_NONE.test(t)) return "none";
  return "unknown";
}

// Maker paint names that don't contain a plain colour word, and what colour they are
// (Toyota, Honda, Lexus, Subaru, Mazda). Only read when labelled as the exterior.
const PAINT: Record<string, string> = {
  "wind chill": "white", "super white": "white", "blizzard": "white", "ice cap": "white", "eminent white": "white", "ultra white": "white", "crystal white": "white",
  "platinum white": "white", "taffeta white": "white", "snowflake white": "white", "rallye white": "white", "lunar rock": "gray", "underground": "gray",
  "magnetic gray": "gray", "predawn": "gray", "celestial": "silver", "classic silver": "silver", "lunar silver": "silver", "modern steel": "gray",
  "sonic gray": "gray", "meteorite": "gray", "urban gray": "gray", "machine gray": "gray", "polymetal": "gray", "nebula gray": "gray", "atomic silver": "silver",
  "midnight black": "black", "crystal black": "black", "attitude black": "black", "obsidian": "black", "jet black": "black", "caviar": "black",
  "blueprint": "blue", "cavalry blue": "blue", "still night": "blue", "obsidian blue": "blue", "aegean": "blue", "canyon river": "blue", "nautical blue": "blue",
  "galactic aqua": "blue", "deep crystal blue": "blue", "soul red": "red", "supersonic red": "red", "ruby flare": "red", "radiant red": "red", "barcelona red": "red",
  "san marino red": "red", "rallye red": "red", "army green": "green", "cement": "gray", "quicksand": "beige",
  // Nissan, Ford, Chevrolet, Kia and Hyundai paints without a plain colour word.
  "gun metallic": "gray", "magnetic metallic": "gray", "carbonized": "gray",
  "snow white": "white", "aurora black": "black", "mosaic black": "black", "phantom black": "black", "quartz white": "white",
};

const PAINT_NAMES = Object.keys(PAINT).sort((a, b) => b.length - a.length); // "obsidian blue" before "obsidian"
const CAR_PART = String.raw`(?:grille|trim|mirrors?|accents?|bumpers?|wheels?|rims?|roof|rub|tailpipes?|exhaust|surround|badg\w*|stripes?|handles?|leather|cloth|seats?|upholstery|headliner|carpet|windows?|calipers?|lights?)`;

/** The colour in a label's value: "Lunar Silver Metallic" → silver, "Black · Interior color: Gray" → black, "Black Grille" → null. */
/** The plain colour of a paint name ("Midnight Black Metallic" → "black", "Celestial Silver" → "silver"), or null. */
export function colorIn(value: string): string | null {
  const v = normalizeText(value).split(/\s*(?:[·|,;(]| \/ | - |\binterior\b)\s*/)[0];
  const head = v.split(" ").slice(0, 5).join(" ");
  if (!head) return null;
  const paint = PAINT_NAMES.find((n) => new RegExp(`(?:^| )${n}(?: |$)`).test(head));
  if (paint) return PAINT[paint];
  const m = head.match(new RegExp(`\\b(${COLORS.join("|")})\\b(?!(?: [a-z/-]+){0,2} ${CAR_PART}\\b)`));
  if (!m) return null;
  return m[1] === "grey" ? "gray" : m[1];
}

/**
 * The exterior colour, read line by line so the label and its value stay together: "Exterior Color Gravity Gray"
 * (label first), "Sterling Gray Metallic Exterior" (value first, Autotrader), "Exterior" with the value on the
 * next line, "paint color: grey" (Craigslist). Two different colours make it unsure. Text without line breaks
 * falls back to reading the whole text.
 */
function readColor(raw: string, text: string): { color: string | null; unsure?: string[] } {
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const found: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 120) continue;
    const labelFirst = line.match(/^(?:exterior|ext\.?)(?: colou?r)?\s*[:\-–]?\s*(.*)$/i) ?? line.match(/^(?:paint(?: colou?r)?|colou?r)\s*[:\-–]\s*(.+)$/i);
    const valueFirst = labelFirst ? null : line.match(/^(.{2,60}?)\s+exterior(?: colou?r)?$/i);
    const value = labelFirst ? (labelFirst[1] || (lines[i + 1] ?? "")) : valueFirst?.[1];
    const c = value ? colorIn(value) : null;
    if (c) found.push(c);
  }
  const distinct = [...new Set(found)];
  if (distinct.length > 1) return { color: null, unsure: distinct };
  if (distinct.length === 1) return { color: distinct[0] };
  // No line breaks (pasted on a phone): two "Exterior: …" labels with different colours are still two answers.
  const said = new Set<string>();
  for (const m of text.matchAll(/\b(?:exterior|ext\.?)(?: colou?r)?\s*[:\-–]\s*/g)) {
    const c = colorIn(text.slice(m.index + m[0].length, m.index + m[0].length + 60));
    if (c) said.add(c);
  }
  if (said.size > 1) return { color: null, unsure: [...said] };
  return { color: findColor(text) };
}

function findColor(text: string): string | null {
  // "Ext. Color: Wind Chill Pearl" (toyota.com): the maker's paint name, labelled as the exterior.
  const names = Object.keys(PAINT).sort((a, b) => b.length - a.length).join("|"); // "obsidian blue" before "obsidian"
  // Not when the paint name is the next line's interior: Autotrader's "Sterling Gray Metallic Exterior /
  // Jet Black With Red Accents Interior" reads "exterior jet black with red accents interior" (case 34).
  const notInterior = String.raw`(?!(?: [a-z/-]+){0,4} interior\b(?!:| colou?r))`; // "Interior: Gray" is the next label, so that one is fine
  const paint = text.match(new RegExp(`\\b(?:exterior|ext\\.?)(?: colou?r)?[:\\s-]*(${names})\\b${notInterior}`));
  if (paint) return PAINT[paint[1]];
  const list = COLORS.join("|");
  const labelled =
    // "Exterior color: Black", "Exterior color Magnetic Gray Metallic" (up to 2 words before the color)
    // Not a part's colour ("Exterior: Black Grille", "black side windows trim") or the next
    // line's interior ("Gravity Grey Exterior / Black Interior" reads "exterior black interior").
    text.match(new RegExp(`(?:exterior|\\bext\\.?)(?: colou?r)?[:\\s-]*(?:[a-z]+ ){0,2}?(${list})\\b${notInterior}(?!(?: [a-z/-]+)? (?:grille|trim|mirrors?|accents?|bumpers?|wheels?|rims?|roof|rub|tailpipes?|exhaust|surround|badg\\w*|stripes?|handles?|leather|cloth|seats?|upholstery|headliner|carpet)\\b|(?: [a-z/-]+)? (?:leather|cloth|seats?)\\b)`)) ??
    text.match(new RegExp(`(?<!(?:interior|\\bint\\.?) )\\b(?:paint )?colou?r[:\\s-]*(${list})\\b`)) ??
    // "Midnight Black Metallic exterior", "white paint", "black on tan"
    text.match(new RegExp(`\\b(${list})\\b(?=(?: [a-z]+){0,2} (exterior|paint)\\b| on (black|gray|grey|tan|beige)\\b)`));
  if (!labelled) return null;
  const c = labelled[1];
  return c === "grey" ? "gray" : c;
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, first: 1, second: 2, third: 3, fourth: 4, "2nd": 2, "3rd": 3, "4th": 4 };

/** "40 City / 38 Highway", "40 city/38 hwy mpg", "MPG: 40 city, 38 highway": both numbers, each a plausible MPG. */
function findAdMpg(text: string): { city: number; hwy: number } | null {
  const m = /\b(\d{2,3})\s*(?:mpg\s*)?city\s*[/,|-]\s*(\d{2,3})\s*(?:mpg\s*)?(?:highway|hwy)\b/.exec(text);
  if (!m) return null;
  const city = Number(m[1]);
  const hwy = Number(m[2]);
  return city >= 8 && city <= 150 && hwy >= 8 && hwy <= 150 ? { city, hwy } : null;
}

const US_STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";
const PLACE_LINE = new RegExp(String.raw`^(?:(?:listed .{0,30}? )?in )?([A-Z][A-Za-z.'-]+(?: [A-Z][A-Za-z.'-]+){0,3}), (${US_STATES})$`);
/** A line that is only a place ("San Jose, CA", "Listed 2 weeks ago in Edison, NJ") among the ad's first 15 lines. */
export function findPlace(raw: string): string | null {
  for (const line of raw.split(/\r?\n/).slice(0, 15)) {
    const m = PLACE_LINE.exec(line.trim().replace(/^listed/i, "listed"));
    if (m) return `${m[1]}, ${m[2]}`;
  }
  return null;
}

function findOwners(text: string): number | null {
  // Cars.com "1-owner vehicle: No" says it had more than one, but not how many.
  if (/\b(?:one|single|1)[- ]owner(?: vehicle)?:? no\b/.test(text)) return null;
  if (/\b(?:one|single|1)[- ]owner\b|\bfirst owner\b|\bcarfax 1-owner\b/.test(text)) return 1;
  // "1 previous owner", "2 owners", "I'm the second owner"
  const m =
    text.match(/\b(\d|one|two|three|four|five) (?:previous |prior )?owners?\b/) ??
    text.match(/\b(\d)[- ]owners?\b/) ??
    text.match(/\b(second|third|fourth|2nd|3rd|4th) owner\b/);
  if (!m) return null;
  const n = NUMBER_WORDS[m[1]] ?? Number(m[1]);
  return n >= 1 && n <= 9 ? n : null;
}

// Sites that only sell their own stock. Marketplaces (AutoTrader, Cars.com,
// CarGurus, Facebook, Craigslist) carry both dealers and private sellers, so
// for them the text decides.
const DEALER_ONLY_HOSTS = /(^|\.)(carmax|carvana|enterprisecarsales|hertzcarsales|vroom|echopark|autonation)\.com$/;

function findSellerType(text: string, host: string | null): SellerType {
  // Private sellers often say "no dealers", which contains the word "dealer".
  // AutoTrader's menu says "Private Seller Cars" on every page, so skip that, and its
  // footer menu lists "... New Cars for Sale / For Sale By Owner / Car Deals".
  text = text.replace(/\bcars for sale for sale by owner\b/g, "cars for sale");
  if (/\bno dealers\b|\bdealers,? (?:please )?(?:don'?t|do not|need not)\b|\bnot a dealer(?:ship)?\b|\b(?:for sale )?by owner\b|\bprivate (?:seller|party|sale)\b(?! cars)|\bfsbo\b/.test(text)) {
    return "private";
  }
  // "serviced at the dealer" or "bought it from the dealer" is a private seller talking.
  const t = text.replace(/\b(?:at|from|by|through) (?:the|a|my) (?:honda |toyota |local )?dealer(?:ship)?\b|\bdealer[- ](?:maintained|serviced|service records?|records)\b/g, " ");
  if (/\b(dealer(?:ship)?|we finance|financing available|doc(?:umentation)? fee|stock ?(?:#|number|no\b)|certified pre-?owned|cpo|our inventory|warranty available|carmax|carvana|enterprise car sales|hertz car sales|echopark|autonation|processing fee|no-haggle price|internet price|e-price)\b/.test(t) || /\bstock ?#|\bstock(?: number)?: [a-z0-9-]*\d/.test(t)) {
    return "dealer";
  }
  if (host && DEALER_ONLY_HOSTS.test(host)) return "dealer";
  if (/\b(i'?m selling|i am selling|selling my|selling (?:it )?because|my car|my daily|i bought (?:it|a|an|my)|i'?ve owned|i'?m the (?:first|second|original|only) owner|seller'?s description)\b/.test(text)) {
    return "private";
  }
  return "unknown";
}

function findUsage(text: string): Usage {
  if (/\bfleet vehicle:? yes\b.{0,20}\brental\b/.test(text) ||
      hasUnnegated(text, /\b(?:previous|former|prior|ex-?) ?rental\b|\brental (?:car|vehicle|use|history|unit)\b/)) return "rental";
  if (/\bfleet (?:vehicle|use|car)?:? ?yes\b/.test(text) ||
      // Police and taxi only when they describe the car: "meet at a police station" is safety advice.
      hasUnnegated(text, /\b(?:ex-?|former |previous )fleet\b|\bfleet (?:vehicle|car|use)\b(?!:? ?no)|\bcommercial use\b|\b(?:uber|lyft|rideshare)\b|\b(?:ex-?|former |retired )(?:police|taxi|cab)\b|\b(?:police|taxi) (?:car|vehicle|interceptor|cruiser|package|unit|use|cab)\b/)) {
    return "fleet";
  }
  if (/\bpersonal use(?: only)?(?::? yes)?\b(?!:? ?no)|\bnot a fleet or rental\b/.test(text)) return "personal";
  return "unknown";
}

function findTransmission(text: string): TransmissionKind {
  // 1) "Transmission: 8-Speed Automatic", "Transmission CVT". Stop at punctuation
  //    so "owner's manual" later in the text can't leak in.
  // The label as sites misspell it too ("Transmimssion" on toyota.com).
  for (const m of text.matchAll(/\btransmi[a-z]{0,3}ssion\b[:\s-]+([^.;·|,]{2,40})/g)) {
    const k = classifyTransmission(m[1].split(/\b(?:engine|fuel|drive|mpg|exterior|interior|vin|highlights)\b/)[0]);
    if (k !== "unknown") return k;
  }
  // 2) "6-speed manual transmission", "Automatic Transmission"
  const before = text.match(/\b((?:\d{1,2}[- ]speed )?(?:manual|automatic|auto|cvt|stick ?shift|dual[- ]clutch)) (?:transmission|trans\b|gearbox)/);
  if (before) return classifyTransmission(before[1]);
  // 3) Loose mentions, skipping feature names like "automatic climate control".
  const loose = text.match(/\b(cvt|stick ?shift|\d-speed (?:manual|automatic)|automatic(?! (?:emergency|climate|temperature|headlights?|high[- ]?beams?|braking|wipers?|lights?|locks?|door|on\/off|start|dimming|leveling|parking|rain))|manual(?= (?:only|car)\b))\b/);
  return classifyTransmission(loose?.[1] ?? null);
}

function findZip(raw: string): string | null {
  const m = raw.match(/\b(?:zip(?: code)?:?\s*|[A-Z]{2},?\s+)(\d{5})(?:-\d{4})?\b/);
  return m ? m[1] : null;
}

const URL_RE = /https?:\/\/[^\s<>"')]+/gi;

// Craigslist's "post id: 8017890456" footer: ten digits that look like a phone number (Dec 18 run: read as the seller's).
const POST_ID_RE = /\bpost id:?\s*\d+/gi;

function findPhones(raw: string): string[] {
  const out = new Set<string>();
  for (const m of raw.replace(POST_ID_RE, " ").matchAll(/(?<![\dA-Za-z])(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?([2-9]\d{2})[\s.-]?(\d{4})(?![\dA-Za-z])/g)) {
    const digits = m[1] + m[2] + m[3];
    if (!/^(\d)\1{9}$/.test(digits)) out.add(digits); // skip 0000000000-style filler
    if (out.size >= 5) break;
  }
  return [...out];
}

/** True when the paste is just a VIN, maybe labelled: "VIN: 4T1C…", "vin# 4T1C…". */
function isOnlyVin(raw: string, vin: string): boolean {
  const rest = raw
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(vin, "")
    .replace(/VIN(NUMBER|NO\.?|#)?|NUMBER|[#:.\-()]/g, "");
  return rest.length === 0;
}

// Headings that start a list of other cars on a listing page ("Similar Vehicles", "You may also like",
// "SPONSORED"). What follows them is about other cars. (Autotrader's "More from the seller" is this car's description.)
const OTHER_CARS_HEADING = /^(?:today['’]s picks|related searches|similar (?:vehicles?|cars|listings|inventory|items)(?: match(?:es)?| at this dealership| from this dealer(?:ship)?| nearby| near you| to consider| you (?:may|might) like| for you| in your area| for sale)?|looking for more like this\??|(?:consumer|owner)(?: car)? reviews|(?:we think )?you (?:may|might) (?:also )?like(?: these)?(?:\.{3}|…)?|recommended(?: for you| vehicles| cars| listings)?|recently viewed(?: vehicles| cars)?|sponsored(?: listings?| vehicles| results)|recommended from (?:this|the) (?:dealer|seller|dealership)|more (?:cars|vehicles|listings) from (?:this|the) (?:dealer|seller|dealership)|compare (?:to )?similar(?: vehicles| cars)?|other (?:listings|vehicles|cars)(?: you may like)?|people also (?:viewed|looked at)|shoppers also viewed|related (?:listings|vehicles|cars)|more like this|other great matches|more (?:vehicles|cars|inventory) (?:from|at|like) .{0,40}|check out similar .{0,40}|accessible carousel)$/i;

// A car card in a list of other cars: a short "2016 MAZDA CX-5" line with a lone "85K mi" or "$14,995" line just below.
const CARD_TITLE = /^(?:(?:used|new|certified|cpo|pre-owned)\s+)?(?:19[89]\d|20[0-4]\d)\s+[A-Za-z][\w-]*(?:\s+\S+){0,6}$/i;
const CARD_FACT = /^(?:\$\s?\d{1,3}(?:,\d{3})+|\d{1,3}(?:,\d{3})*(?:\.\d)?k?\s*(?:mi|miles)\.?)$/i;

// The site's own safety notice printed on every listing, not the seller's words: Craigslist's footer "Avoid scams,
// deal locally Beware wiring (e.g. Western Union), cashier checks, money orders, shipping." would otherwise read as
// this seller asking for a wire and offering shipping.
const SITE_NOTICES = /avoid scams,? deal locally\.?\s*beware (?:of )?wiring \(e\.g\.,? western union\),? cashier checks,? money orders,? (?:and )?shipping\.?/gi;

/**
 * The part of a pasted page about this car: everything before the first other-cars heading or list of car
 * cards, when this car's facts come first. A "Recently viewed" strip at the top doesn't count: then the whole
 * page is read, and two cars' facts make those facts unsure instead of mixing them.
 */
/**
 * A Facebook seller's reviews (after "Seller reviews") say a car they sold had a branded title ("a 2026 Honda Civic
 * Hybrid with salvaged tittle", Dec 16): a seller who sells rebuilt cars, so this one's title may be branded too. Not a
 * fact about this car. Buyers' misspellings are read too.
 */
const SELLER_REVIEWS = /(?:^|\s)Seller reviews(?=\s|$)/i;

/**
 * The page up to a Facebook seller's reviews (what buyers said about earlier sales: other cars), when the car's own
 * price or miles come before them. Also when the lines were joined in pasting.
 */
export function withoutSellerReviews(page: string): string {
  const m = SELLER_REVIEWS.exec(page);
  if (!m) return page;
  const head = page.slice(0, m.index);
  return /\$\s?\d|\b\d{1,3}(?:,\d{3})+\s*(?:mi\b|miles\b)|\bDriven\s+[\d,]+\s*miles\b/i.test(head) ? head : page;
}

export function reviewsSayBranded(page: string): boolean {
  const cut = withoutSellerReviews(page);
  const reviews = cut === page ? "" : page.slice(cut.length);
  return /\b(?:salvage[d]?|rebuilt|reconstructed|flood(?:ed)?|branded)\s+(?:title|tittle|titel)\b|\b(?:title|tittle)\s*(?:is|was)?\s*(?:salvage[d]?|rebuilt|branded)\b/i.test(reviews);
}

export function thisCarPart(page: string, subject: Named | null = null): { raw: string; mixed: boolean; /** Cut at a list of car cards with no heading. */ cards?: true } {
  const raw = page.replace(SITE_NOTICES, "\n");
  const lines = raw.split(/\r?\n/);
  const at: number[] = [];
  let chars = 0;
  for (const l of lines) {
    at.push(chars);
    chars += l.length + 1;
  }
  const isHeading = (l: string) => l.trim().length <= 60 && OTHER_CARS_HEADING.test(l.trim());
  // Card lists without a heading: only in the later part of the page (this car's own title and miles come first).
  // With no car to look for, no name is read (and no clock: the home page's examples are built ahead of time).
  const names = (t: string) => !!subject && carsNamed(t).some((c) => sameCar(c, subject));
  const card = lines.findIndex((l, k) => at[k] >= chars * 0.4 && !names(l) && !/\$\s?\d.*\bmi|\bmi.*\$\s?\d/i.test(l) && l.trim().length <= 60 && CARD_TITLE.test(l.trim()) &&
    lines.slice(k + 1, k + 5).some((n) => CARD_FACT.test(n.trim())));
  const cardAt = card > 0 ? (/^(?:used|new|certified|cpo|pre-owned)$/i.test(lines[card - 1].trim()) ? card - 1 : card) : -1;
  const priceOrMiles = /\$\s?\d|\b\d{1,3}(?:,\d{3})+\s*(?:mi\b|miles\b)|\b\d{2,3}k\s*(?:mi\b|miles\b)?|\b\d{3,6}\s*(?:cash|obo|firm)\b/i;
  const anyFact = /\$\s?\d|\b(?:19[89]\d|20[0-4]\d)\b|\b\d{1,3}(?:,\d{3})+\b|\b\d{2,3}k\b|\b\d{3,6}\s*(?:cash|obo|firm)\b/i;
  // Each candidate place where other cars start, top first.
  const starts = lines.map((l, k) => (isHeading(l) ? k : -1)).filter((k) => k >= 0);
  if (cardAt > 0) starts.push(cardAt);
  starts.sort((a, b) => a - b);
  if (!starts.length) return { raw, mixed: false };
  for (const i of starts) {
    const head = lines.slice(0, i).join("\n");
    // The page's own car is only named below: what's above is a banner ("$2,000 down on 2025 and 2026 models"), not it.
    if (subject && !names(head) && names(lines.slice(i, i + 2).join("\n"))) continue;
    // Another car's title right under the heading, and this one's above it: this car's part ends here, whatever it lacks.
    if (subject && isHeading(lines[i]) && names(head) && carsNamed(lines.slice(i + 1, i + 3).join("\n")).some((c) => !sameCar(c, subject))) return { raw: head, mixed: false };
    // This car's price or miles come before it: the car's part ends here.
    if (i > 0 && priceOrMiles.test(head)) return { raw: head, mixed: false, ...(i === cardAt ? { cards: true as const } : {}) };
    // Facebook's "Today's picks" is also a menu link above the car (logged in): only ever the end of this car's part.
    if (/^(?:today['’]s picks|related searches)$/i.test(lines[i].trim())) continue;
    // Only the car's title so far ("2023 Toyota Camry Hybrid" above a photo viewer labelled "Accessible
    // carousel", Carvana): the heading is inside this car's own section; look at the next one.
    if (i > 0 && anyFact.test(head)) continue;
    // A menu link ("Recently Viewed / Favorites / Open 9:00 AM…" in a dealer site's header), not a strip of cars: no
    // year, price or miles in the next two lines (a strip shows its first car right away).
    if (!anyFact.test(lines.slice(i + 1, i + 3).join("\n"))) continue;
    // Nothing of this car before it ("Recently viewed" at the top): read everything, and treat every amount as a
    // possible other car's, so a price that isn't clearly this car's is "not sure".
    // Still leave out the model's owner reviews after this car's price ("I needed a new car after an accident"):
    // they're other people's cars, never this one's history or seller.
    const rev = lines.findIndex((l, k) => /^(?:consumer|owner)(?: car)? reviews$/i.test(l.trim()) && priceOrMiles.test(lines.slice(0, k).join("\n")));
    return { raw: rev > 0 ? lines.slice(0, rev).join("\n") : raw, mixed: true };
  }
  // Every heading came before this car's price: the price is in the whole page, mixed with nothing that was cut.
  return { raw, mixed: false };
}

/** Lines that list many prices at once (a window sticker's options, a payment breakdown): never the asking price. */
const withoutPriceLists = (raw: string) => raw.split(/\r?\n/).filter((l) => (l.match(/\$\s?\d/g) ?? []).length < 4).join("\n");

/**
 * Every "2019 Honda CR-V" title line (a short line of its own, not a sentence), to notice a page that names two
 * different cars. A seller's description that mentions another car is left to the model-conflict rule.
 */
function carTitles(raw: string): { year: number; make: string; model: string | null }[] {
  const text = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length <= 90 && /^(?:(?:used|certified|new|pre-owned|cpo)\s+)?(?:19|20)\d\d\s/i.test(l))
    .map((l) => normalizeText(l))
    .join("\n");
  const names = [...Object.keys(MODELS), ...Object.keys(MAKE_ALIASES)].sort((a, b) => b.length - a.length);
  const re = new RegExp(String.raw`\b(19[89]\d|20[0-4]\d) (?:(?:used|certified|new|pre-owned|cpo) )?(${names.map((n) => n.toLowerCase().replace(/-/g, "[- ]?")).join("|")})\b ?(.{0,30})`, "g");
  const max = new Date().getFullYear() + 1;
  return [...text.matchAll(re)]
    .filter((m) => Number(m[1]) <= max)
    .map((m) => {
      const said = m[2].replace(/ /g, "-");
      const make = MAKE_ALIASES[said] ?? Object.keys(MODELS).find((k) => k.toLowerCase() === said || squash(k) === squash(said)) ?? said;
      return { year: Number(m[1]), make, model: modelNamed(make, m[3]) };
    });
}

/**
 * Screenshot text (OCR) often reads a thousands comma as a period: "$21.298", "48.211 mi". A price or mileage
 * never has three decimals, so next to "$", a price or miles label, or "mi"/"miles", "21.298" is 21,298.
 */
export function ocrThousands(raw: string): string {
  // OCR also reads 0 as the letter O and 1 as l or I inside an amount: "$1O,995", "48,2l1 mi". Only in a
  // dollar amount or a number right before "mi"/"miles", and only with at least two real digits.
  const digits = (s: string) => s.replace(/[Oo]/g, "0").replace(/[lI]/g, "1");
  const fixed = raw
    .replace(/\$\s?[\dOolI][\dOolI,.]*[\dOolI]/g, (m) => ((m.match(/\d/g) ?? []).length >= 2 ? digits(m) : m))
    .replace(/(?<![\w,.$])[\dOolI][\dOolI,]*[\dOolI](?=\s?(?:mi\b|miles\b))/g, (m) => ((m.match(/\d/g) ?? []).length >= 2 && /\d/.test(m[0]) ? digits(m) : m))
    // After a mileage label ("Miles: 98,1OO", "Odometer 112,OOO"): only a number shaped in thousands groups, starting with a digit.
    .replace(/(\b(?:mileage|odometer|odo|miles)\b:?\s*)(\d[\dOolI]{0,2}(?:,[\dOolI]{3})+)(?![\w,])/gi, (m, label: string, n: string) => `${label}${digits(n)}`);
  return fixed.replace(/(?<![\d.,])(\d{1,3})\.(\d{3})(?![\d.,]|\s?(?:l\b|liters?\b|litres?\b))/gi, (m, a: string, b: string, at: number, s: string) => {
    const before = s.slice(Math.max(0, at - 22), at);
    const after = s.slice(at + m.length, at + m.length + 22);
    const money = /\$\s?$|\bUS\s?\$\s?$/i.test(before) || /\b(?:price|asking|selling for|priced at)\b[:\s]*\$?\s?$/i.test(before);
    const miles = /\b(?:mileage|odometer|odo|miles|driven)\b[:\s]*$/i.test(before) ||
      /^\s?(?:(?:original|actual|true|total|highway|hwy)\s+)?(?:k?\s?mi\b|miles|mileage|km\b|obo|cash|firm)/i.test(after);
    return money || miles ? `${a},${b}` : m;
  });
}

/**
 * Dealer pages copied with their boxes run together: "Price$19,990Doc Fee+$699Final Price…$20,689". An amount
 * glued to the next word isn't read as a number ending there, so a space goes after "$19,990", "$699" and
 * "79,071" when a word follows (only amounts with "$" or a thousands comma: "4Runner" and "2.5L" stay).
 */
export function unglue(raw: string): string {
  return raw
    .replace(/(\$\s?\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\$\s?\d+(?:\.\d{2})?|(?<![\w,.])\d{1,3}(?:,\d{3})+(?:\.\d{2})?)(?=[A-Za-z])/g, "$1 ")
    .replace(/([a-z])(?=\$\s?\d)/g, "$1 ");
}

/** A site's own market-range box ("Is this a good deal? … $22,675 $25,220 … within the current average market range"): its amounts aren't this car's price. */
const MARKET_RANGE_BOX = /is this a good deal\?[\s\S]{0,300}?(?:average )?market range[^\n]*/gi;

/** Big online dealers' own site wording, anywhere on the page (their footer is cut from "this car's part"). */
const RETAILER_SITE = /\b(?:buying from carvana|carvana certified|carvana value tracker|carmax auto|maxcare|shop carmax)\b/i;

function sellerOf(text: string, host: string | null, raw: string): SellerType {
  const t = findSellerType(text, host);
  return t === "unknown" && RETAILER_SITE.test(raw) ? "dealer" : t;
}

export function parseListing(input: string): ParsedListing {
  // A Facebook seller's reviews are about earlier sales (Dec 16: a review's "salvaged tittle" was another car's).
  const raw = withoutSellerReviews(unglue(ocrThousands(input.slice(0, MAX_LISTING_CHARS))).replace(MARKET_RANGE_BOX, " "));
  const { url, host } = findUrl(raw);
  // This car's facts come from its own part of the page, not the "Similar vehicles" below it.
  // A dealer site's menu names its new cars above this one ("2026 Outback" over a used Camry): they're left out when
  // the page's own VIN, miles or address say which car it's about (lib/listing/subject). Before the cut below: a priced
  // banner up there would make this car's own title look like the first of the "other cars".
  const whole = pageSubject(raw);
  const part = thisCarPart(whole.text, whole.car ?? whole.only);
  // A results page (car after car, each with its own VIN, under no heading) isn't about its first one.
  // Nor does a cut settle anything that takes away the one car whose year the VIN has.
  const cutAway = whole.yearUnclear && !carsNamed(part.raw).some((c) => whole.yearUnclear!.includes(c.year));
  const inPart = part.cards && whole.vinUnclear ? whole : cutAway ? { ...whole, text: part.raw } : pageSubject(part.raw);
  const { text: carRaw, unclear, car, only, vinUnclear, menuOnly } = inPart;
  const mixed = part.mixed || unclear.length > 0;
  const subject = car ?? (unclear.length ? null : whole.car);
  const card = findDealerCard(raw);
  const own = findVin(carRaw);
  // Several cars, each with its own VIN, and nothing saying which is for sale: the first one's VIN isn't this car's.
  const { vin, typed: vinTyped } = vinUnclear ? { vin: null, typed: null } : own.vin ? own : findVin(raw);
  // Facts come from the text without its links: a search link's
  // "makeCode=TOYOTA&startYear=2018" are filters, not this car.
  const text = normalizeText(carRaw.replace(URL_RE, " "));

  const onlyUrl = url !== null && raw.trim().split(/\s+/).length === 1;
  // A dealer link with the VIN in it ("…-1hgcv1f35la054321.htm") is a VIN lookup.
  const kind = vin && (isOnlyVin(raw, vinTyped ?? vin) || onlyUrl) ? "vin" : onlyUrl ? "url" : "text";

  const unsure: Unsure[] = [];
  const first = findMakeModel(text);
  // The page's own car over the first make it prints, which can be the dealer's name ("Marion Subaru", on a Toyota's page).
  const named = subject ?? ((first.make && !first.model && only?.model) || unlistedMake(only) ? only : null);
  const namedAt = named ? placeOf(text, named) : -1;
  // The subject by its own record (a facts table or "Prius 2015" has no "2015 Prius" to find in the text).
  const found = named && (namedAt >= 0 || subject) ? { make: named.make, model: named.model, at: namedAt >= 0 ? namedAt : first.make === named.make ? first.at : -1 } : first;
  let { make, model } = found;
  let year = subject?.year ?? only?.year ?? findYear(text, found.at);
  // Two different cars named ("2019 Honda CR-V EX" and "2018 Toyota Corolla LE"): don't pick one.
  const titles = carTitles(carRaw);
  const years = [...new Set(titles.map((t) => t.year))];
  const makes = [...new Set(titles.map((t) => t.make))];
  const models = [...new Set(titles.flatMap((t) => (t.model ? [t.model] : [])))];
  if (years.length > 1) {
    unsure.push({ field: "year", values: years });
    year = null;
  }
  if (makes.length > 1) {
    unsure.push({ field: "make", values: makes });
    make = null;
    model = null;
    // The model goes with the make: left out, a second reading could fill it in from another car ("Toyota Outback").
    if (models.length > 1) unsure.push({ field: "model", values: models });
  } else if (models.length > 1) {
    unsure.push({ field: "model", values: models });
    model = null;
  }
  // Several cars and none clearly the one for sale: "not sure", never the first (a menu's or a card's).
  if (unclear.length) {
    const differ = (f: "year" | "make" | "model") => [...new Set(unclear.map((c) => c[f]).filter((x): x is string & number => x != null))] as (string | number)[];
    const ask = (field: "year" | "make" | "model") => {
      const values = differ(field);
      const open = values.length > 1 || (!!menuOnly && values.length > 0);
      if (open && !unsure.some((u) => u.field === field)) unsure.push({ field, values });
      return open;
    };
    if (ask("year")) year = null;
    if (ask("make")) make = null;
    if (ask("model") || make === null) model = null;
  }

  const place = findPlace(carRaw);
  // The whole page, not only this car's part: a term "every advertised price" has is often printed under the other cars.
  const feeSaid = findDocFee(text, raw.replace(URL_RE, " "), place?.slice(-2) ?? null);
  const docFeeSaid = feeSaid.fee;
  const priced = readPrice(text.replace(FOREIGN_MONEY, " "), docFeeSaid, normalizeText(withoutPriceLists(carRaw).replace(URL_RE, " ")).replace(FOREIGN_MONEY, " "), mixed);
  // A cash price and a lower price that needs the dealer's financing are two labelled choices, not two unexplained
  // prices: the cash price is the price, the other is kept with its condition (never as the cash price).
  const options = priceOptionsOf(text);
  if (options && priced.unsure?.includes(options.cash) && priced.unsure.includes(options.financing)) {
    priced.price = options.cash;
    delete priced.unsure;
  }
  // "Asking $14,500-$15,000": a range isn't one price.
  const range = priced.price != null && !priced.unsure ? priceRangeOf(text, priced.price) : null;
  if (range) {
    priced.unsure = undefined;
    unsure.push({ field: "price", values: [`a range, ${usdText(range[0])} to ${usdText(range[1])}: ask for one price in writing`] });
    priced.price = null;
  }
  if (priced.unsure) unsure.push({ field: "price", values: priced.unsure });
  // With the price not sure, the fees on top of it aren't either (which stack do they belong to?).
  let docFee = priced.unsure ? null : feesToTotal(text, priced.price) ?? docFeeSaid ?? (feeSaid.settled ? null : priced.docFee) ?? null;
  // A price that holds only with money down, the dealer's financing or a trade-in isn't the cash price: not sure, said why.
  // Line breaks kept for the dealer products: "Documentation fee $799 / Protection package $1,495" are two lines.
  const lined = carRaw.replace(URL_RE, " ").split(/\r?\n/).map(normalizeText).filter(Boolean).join("\n");
  const termsData = priceTermsData(text, priced.price, docFee, lined);
  const terms = priceTermsOf(text, priced.price, docFee, lined, termsData);
  let advertised: number | null = null;
  if (terms) {
    unsure.push({ field: "price", values: [terms] });
    advertised = priced.price;
    priced.price = null;
    docFee = null;
  }
  // A dated past reading ("inspection on 07/14/2025 recorded 136,710 miles") is history, not a second answer for today's
  // odometer: read today's without it, and keep it for the chronology check (scam/rules "ad-miles-lower"). When it's the
  // only reading the ad gives, it stays the reading.
  const earlier = earlierReadings(text);
  let odo = readMiles(text);
  if (earlier.length) {
    const without = readMiles(earlier.reduce((t, e) => t.replace(e.quote, " "), text));
    if (without.miles != null || without.unsure) odo = without;
  }
  // "Fees included in price / 62,410 miles": joined into one line, "price" looks like it introduces the number. With
  // nothing read, the ad's own lines decide (only a single clear reading is taken).
  if (odo.miles == null && !odo.unsure && !earlier.length && lined.includes("\n")) {
    const byLine = readMiles(lined);
    if (byLine.miles != null && !byLine.unsure) odo = byLine;
  }
  if (odo.unsure) unsure.push({ field: "miles", values: odo.unsure });
  const painted = readColor(carRaw, text);
  if (painted.unsure) unsure.push({ field: "exteriorColor", values: painted.unsure });

  return {
    kind,
    url,
    sourceHost: host,
    vin,
    // Typed with O/I/Q or spaces: what was typed (shown as "read as"). Only when it differs.
    ...(vinTyped && vinTyped !== vin ? { vinTyped } : {}),
    year,
    make,
    model,
    trim: findTrim(text, found.at, make, model),
    adHybrid: findAdHybrid(text, found.at, make, model),
    price: priced.price,
    docFee,
    miles: odo.miles,
    transmission: findTransmission(text),
    // A business named "Salvage Reseller" (an auction broker) isn't a salvage title.
    titleStatus: findTitle(text.replace(/\bsalvage ?reseller(\.com)?\b/g, " ")),
    accident: findAccident(text),
    exteriorColor: painted.color,
    ownerCount: findOwners(text),
    place,
    ownersMultiple: findOwners(text) == null && /\bmultiple owners\b|\bmore than one owner\b|\b(?:one|single|1)[- ]owner(?: vehicle)?:? no\b/.test(text),
    accidentOrDamage: /\baccident or damage reported\b|\baccident\/damage reported\b/.test(text),
    adMpg: findAdMpg(text),
    sellerType: sellerOf(text, host, raw),
    usage: findUsage(text),
    zip: findZip(carRaw.replace(URL_RE, " ")),
    distanceMiles: findDistance(text),
    phones: findPhones(raw.replace(URL_RE, " ")),
    dealerName: findDealerName(carRaw) ?? card?.name ?? null,
    dealerCard: card,
    ...(unsure.length ? { unsure } : {}),
    ...(unclear.length && !menuOnly ? { carsNamed: unclear } : {}),
    ...(termsData ? { priceTerms: termsData } : {}),
    ...(advertised != null ? { advertised } : {}),
    ...(earlier.length ? { earlierMiles: earlier } : {}),
    ...(odo.miles != null && odometerKmOf(text) != null && !/\b\d[\d,]*\s*(?:miles|mi)\b/.test(text) ? { odometerKm: odometerKmOf(text)! } : {}),
    ...(priced.price != null && !termsData && addonsOf(lined).some((x) => x.status === "unclear") ? { addonsUnclear: addonsOf(lined).filter((x) => x.status === "unclear") } : {}),
    ...(options && priced.price === options.cash ? { priceOptions: { cash: options.cash, financing: options.financing, condition: options.condition } } : {}),
    // "Plus tax, title and fees", "+ dealer fees" with no amount: the dealer's fee is unknown, not $0.
    ...(docFee == null && priced.price != null && /\b(?:plus|\+)\s*(?:all\s+)?(?:(?:applicable |sales )?tax(?:es)?,?\s*(?:and\s+)?)?(?:(?:title|tags?|registration|license),?\s*(?:and\s+)?)*(?:dealer\s+|doc(?:ument(?:ation|ary)?)?\s+|dealer doc\s+)?fees?\b(?!\s*(?:of|\$|\d))|\b(?:dealer |doc(?:ument(?:ation)?)? )?fees? (?:are )?(?:extra|not included|additional)\b/.test(text) ? { feeUnstated: true } : {}),
  };
}

/** Trim names, as written (longest first, so "EX-L" beats "EX" and "TRD Off-Road" beats "TRD"). */
const TRIMS = ["TRD Off-Road", "TRD Sport", "TRD Pro", "Sport SE", "Sport-L", "EX-L", "XLE", "XSE", "SR5", "LE", "SE", "LX", "EX", "Sport", "Touring", "Limited", "Platinum", "Premium", "Nightshade", "Hybrid Max", "Woodland", "SR", "TRD", "SEL", "SXT", "LTZ", "LT", "RS", "Premier", "SV", "SL", "Base"];
const TRIM_RE = new RegExp(String.raw`^(?:hybrid |plug-in hybrid |prime )?(${TRIMS.map((t) => t.toLowerCase().replace(/-/g, "[- ]?")).join("|")})\b`);

/** The words right after this car's model in its title, or "" when the model isn't named there. */
function afterModel(text: string, at: number, make: string | null, model: string | null): string {
  if (at < 0 || !make || !model) return "";
  const rest = text.slice(at + make.length).trimStart();
  const name = new RegExp(`^${model.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[- ]/g, "[- ]?")}\\b`).exec(rest);
  return name ? rest.slice(name[0].length).trimStart().slice(0, 40) : "";
}

/** The ad's trim, read only right after the model in its title ("toyota camry xle w/ moonroof" → "XLE"). */
function findTrim(text: string, at: number, make: string | null, model: string | null): string | null {
  const m = TRIM_RE.exec(afterModel(text, at, make, model));
  if (!m) return null;
  const said = m[1].replace(/ /g, "-");
  return TRIMS.find((t) => t.toLowerCase().replace(/ /g, "-") === said || t.toLowerCase().replace(/[- ]/g, "") === said.replace(/-/g, "")) ?? null;
}

/** The ad says hybrid: in its title right after the model, or in a spec line ("Hybrid: Gas/Electric", "Fuel type: Hybrid"). */
function findAdHybrid(text: string, at: number, make: string | null, model: string | null): boolean | null {
  if (/^(?:hybrid|plug-in hybrid)\b/.test(afterModel(text, at, make, model))) return true;
  if (/\bhybrid: gas\/electric\b|\bfuel(?: type)?:? (?:gas\/electric )?hybrid\b|\bengine type:? hybrid\b/.test(text)) return true;
  return null;
}

const DEALER_WORD = new RegExp(String.raw`\b(?:${Object.keys(MODELS).join("|")}|chevy|motors?|auto(?:s|motive| group| mall|plex)?|imports?|cars|dealership)\b`, "i");

/**
 * A dealer's name, only in one strict layout: a short line naming a car brand or a dealer word,
 * directly above its opening hours. Nothing else is guessed (a wrong name would send the buyer
 * to verify the wrong business).
 */
const CARD_ADDRESS = /^\d+[^,]{2,60}, ([A-Za-z][A-Za-z .'-]{1,40}), ([A-Z]{2}) (\d{5})(?:-\d{4})?\b/;
const CARD_STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" "));

/**
 * The dealer's card: a business-shaped name (a dealer word or LLC/Inc), at most 4 lines above a full US street
 * address, with its hours or phone right after. Read from the whole page (Autotrader puts it below this car's part),
 * so it counts only when the page has exactly one such card: a page of other dealers' cards gives nothing.
 */
function findDealerCard(raw: string): { name: string; city: string; state: string; zip: string } | null {
  const lines = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const cards: { name: string; city: string; state: string; zip: string }[] = [];
  lines.forEach((line, i) => {
    const a = line.match(CARD_ADDRESS);
    if (!a || !CARD_STATES.has(a[2])) return;
    if (!lines.slice(i + 1, i + 4).some((l) => /^(?:open|closed|view all hours|hours)\b|^\(?\d{3}\)?[ .-]?\d{3}[ .-]\d{4}$/i.test(l))) return;
    for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
      const name = lines[j];
      if (name.length > 60 || !/^[A-Z0-9][\w&'.-]*(?: [\w&'.-]+){1,7}$/.test(name)) continue;
      if (!DEALER_WORD.test(name) && !/\b(?:llc|inc|co|corp)\.?$/i.test(name)) continue;
      cards.push({ name, city: a[1].trim(), state: a[2], zip: a[3] });
      return;
    }
  });
  return cards.length === 1 || (cards.length > 1 && cards.every((c) => c.name === cards[0].name && c.zip === cards[0].zip)) ? cards[0] : null;
}

function findDealerName(raw: string): string | null {
  const lines = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  for (let i = 0; i < lines.length - 1; i++) {
    const name = lines[i];
    if (!/^(?:open(?: today| now)?|closed(?: now| today)?)\b|^hours\b/i.test(lines[i + 1])) continue;
    if (name.length > 60 || !/^[A-Z0-9][\w&'.-]*(?: [\w&'.-]+){1,7}$/.test(name) || !DEALER_WORD.test(name)) continue;
    return name;
  }
  // The dealer's own blurb: "Chevrolet-Cadillac of Turnersville, located at the Turnersville AutoMall, ..." (case 34).
  // Only a business-shaped name ("X of Place", "... Motors", "... Auto Group") that starts a line, never "My Honda, located in".
  for (const line of lines) {
    const m = line.match(/^((?!(?:My|Our|This|The|It|Your|His|Her)\b)[A-Z][\w&'.-]*(?: [A-Z0-9][\w&'.-]*){0,5}(?: of(?: [A-Z][\w&'.-]*){1,3})?),? (?:is )?located (?:at|in|on)\b/);
    if (!m) continue;
    const name = m[1];
    if (name.length > 60 || !DEALER_WORD.test(name) || !(/ of [A-Z]/.test(name) || /\b(?:motors?|auto(?:s|motive| group| mall|plex)|cars|dealership)$/i.test(name))) continue;
    return name;
  }
  return null;
}

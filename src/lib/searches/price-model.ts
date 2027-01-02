/**
 * A price model for one make and model, trained on every listing VinVerdict's saved searches have seen (Amogh,
 * 2026-12-06: "train a ML model to keep training price for the models searched to evaluate great deals and good deals
 * in future"). It learns what a car's price plus its dealer fee should be (the fee where the listing's is known:
 * `observation`) from its age, miles, trim, region and seller type, and is refit from all listings seen so far each time
 * it's used, so it keeps learning as the collector finds more. Pure.
 *
 * Method: ridge regression on the log of that price (each feature moves the price by a percentage, as car prices
 * do). Trims with at least 8 listings get their own term (so a well-priced Touring isn't judged against base models);
 * regions are the four US Census regions. Its error is measured honestly: 5-fold cross-validation, always on listings
 * it didn't learn from, reported as the median percentage error. It's used only when it has 40+ listings and that error
 * is at most 15%; otherwise the search's simpler yardstick is kept.
 */
import type { MarketCar } from "@/lib/deal/market";
import { costOf } from "@/lib/deal/rank";
import { realPrices } from "./real-price";

export type Obs = { price: number; year: number | null; miles: number | null; trim: string | null; state: string | null; seller: "dealer" | "private" | null };

/**
 * One listing as training data. Its "price" is what each car is judged on everywhere in Auto search: the asking
 * price plus the dealer fee when one is known (`costOf`), so the model's typical price and a car's cost are in the
 * same money (a known fee no longer makes a car look worse than one whose fee isn't shown).
 */
export function observation(price: number, car: Pick<MarketCar, "year" | "miles" | "trim" | "state" | "seller"> & { fee?: MarketCar["fee"] }, withFee = true): Obs {
  return { price: withFee ? costOf({ price, fee: car.fee }) : price, year: car.year, miles: car.miles, trim: car.trim, state: car.state, seller: car.seller };
}

export type PriceModel = {
  n: number;
  /** Listings left out as priced far from the rest (bait, down payments, typos). */
  left: number;
  /** Median absolute percentage error on listings it wasn't trained on (5-fold cross-validation). */
  errorPct: number;
  /** Trims with their own term. */
  trims: string[];
  coef: number[];
  features: string[];
  trainedAt: string;
  /** What it learned from: listings per model year, and the 5th to 95th percentile of their miles. */
  coverage: { years: Record<string, number>; miles: [number, number] };
};

export const MIN_LISTINGS = 40;
export const MAX_ERROR_PCT = 15;

const REGION: Record<string, "NE" | "MW" | "S" | "W"> = {};
for (const s of "CT ME MA NH RI VT NJ NY PA".split(" ")) REGION[s] = "NE";
for (const s of "IL IN MI OH WI IA KS MN MO NE ND SD".split(" ")) REGION[s] = "MW";
for (const s of "DE DC FL GA MD NC SC VA WV AL KY MS TN AR LA OK TX".split(" ")) REGION[s] = "S";
for (const s of "AZ CO ID MT NV NM UT WY AK CA HI OR WA".split(" ")) REGION[s] = "W";

/** The trim's first word, upper-cased ("Hybrid XLE" → "XLE", "se nightshade" → "SE"). */
export function trimKey(trim: string | null): string | null {
  const w = (trim ?? "").replace(/\bhybrid\b/gi, " ").trim().split(/\s+/)[0];
  return w ? w.toUpperCase() : null;
}

const ageAt = (year: number, now: Date) => Math.max(0.5, (now.getTime() - Date.UTC(year, 0, 1)) / (365.25 * 86_400_000));

function row(o: Obs, trims: string[], now: Date): number[] {
  const t = trimKey(o.trim);
  const r = o.state ? REGION[o.state.toUpperCase()] : undefined;
  return [
    1,
    ageAt(o.year!, now),
    o.miles! / 10_000,
    ...trims.map((x) => (t === x ? 1 : 0)),
    r === "NE" ? 1 : 0,
    r === "MW" ? 1 : 0,
    r === "W" ? 1 : 0,
    o.seller === "private" ? 1 : 0,
  ];
}

function solve(A: number[][], y: number[]): number[] | null {
  const n = y.length;
  const M = A.map((r, i) => [...r, y[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

/** Ridge regression (the intercept isn't shrunk). */
function fit(X: number[][], y: number[], lambda = 1): number[] | null {
  const k = X[0].length;
  const XtX = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0) + (i === j && i > 0 ? lambda : 0)));
  const Xty = Array.from({ length: k }, (_, i) => X.reduce((s, r, m) => s + r[i] * y[m], 0));
  return solve(XtX, Xty);
}

const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/** The model, or null when there isn't enough to learn from. */
export function trainPriceModel(all: Obs[], now = new Date()): PriceModel | null {
  let obs = all.filter((o) => o.year != null && o.miles != null && o.price >= 1_000 && o.price <= 250_000);
  if (obs.length < MIN_LISTINGS) return null;
  // Placeholder and bait prices out before learning (far from the middle).
  const mid = median(obs.map((o) => o.price));
  obs = obs.filter((o) => o.price >= 0.4 * mid && o.price <= 2.5 * mid);
  if (obs.length < MIN_LISTINGS) return null;
  const counts = new Map<string, number>();
  for (const o of obs) {
    const t = trimKey(o.trim);
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  // The most common trim is the base the others are measured against.
  const ranked = [...counts].filter(([, n]) => n >= 8).sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const trims = ranked.slice(1, 8);
  let X = obs.map((o) => row(o, trims, now));
  let y = obs.map((o) => Math.log(o.price));

  // Bait isn't the market: a "$9,000 2023 Camry" (a down payment, a scam, a typo) pulls every typical price down if
  // it's learned from. Fit, leave out listings far from what the model expects (over 3 robust standard deviations,
  // the median absolute deviation scaled), and fit again; twice. Never below MIN_LISTINGS.
  const before = obs.length;
  for (let round = 0; round < 2; round++) {
    const b = fit(X, y);
    if (!b) return null;
    const res = X.map((r, i) => y[i] - dot(r, b));
    const mid = median(res);
    const spread = 1.4826 * median(res.map((v) => Math.abs(v - mid)));
    const keep = res.map((v) => spread === 0 || Math.abs(v - mid) <= 3 * spread);
    if (keep.every(Boolean) || keep.filter(Boolean).length < MIN_LISTINGS) break;
    obs = obs.filter((_, i) => keep[i]);
    X = X.filter((_, i) => keep[i]);
    y = y.filter((_, i) => keep[i]);
  }

  // Honest error: each fifth predicted by a model trained on the other four.
  const errs: number[] = [];
  for (let f = 0; f < 5; f++) {
    const trainX = X.filter((_, i) => i % 5 !== f);
    const trainY = y.filter((_, i) => i % 5 !== f);
    const b = fit(trainX, trainY);
    if (!b) return null;
    X.forEach((r, i) => {
      if (i % 5 === f) errs.push(Math.abs(Math.exp(dot(r, b)) / obs[i].price - 1));
    });
  }
  const coef = fit(X, y);
  if (!coef) return null;
  const years: Record<string, number> = {};
  for (const o of obs) years[String(o.year)] = (years[String(o.year)] ?? 0) + 1;
  const miles = obs.map((o) => o.miles!).sort((a, b) => a - b);
  const at = (q: number) => miles[Math.min(miles.length - 1, Math.max(0, Math.round((miles.length - 1) * q)))];
  return {
    n: obs.length,
    left: before - obs.length,
    errorPct: Math.round(median(errs) * 1000) / 10,
    trims,
    coef,
    features: ["base", "per year of age", "per 10,000 miles", ...trims.map((t) => `trim ${t}`), "Northeast", "Midwest", "West", "private seller"],
    trainedAt: now.toISOString(),
    coverage: { years, miles: [at(0.05), at(0.95)] },
  };
}

/**
 * The two models Auto search judges its cars by, learned from the same listings, so every car is compared like for
 * like: `model` in price plus dealer fee (for a car whose fee is known) and `askModel` in asking prices (for one whose
 * fee isn't: its bare price is only the floor of what it costs, so it's set against other cars' asking prices, never
 * against a typical that includes their fees).
 */
export function trainPriceModels(all: { price: number; car: Parameters<typeof observation>[1] & Partial<Pick<MarketCar, "make" | "model" | "hybrid">> }[], now = new Date()): { model: PriceModel | null; askModel: PriceModel | null } {
  const rows = realPrices(all, now);
  return {
    model: trainPriceModel(rows.map((x) => observation(x.price, x.car)), now),
    askModel: trainPriceModel(rows.map((x) => observation(x.price, x.car, false)), now),
  };
}

/** Fewest listings from this model year and the one either side before the model may price a car of that year. */
export const MIN_YEAR_LISTINGS = 5;

/**
 * Why the model can't price this car (a year or miles it didn't learn from), or null when it can. A model extrapolated
 * past its listings gives a confident-looking number with nothing behind it (a 175,865-mile car priced from cars with
 * at most 120,000).
 */
export function outsideModel(m: PriceModel, car: { year: number | null; miles: number | null }): string | null {
  if (car.year == null || car.miles == null) return "the car's year or miles isn't known";
  const near = [car.year - 1, car.year, car.year + 1].reduce((n, y) => n + (m.coverage.years[String(y)] ?? 0), 0);
  if (near < MIN_YEAR_LISTINGS) {
    const exact = m.coverage.years[String(car.year)] ?? 0;
    return `it learned from ${exact ? `only ${exact}` : "no"} ${car.year} listing${exact === 1 ? "" : "s"} (${near} from ${car.year - 1} to ${car.year + 1})`;
  }
  const [lo, hi] = m.coverage.miles;
  const k = (n: number) => n.toLocaleString("en-US");
  if (car.miles > hi * 1.1) return `this car's ${k(car.miles)} miles is past what it learned from (95% of its listings have at most ${k(hi)})`;
  if (car.miles < lo * 0.9) return `this car's ${k(car.miles)} miles is under what it learned from (95% of its listings have at least ${k(lo)})`;
  return null;
}

/** The model's typical price for a car, in the money it learned from (price plus known fee, by default); null when it can't say: no year or miles. */
export function predictPrice(m: PriceModel, o: Omit<Obs, "price">, now = new Date()): number | null {
  if (o.year == null || o.miles == null) return null;
  return Math.round(Math.exp(dot(row({ ...o, price: 0 }, m.trims, now), m.coef)));
}

/** Whether the model is good enough to judge deals by. */
export const modelUsable = (m: PriceModel | null): m is PriceModel => !!m && m.n >= MIN_LISTINGS && m.errorPct <= MAX_ERROR_PCT;

export type ModelVerdict = {
  /**
   * The model's typical price for cars like this one (null when the car is outside what it learned), in the same money
   * as the figure it's compared with: price plus dealer fee when `withFee` (listings' price plus their fee where known,
   * against this car's price plus its fee), else asking price against asking price (this car's fee isn't known).
   */
  typical: number | null;
  /** How far under (+) or over (−) typical this car's figure is, as a share of typical. */
  gapPct: number | null;
  /** Both sides include the dealer fee (true), or neither does (false: this car's fee isn't known). */
  withFee: boolean;
  /** "under"/"over" only when the gap is bigger than the model's own tested error; else "about". "outside": not priced. */
  verdict: "under" | "over" | "about" | "outside";
  /** Why it isn't priced ("outside"). */
  outside: string | null;
  n: number;
  errorPct: number;
  left: number;
};

/**
 * One car against a usable model: its typical cost, and whether it's clearly under or over it. A gap inside the
 * model's tested error is "about typical": the model can't tell it apart from a fair price, so it doesn't say more.
 */
export function judgeByModel(m: PriceModel | null, car: Omit<Obs, "price">, cost: number, now = new Date(), withFee = true): ModelVerdict | null {
  if (!modelUsable(m) || !(cost > 0) || car.year == null || car.miles == null) return null;
  const outside = outsideModel(m, car);
  if (outside) return { typical: null, gapPct: null, withFee, verdict: "outside", outside, n: m.n, errorPct: m.errorPct, left: m.left };
  const typical = predictPrice(m, car, now);
  if (typical == null || typical <= 0) return null;
  const gapPct = Math.round(((typical - cost) / typical) * 1000) / 10;
  const verdict = Math.abs(gapPct) <= m.errorPct ? "about" : gapPct > 0 ? "under" : "over";
  return { typical, gapPct, withFee, verdict, outside: null, n: m.n, errorPct: m.errorPct, left: m.left };
}

/**
 * One car the owner checks against a model trained on his stored listings, always like for like: with its dealer fee
 * known, its price plus fee against listings' price plus their known fee; without it, its asking price against a model
 * of asking prices. Never its bare price against a typical that includes fees (that called a typical car with an
 * unknown fee "under typical" by about the fee).
 */
export function judgeOneCar(
  rows: { price: number; car: Parameters<typeof observation>[1] }[],
  car: Omit<Obs, "price">,
  own: { price: number; fee: number | null },
  now = new Date(),
): ModelVerdict | null {
  const withFee = own.fee != null;
  const m = trainPriceModel(rows.map((x) => observation(x.price, x.car, withFee)), now);
  return judgeByModel(m, car, own.price + (own.fee ?? 0), now, withFee);
}

/** "Camry Hybrid" / "camry" → "Camry" (saved searches keep the hybrid flag apart from the model). */
export const baseModel = (model: string) => model.replace(/\bhybrid\b/gi, " ").replace(/\s+/g, " ").trim();

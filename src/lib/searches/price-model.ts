/**
 * A price model for one make and model, trained on every listing VinVerdict's saved searches have seen (Amogh,
 * 2026-12-06: "train a ML model to keep training price for the models searched to evaluate great deals and good deals
 * in future"). It learns what a car's asking price should be from its age, miles, trim, region and seller type, and is
 * refit from all listings seen so far each time it's used, so it keeps learning as the collector finds more. Pure.
 *
 * Method: ridge regression on the log of the asking price (each feature moves the price by a percentage, as car prices
 * do). Trims with at least 8 listings get their own term (so a well-priced Touring isn't judged against base models);
 * regions are the four US Census regions. Its error is measured honestly: 5-fold cross-validation, always on listings
 * it didn't learn from, reported as the median percentage error. It's used only when it has 40+ listings and that error
 * is at most 15%; otherwise the search's simpler yardstick is kept.
 */

export type Obs = { price: number; year: number | null; miles: number | null; trim: string | null; state: string | null; seller: "dealer" | "private" | null };

export type PriceModel = {
  n: number;
  /** Median absolute percentage error on listings it wasn't trained on (5-fold cross-validation). */
  errorPct: number;
  /** Trims with their own term. */
  trims: string[];
  coef: number[];
  features: string[];
  trainedAt: string;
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
  const X = obs.map((o) => row(o, trims, now));
  const y = obs.map((o) => Math.log(o.price));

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
  return {
    n: obs.length,
    errorPct: Math.round(median(errs) * 1000) / 10,
    trims,
    coef,
    features: ["base", "per year of age", "per 10,000 miles", ...trims.map((t) => `trim ${t}`), "Northeast", "Midwest", "West", "private seller"],
    trainedAt: now.toISOString(),
  };
}

/** The model's typical asking price for a car (null when it can't say: no year or miles). */
export function predictPrice(m: PriceModel, o: Omit<Obs, "price">, now = new Date()): number | null {
  if (o.year == null || o.miles == null) return null;
  return Math.round(Math.exp(dot(row({ ...o, price: 0 }, m.trims, now), m.coef)));
}

/** Whether the model is good enough to judge deals by. */
export const modelUsable = (m: PriceModel | null): m is PriceModel => !!m && m.n >= MIN_LISTINGS && m.errorPct <= MAX_ERROR_PCT;

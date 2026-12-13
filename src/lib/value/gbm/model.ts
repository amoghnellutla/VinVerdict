/**
 * The price model (plan step 5), evaluated in TypeScript: no ML server. A gradient-boosted tree model trained weekly by
 * tools/train_price.py (LightGBM, on the log of clean-labelled asking prices) and stored as plain numbers. This file
 * checks a model strictly (`readModel`: every array, index and number; a model that fails is never used), walks its
 * trees exactly as LightGBM does (missing values included), takes each car's price apart with TreeSHAP (each part is
 * what that fact moved the price, the parts add up exactly to the model's price) and gives the range that held 9 in
 * 10 of the cars it never saw (split conformal: measured, not assumed). Pure.
 *
 * Accuracy: the price is what cars like this ASK (listings, not sales); a car outside what it learned from (a year with
 * few listings, miles past its range) gets no number; the range and its tested hit rate are shown as measured.
 */

import { encode, FEATURES, FEATURES_VERSION, GROUP_OF, GROUPS, groupWords, type FeatureCar, type Group } from "./features";

/** One tree. Internal nodes 0..k-1; a child below 0 is leaf ~child (that is, -child - 1). */
export type Tree = {
  /** Split feature, threshold, children, default-left (1/0), missing type (0 none, 1 zero, 2 NaN), rows through it. */
  f: number[];
  t: number[];
  l: number[];
  r: number[];
  d: number[];
  m: number[];
  c: number[];
  /** Leaf values and the rows that ended in each. */
  v: number[];
  lc: number[];
};

export type GbmMetrics = {
  /** Listings it learned from, set aside to calibrate the range, and tested on (never seen in training). */
  train: number;
  cal: number;
  test: number;
  /** Median absolute % error on the test cars: this model, the ridge model, the generation's typical price. */
  errorPct: number;
  ridgePct: number | null;
  genPct: number | null;
  /** Share of the test cars whose asking price fell inside their range (the target is 0.9). */
  hit: number;
};

export type GbmModel = {
  v: 1;
  features: string[];
  featuresVersion: number;
  trainedAt: string;
  trees: Tree[];
  /** Half-width of the 90% range in log dollars (split conformal). */
  q90: number;
  metrics: GbmMetrics;
  /** What it learned from: listings per model year per model ("camry:2016"), and the 5th-95th percentile of miles. */
  coverage: { years: Record<string, number>; miles: [number, number] };
};

const MAX_TREES = 2_000;
const MAX_NODES = 255;
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const ints = (a: unknown, n: number, lo: number, hi: number) => Array.isArray(a) && a.length === n && a.every((x) => Number.isInteger(x) && x >= lo && x <= hi);
const nums = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every(isNum);

/** The model if every part of it is well formed and it was trained on today's features, else null. */
export function readModel(raw: unknown): GbmModel | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Partial<GbmModel>;
  if (m.v !== 1 || m.featuresVersion !== FEATURES_VERSION || !Array.isArray(m.features) || m.features.join() !== FEATURES.join()) return null;
  if (typeof m.trainedAt !== "string" || Number.isNaN(Date.parse(m.trainedAt))) return null;
  if (!isNum(m.q90) || m.q90 <= 0 || m.q90 > 2) return null;
  const k = m.metrics;
  if (!k || ![k.train, k.cal, k.test, k.errorPct, k.hit].every(isNum) || ![k.ridgePct, k.genPct].every((x) => x === null || isNum(x))) return null;
  const cov = m.coverage;
  if (!cov || typeof cov.years !== "object" || !Object.values(cov.years).every((x) => Number.isInteger(x)) || !nums(cov.miles, 2)) return null;
  if (!Array.isArray(m.trees) || !m.trees.length || m.trees.length > MAX_TREES) return null;
  const F = FEATURES.length;
  for (const t of m.trees) {
    if (!t || typeof t !== "object") return null;
    const n = Array.isArray(t.f) ? t.f.length : -1;
    if (n < 0 || n > MAX_NODES) return null;
    const leaves = n + 1;
    if (!ints(t.f, n, 0, F - 1) || !nums(t.t, n) || !ints(t.l, n, -leaves, n - 1) || !ints(t.r, n, -leaves, n - 1)) return null;
    if (!ints(t.d, n, 0, 1) || !ints(t.m, n, 0, 2) || !nums(t.c, n) || !nums(t.v, leaves) || !nums(t.lc, leaves)) return null;
    // Every child points down the tree (no loops): node i's internal children are after it.
    for (let i = 0; i < n; i++) if ((t.l[i] >= 0 && t.l[i] <= i) || (t.r[i] >= 0 && t.r[i] <= i)) return null;
  }
  return m as GbmModel;
}

/** LightGBM's numerical decision, missing values included: true = go left. */
function goLeft(t: Tree, i: number, x: number): boolean {
  let v = x;
  if (Number.isNaN(v) && t.m[i] !== 2) v = 0;
  if ((t.m[i] === 1 && Math.abs(v) <= 1e-35) || (t.m[i] === 2 && Number.isNaN(v))) return t.d[i] === 1;
  return v <= t.t[i];
}

function leafOf(t: Tree, x: number[]): number {
  if (!t.f.length) return 0;
  let i = 0;
  for (;;) {
    const next = goLeft(t, i, x[t.f[i]]) ? t.l[i] : t.r[i];
    if (next < 0) return ~next;
    i = next;
  }
}

/** The model's log price for these features. */
export function predictLog(m: GbmModel, x: number[]): number {
  let s = 0;
  for (const t of m.trees) s += t.v[leafOf(t, x)];
  return s;
}

/** The model's average log price over what it learned from (where the parts start). */
export function baseLog(m: GbmModel): number {
  let s = 0;
  for (const t of m.trees) {
    const total = t.lc.reduce((a, b) => a + b, 0);
    s += total > 0 ? t.v.reduce((a, v, i) => a + v * t.lc[i], 0) / total : t.v[0];
  }
  return s;
}

// TreeSHAP (Lundberg, Erion and Lee, "Consistent individualized feature attribution for tree ensembles", algorithm 2),
// path-dependent, with the rows through each node as the weights: the same numbers as LightGBM's pred_contrib.
type El = { f: number; z: number; o: number; w: number };

function extend(p: El[], depth: number, z: number, o: number, f: number) {
  p[depth] = { f, z, o, w: depth === 0 ? 1 : 0 };
  for (let i = depth - 1; i >= 0; i--) {
    p[i + 1].w += (o * p[i].w * (i + 1)) / (depth + 1);
    p[i].w = (z * p[i].w * (depth - i)) / (depth + 1);
  }
}

function unwind(p: El[], depth: number, at: number) {
  const { o, z } = p[at];
  let next = p[depth].w;
  for (let i = depth - 1; i >= 0; i--) {
    if (o !== 0) {
      const tmp = p[i].w;
      p[i].w = (next * (depth + 1)) / ((i + 1) * o);
      next = tmp - (p[i].w * z * (depth - i)) / (depth + 1);
    } else {
      p[i].w = (p[i].w * (depth + 1)) / (z * (depth - i));
    }
  }
  for (let i = at; i < depth; i++) {
    p[i].f = p[i + 1].f;
    p[i].z = p[i + 1].z;
    p[i].o = p[i + 1].o;
  }
}

function unwoundSum(p: El[], depth: number, at: number): number {
  const { o, z } = p[at];
  let next = p[depth].w;
  let total = 0;
  for (let i = depth - 1; i >= 0; i--) {
    if (o !== 0) {
      const tmp = (next * (depth + 1)) / ((i + 1) * o);
      total += tmp;
      next = p[i].w - tmp * z * ((depth - i) / (depth + 1));
    } else {
      total += p[i].w / z / ((depth - i) / (depth + 1));
    }
  }
  return total;
}

function shapNode(t: Tree, x: number[], phi: number[], node: number, depth: number, parent: El[], z: number, o: number, f: number) {
  const p = parent.slice(0, depth).map((e) => ({ ...e }));
  extend(p, depth, z, o, f);
  if (node < 0) {
    const value = t.v[~node];
    for (let i = 1; i <= depth; i++) {
      const w = unwoundSum(p, depth, i);
      phi[p[i].f] += w * (p[i].o - p[i].z) * value;
    }
    return;
  }
  const left = goLeft(t, node, x[t.f[node]]);
  const hot = left ? t.l[node] : t.r[node];
  const cold = left ? t.r[node] : t.l[node];
  const cover = (c: number) => (c < 0 ? t.lc[~c] : t.c[c]);
  const w = t.c[node];
  let inZ = 1;
  let inO = 1;
  let d = depth;
  let at = 0;
  while (at <= d && p[at].f !== t.f[node]) at++;
  if (at !== d + 1) {
    inZ = p[at].z;
    inO = p[at].o;
    unwind(p, d, at);
    d -= 1;
  }
  shapNode(t, x, phi, hot, d + 1, p, (cover(hot) / w) * inZ, inO, t.f[node]);
  shapNode(t, x, phi, cold, d + 1, p, (cover(cold) / w) * inZ, 0, t.f[node]);
}

/** Each feature's share of (log price − base log price); they add up to it exactly. */
export function shapLog(m: GbmModel, x: number[]): number[] {
  const phi = new Array<number>(m.features.length).fill(0);
  for (const t of m.trees) {
    if (!t.f.length) continue;
    shapNode(t, x, phi, 0, 0, [], 1, 1, -1);
  }
  return phi;
}

export type PricePart = { group: Group; words: string; usd: number };

export type GbmAnswer = {
  /** What cars like this ask, in dollars (rounded to $100), and the range that held 9 in 10 test cars. */
  price: number;
  low: number;
  high: number;
  /** Where the parts start: the model's typical car. */
  base: number;
  /** What each fact moved the price, biggest first; they add up to price − base (rounding aside). */
  parts: PricePart[];
  /** The miles a car like this would have at the asking price (null: no asking price, or it fits none in range). */
  asIfMiles: number | null;
  metrics: GbmMetrics;
  trainedAt: string;
};

const round100 = (n: number) => Math.round(n / 100) * 100;

/**
 * Why the model can't price this car, or null when it can: a car outside what it learned from gets no number (a
 * confident-looking price with nothing behind it is worse than none).
 */
export function outsideGbm(m: GbmModel, car: FeatureCar): string | null {
  if (car.year == null || car.miles == null) return "the car's year or miles isn't known";
  const fam = /honda/i.test(car.make ?? "") || /accord/i.test(car.model ?? "") ? "accord" : "camry";
  const near = [car.year - 1, car.year, car.year + 1].reduce((n, y) => n + (m.coverage.years[`${fam}:${y}`] ?? 0), 0);
  if (near < 8) return `it learned from only ${near} listing${near === 1 ? "" : "s"} of ${car.year - 1}–${car.year + 1} ${fam === "accord" ? "Accord" : "Camry"} Hybrids`;
  const [lo, hi] = m.coverage.miles;
  if (car.miles > hi * 1.1) return `this car's ${car.miles.toLocaleString("en-US")} miles is past what it learned from (95% had at most ${hi.toLocaleString("en-US")})`;
  if (car.miles < lo * 0.9) return `this car's ${car.miles.toLocaleString("en-US")} miles is under what it learned from (95% had at least ${lo.toLocaleString("en-US")})`;
  return null;
}

/**
 * The model's price for a car, its range, and the parts: each fact's share in log dollars turned into dollars with the
 * logarithmic mean of the price and the base, so the dollar parts keep their signs and add up exactly.
 */
export function priceCar(m: GbmModel, car: FeatureCar, asking: number | null = null): GbmAnswer | null {
  if (outsideGbm(m, car)) return null;
  const x = encode(car);
  const logP = predictLog(m, x);
  const b = baseLog(m);
  const price = Math.exp(logP);
  const base = Math.exp(b);
  const L = Math.abs(logP - b) < 1e-9 ? price : (price - base) / (logP - b);
  const phi = shapLog(m, x);
  const words = groupWords(car);
  const byGroup = new Map<Group, number>();
  phi.forEach((v, i) => byGroup.set(GROUP_OF[i], (byGroup.get(GROUP_OF[i]) ?? 0) + v * L));
  const parts = GROUPS.map((g) => ({ group: g, words: words[g], usd: Math.round(byGroup.get(g) ?? 0) }))
    .filter((p) => Math.abs(p.usd) >= 50)
    .sort((a, b2) => Math.abs(b2.usd) - Math.abs(a.usd));
  return {
    price: round100(price),
    low: round100(Math.exp(logP - m.q90)),
    high: round100(Math.exp(logP + m.q90)),
    base: round100(base),
    parts,
    asIfMiles: asking != null ? asIfMiles(m, car, asking) : null,
    metrics: m.metrics,
    trainedAt: m.trainedAt,
  };
}

/**
 * The miles at which the model would price this car at its asking price (miles only ever lower the price, a rule
 * the trainer enforces), to the nearest 5,000, within what it learned from; null when no miles in range fits.
 */
export function asIfMiles(m: GbmModel, car: FeatureCar, asking: number): number | null {
  const [lo, hi] = m.coverage.miles;
  const at = (miles: number) => Math.exp(predictLog(m, encode({ ...car, miles })));
  if (asking > at(lo) || asking < at(hi)) return null;
  let a = lo;
  let b = hi;
  for (let i = 0; i < 30; i++) {
    const mid = (a + b) / 2;
    if (at(mid) > asking) a = mid;
    else b = mid;
  }
  return Math.round((a + b) / 2 / 5_000) * 5_000;
}

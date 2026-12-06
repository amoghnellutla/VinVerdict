/**
 * Learning which listings turn out branded, from the owner's own web research (Amogh, 2026-12-06: "train ML models
 * with these listings"). Every researched VIN is a labelled example: a salvage, total-loss, theft, flood, brand or
 * damage record found online = 1, nothing found = 0 (a noisy 0: a search can miss a record, so the model learns
 * "found online", never "clean"). Pure.
 *
 * Two parts:
 * - dealerRecord: a dealer whose researched cars turned up records (2 or more) is named on its other cars.
 * - trainTitleModel: a small L2 logistic regression on the listing's own facts (how far under typical, Carfax's
 *   clean-title flag, seller type, source, days listed, miles a year, model-year age). It's used only when it has at
 *   least 40 examples with 6 or more of each label and its leave-one-out Brier score beats always guessing the base
 *   rate by 10%; otherwise it says it's still learning. It never clears a car: it can only raise a question.
 */

export type Labelled = { vin: string; verdict: "problem" | "damage" | "none"; listing: Record<string, unknown> | null };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" ? v : null);
const dealerKey = (name: string | null) => (name ?? "").toLowerCase().replace(/\b(llc|inc|corp|co|ltd)\b/g, "").replace(/[^a-z0-9]/g, "");

/** Per dealer: researched cars and how many had a record online. */
export function dealerRecord(rows: Labelled[]): Map<string, { researched: number; records: number }> {
  const out = new Map<string, { researched: number; records: number }>();
  for (const r of rows) {
    const k = dealerKey(str(r.listing?.dealer));
    if (k.length < 3 || r.listing?.seller === "private") continue;
    const x = out.get(k) ?? { researched: 0, records: 0 };
    x.researched++;
    if (r.verdict !== "none") x.records++;
    out.set(k, x);
  }
  return out;
}

/** The dealer warning for a car, when that dealer has 2 or more researched cars with records. */
export function dealerWarning(dealer: string | null | undefined, record: Map<string, { researched: number; records: number }>): string | null {
  const x = record.get(dealerKey(dealer ?? null));
  return x && x.records >= 2 ? `This dealer's researched cars: ${x.records} of ${x.researched} had a salvage, total-loss, theft or damage record online. Check this car's title before anything else` : null;
}

export const FEATURES = ["under", "noCarfaxClean", "private", "aggregator", "daysListed", "perYear", "age"] as const;

/** A listing's model inputs (null when the facts the model needs are missing). */
export function featuresOf(l: Record<string, unknown> | null, now = new Date()): number[] | null {
  if (!l) return null;
  const under = num(l.under);
  const year = num(l.year);
  if (under == null || year == null) return null;
  const source = str(l.source) ?? "";
  return [
    Math.max(-0.5, Math.min(0.6, under)),
    l.cleanTitle === true ? 0 : 1,
    l.seller === "private" ? 1 : 0,
    source === "dealer" || source === "private seller" ? 0 : 1,
    Math.min(365, num(l.daysListed) ?? 30) / 100,
    Math.min(60_000, num(l.perYear) ?? 12_000) / 10_000,
    Math.max(0, now.getUTCFullYear() - year),
  ];
}

export type TitleModel = { n: number; positives: number; weights: number[]; bias: number; mean: number[]; sd: number[]; brier: number; baseBrier: number };

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

function fit(X: number[][], y: number[], lambda = 1, iters = 400, rate = 0.3): { w: number[]; b: number } {
  const d = X[0].length;
  const w = new Array(d).fill(0);
  let b = 0;
  for (let it = 0; it < iters; it++) {
    const gw = new Array(d).fill(0);
    let gb = 0;
    for (let i = 0; i < X.length; i++) {
      const e = sigmoid(X[i].reduce((s, x, j) => s + x * w[j], b)) - y[i];
      for (let j = 0; j < d; j++) gw[j] += e * X[i][j];
      gb += e;
    }
    for (let j = 0; j < d; j++) w[j] -= rate * (gw[j] / X.length + (lambda * w[j]) / X.length);
    b -= rate * (gb / X.length);
  }
  return { w, b };
}

/** Trained when the data can support it (see the file note); null otherwise. */
export function trainTitleModel(rows: Labelled[], now = new Date()): TitleModel | null {
  const data = rows.flatMap((r) => {
    const x = featuresOf(r.listing, now);
    return x ? [{ x, y: r.verdict === "none" ? 0 : 1 }] : [];
  });
  const positives = data.filter((d) => d.y === 1).length;
  if (data.length < 40 || positives < 6 || data.length - positives < 6) return null;
  const d = FEATURES.length;
  const mean = Array.from({ length: d }, (_, j) => data.reduce((s, r) => s + r.x[j], 0) / data.length);
  // A feature that doesn't vary (its spread is 0, or a rounding error like 1e-15) is divided by 1, not blown up.
  const sd = Array.from({ length: d }, (_, j) => {
    const v = Math.sqrt(data.reduce((s, r) => s + (r.x[j] - mean[j]) ** 2, 0) / data.length);
    return v > 1e-9 ? v : 1;
  });
  const X = data.map((r) => r.x.map((v, j) => (v - mean[j]) / sd[j]));
  const y = data.map((r) => r.y);
  // 5-fold cross-validation: each example predicted by a model that never saw it.
  let brier = 0;
  for (let fold = 0; fold < 5; fold++) {
    const train = X.map((_, i) => i).filter((i) => i % 5 !== fold);
    const m = fit(train.map((i) => X[i]), train.map((i) => y[i]), 1, 200);
    for (let i = fold; i < X.length; i += 5) brier += (sigmoid(X[i].reduce((s, x, j) => s + x * m.w[j], m.b)) - y[i]) ** 2;
  }
  brier /= X.length;
  const rate = positives / data.length;
  const baseBrier = rate * (1 - rate);
  if (brier > baseBrier * 0.9) return null;
  const m = fit(X, y);
  return { n: data.length, positives, weights: m.w, bias: m.b, mean, sd, brier, baseBrier };
}

/** The model's chance that a search would find a record for this listing (null without a model or the facts). */
export function titleRiskScore(model: TitleModel | null, listing: Record<string, unknown> | null, now = new Date()): number | null {
  if (!model) return null;
  const x = featuresOf(listing, now);
  if (!x) return null;
  return sigmoid(x.reduce((s, v, j) => s + ((v - model.mean[j]) / model.sd[j]) * model.weights[j], model.bias));
}

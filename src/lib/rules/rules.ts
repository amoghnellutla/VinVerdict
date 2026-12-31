/**
 * The buyer's own rules (Amogh, 2026-12-10: "good deal for a clean-title, no-accident buyer under $15k?" got only
 * "fair price"). Kept in the owner's account settings and checked on every car: each rule is met, not met, or not
 * known yet, with where that came from. The AI analyst and its fact-checker (step 4) both use `fitCheck`, so a car
 * that breaks a rule can never be called a strong candidate. Pure.
 *
 * Accuracy rules (CLAUDE.md): listing feeds only add bad news. A feed's or an ad's "no accidents" never meets the
 * no-accident rule; only a history report read on the page does. A clean title is met by a history report, or by
 * the ad saying so (named as the ad's word).
 */
import { termsTotals, type PriceTerms } from "../listing/parse";

/** A price limit for some model years of one car (to: null = and newer), in place of the main one. */
export type PriceLimit = { from: number; to: number | null; max: number };

export type ModelRule = {
  make: string;
  model: string;
  hybrid: boolean;
  minYear: number;
  prefer: [number, number][];
  /** Price limits by model year (Amogh 2026-12-10: a 2021+ Camry Hybrid up to $20,000, a 2015-2017 up to $15,000). */
  limits?: PriceLimit[];
};

export type BuyerRules = {
  /** Most to pay, as the asking price before fees (null = no limit). */
  maxAsking: number | null;
  cleanTitle: boolean;
  noAccidents: boolean;
  /** The cars he'd buy (empty = any). */
  models: ModelRule[];
  /** A preference, not a rule: a tie-breaker. */
  preferColor: string | null;
};

/** His mission (memory: car-mission), the rules an owner starts with until they're changed in Settings. */
export const DEFAULT_RULES: BuyerRules = {
  maxAsking: 15_000,
  cleanTitle: true,
  noAccidents: true,
  models: [
    // Amogh 2026-12-10: 2021+ up to $20,000 (still only the best deals) and 2021-2024 preferred in that generation;
    // 2015-2017 up to $15,000 (the ones around $10,000 were mostly salvage or hidden accidents).
    { make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, prefer: [[2015, 2017], [2021, 2024]], limits: [{ from: 2015, to: 2017, max: 15_000 }, { from: 2021, to: null, max: 20_000 }] },
    { make: "Honda", model: "Accord", hybrid: true, minYear: 2014, prefer: [] },
  ],
  preferColor: "black",
};

const WORD = /^[A-Za-z0-9 .&'-]{1,30}$/;
const yearOk = (y: unknown): y is number => typeof y === "number" && Number.isInteger(y) && y >= 1990 && y <= 2100;

/** Rules as they come back from the browser or the account: checked field by field; null when unusable. */
export function parseRules(raw: unknown): BuyerRules | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const max = r.maxAsking == null ? null : Number(r.maxAsking);
  if (max != null && !(Number.isFinite(max) && max >= 500 && max <= 500_000)) return null;
  const models: ModelRule[] = [];
  for (const m of Array.isArray(r.models) ? r.models.slice(0, 8) : []) {
    if (!m || typeof m !== "object") return null;
    const x = m as Record<string, unknown>;
    if (typeof x.make !== "string" || !WORD.test(x.make.trim()) || typeof x.model !== "string" || !WORD.test(x.model.trim()) || !yearOk(x.minYear)) return null;
    const prefer: [number, number][] = [];
    for (const p of Array.isArray(x.prefer) ? x.prefer.slice(0, 6) : []) {
      if (!Array.isArray(p) || !yearOk(p[0]) || !yearOk(p[1]) || p[0] > p[1]) return null;
      prefer.push([p[0], p[1]]);
    }
    const limits: PriceLimit[] = [];
    for (const l of Array.isArray(x.limits) ? x.limits.slice(0, 6) : []) {
      if (!l || typeof l !== "object") return null;
      const y = l as Record<string, unknown>;
      const max = Number(y.max);
      if (!yearOk(y.from) || !(y.to == null || (yearOk(y.to) && y.to >= y.from)) || !(Number.isFinite(max) && max >= 500 && max <= 500_000)) return null;
      limits.push({ from: y.from, to: y.to == null ? null : (y.to as number), max: Math.round(max) });
    }
    models.push({ make: x.make.trim(), model: x.model.trim(), hybrid: x.hybrid === true, minYear: x.minYear, prefer, ...(limits.length ? { limits } : {}) });
  }
  const color = typeof r.preferColor === "string" && WORD.test(r.preferColor.trim()) ? r.preferColor.trim().toLowerCase() : null;
  return { maxAsking: max == null ? null : Math.round(max), cleanTitle: r.cleanTitle === true, noAccidents: r.noAccidents === true, models, preferColor: color };
}

/** "2015–2017, 2021–2022" → [[2015, 2017], [2021, 2022]]; a lone year counts as itself. Null when it can't be read. */
export function parseYearRanges(text: string): [number, number][] | null {
  const out: [number, number][] = [];
  for (const part of text.split(/[,;]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^(\d{4})(?:\s*(?:-|–|to)\s*(\d{4}))?$/.exec(part);
    if (!m) return null;
    const a = Number(m[1]), b = Number(m[2] ?? m[1]);
    if (!yearOk(a) || !yearOk(b) || a > b) return null;
    out.push([a, b]);
  }
  return out;
}

export const yearRangesText = (r: [number, number][]) => r.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");

const yearsOf = (l: Pick<PriceLimit, "from" | "to">) => (l.to == null ? `${l.from}+` : l.from === l.to ? `${l.from}` : `${l.from}–${l.to}`);

/** "2015–2017: $15,000; 2021+: $20,000". */
export const priceLimitsText = (l: PriceLimit[]) => l.map((x) => `${yearsOf(x)}: ${usd(x.max)}`).join("; ");

/** "2015–2017: $15,000; 2021+: $20k" → limits; null when it can't be read. Overlapping years aren't allowed. */
export function parsePriceLimits(text: string): PriceLimit[] | null {
  const out: PriceLimit[] = [];
  for (const part of text.split(/[;\n]+/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d{4})\s*(?:(?:-|–|to)\s*(\d{4})|(\+|and (?:newer|up)))?\s*[:=]?\s*(?:up to|under|max)?\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k)?$/i.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = m[3] ? null : Number(m[2] ?? m[1]);
    const max = Math.round(Number(m[4].replace(/,/g, "")) * (m[5] ? 1_000 : 1));
    if (!yearOk(from) || (to != null && (!yearOk(to) || to < from)) || !(max >= 500 && max <= 500_000)) return null;
    out.push({ from, to, max });
  }
  const sorted = [...out].sort((a, b) => a.from - b.from);
  for (let i = 1; i < sorted.length; i++) if (sorted[i - 1].to == null || sorted[i - 1].to! >= sorted[i].from) return null;
  return sorted;
}

/** The car's own price limit: its model's limit for its model year, else the main one. */
export function maxAskingFor(rules: BuyerRules, car: { make: string | null; model: string | null; year: number | null }): { max: number | null; limit: PriceLimit | null; model: ModelRule | null } {
  const m = rules.models.find((x) => norm(x.make) === norm(car.make) && norm(x.model) === norm(car.model)) ?? null;
  const limit = car.year != null ? (m?.limits ?? []).find((l) => car.year! >= l.from && (l.to == null || car.year! <= l.to)) ?? null : null;
  return { max: limit ? limit.max : rules.maxAsking, limit, model: m };
}

/** What's known about the car, with where each fact came from. */
export type FitCar = {
  year: number | null;
  make: string | null;
  model: string | null;
  hybrid: boolean | null;
  price: number | null;
  /** The dealer's own fee on top of the price (doc/processing), counted in the price rule: what you'd pay. */
  fee?: number | null;
  /** When the price is conditional (a balance after a required down payment, required products): the ad's total before
   * tax and registration, and the seller-reported one when the seller removed a required charge. */
  terms?: { total: number; revised: number | null } | null;
  /** What the ad leaves open that could still be added to the price ("its dealer fees"): a figure under the cap isn't a pass then. */
  open?: string | null;
  color: string | null;
  title: { status: "clean" | "branded" | "unknown"; from: string | null };
  /** orDamage: the ad says "accident or damage", so which it was isn't known. */
  accident: { status: "none" | "reported" | "unknown"; from: string | null; adSaysNone?: boolean; orDamage?: boolean };
};

export type FitStatus = "met" | "unmet" | "unknown";
export type FitItem = { id: "price" | "title" | "accidents" | "model"; rule: string; status: FitStatus; detail: string };
export type Fit = {
  items: FitItem[];
  /** met: every rule is met; unmet: at least one isn't; unknown: none broken, some not known yet. */
  overall: FitStatus;
  /** Preferences this car matches (tie-breakers, never rules). */
  pluses: string[];
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const norm = (s: string | null) => (s ?? "").toLowerCase().replace(/\bhybrid\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();

export function fitCheck(rules: BuyerRules, car: FitCar): Fit {
  const items: FitItem[] = [];
  const { max, limit, model } = maxAskingFor(rules, car);
  if (max != null) {
    const rule = `Asking ${usd(max)} or less${limit && model ? ` for a ${yearsOf(limit)} ${model.model}` : ""}`;
    // The same price the report shows everywhere: the dealer's fee is part of it (one price, every surface).
    const fee = car.fee ?? 0;
    const total = car.price == null ? null : car.price + fee;
    const asking = total == null ? "" : fee > 0 ? `Asking ${usd(total)} with the ${usd(fee)} dealer fee` : `Asking ${usd(total)}`;
    // A conditional price: broken only when even the lowest total (the ad's or the seller-reported one) is over.
    const t = total == null ? car.terms ?? null : null;
    const least = t ? Math.min(t.total, t.revised ?? t.total) : null;
    items.push(
      total == null && t && least! > max
        ? { id: "price", rule, status: "unmet", detail: `${usd(least!)} before tax and registration by ${t.revised != null && t.revised < t.total ? "the seller's word" : "the ad's own numbers"}, ${usd(least! - max)} over` }
      : total == null && t
        ? { id: "price", rule, status: "unknown", detail: `The ad's price depends on its conditions: ${usd(t.total)} before tax and registration by the ad${t.revised != null ? `, ${usd(t.revised)} by the seller's word` : ""}` }
      : total == null
        ? { id: "price", rule, status: "unknown", detail: "The ad's price isn't known" }
        : total <= max && car.open
          ? { id: "price", rule, status: "unknown", detail: `${asking}, but it could still go up: ${car.open}` }
        : total <= max
          ? { id: "price", rule, status: "met", detail: asking }
          : { id: "price", rule, status: "unmet", detail: `${asking}, ${usd(total - max)} over` },
    );
  }
  if (rules.cleanTitle) {
    // Only the ad's word isn't a record, as with accidents: the same answer by hand and in a deep check (2026-12-26).
    const adOnly = car.title.status === "clean" && /\bthe ad\b/.test(car.title.from ?? "");
    const t: FitCar["title"] = adOnly ? { status: "unknown", from: null } : car.title;
    items.push({
      id: "title", rule: "Clean title",
      status: t.status === "clean" ? "met" : t.status === "branded" ? "unmet" : "unknown",
      detail: t.status === "clean" ? `Clean title (${t.from ?? "on record"})` : t.status === "branded" ? `Branded title (${t.from ?? "on record"})` : adOnly ? "The ad says clean; not on record yet" : "No title status on record yet: ask for a history report",
    });
  }
  if (rules.noAccidents) {
    const a = car.accident;
    items.push({
      id: "accidents", rule: "No accidents",
      status: a.status === "none" ? "met" : a.status === "reported" ? "unmet" : "unknown",
      detail: a.status === "none" ? `No accidents (${a.from ?? "history report"})`
        : a.status === "reported" ? `${a.orDamage ? "Accident or damage reported" : "Accident reported"} (${a.from ?? "on record"})`
          : a.adSaysNone ? "The ad says no accidents, but no history report confirms it yet" : "Not known yet: read a history report (Carfax or AutoCheck)",
    });
  }
  const pluses: string[] = [];
  if (rules.models.length) {
    const want = rules.models.map((m) => `${m.model}${m.hybrid ? " Hybrid" : ""} ${m.minYear}+`).join(" or ");
    const same = rules.models.filter((m) => norm(m.make) === norm(car.make) && norm(m.model) === norm(car.model));
    if (!car.make || !car.model) items.push({ id: "model", rule: want, status: "unknown", detail: "The make or model isn't known" });
    else if (!same.length) items.push({ id: "model", rule: want, status: "unmet", detail: `It's a ${car.make} ${car.model}` });
    else {
      const name = (m: ModelRule) => `${m.model}${m.hybrid ? " Hybrid" : ""}`;
      const fits = same.filter((m) => car.year != null && car.year >= m.minYear && (!m.hybrid || car.hybrid === true));
      if (fits.length) {
        items.push({ id: "model", rule: want, status: "met", detail: `${car.year} ${name(fits[0])}` });
        const pref = fits.find((m) => m.prefer.some(([a, b]) => car.year! >= a && car.year! <= b));
        if (pref) pluses.push(`A preferred year (${yearRangesText(pref.prefer)})`);
      } else if (car.year == null) items.push({ id: "model", rule: want, status: "unknown", detail: "The model year isn't known" });
      else if (same.some((m) => car.year! < m.minYear)) items.push({ id: "model", rule: want, status: "unmet", detail: `${car.year} is older than ${same.map((m) => `${name(m)} ${m.minYear}+`).join(" or ")}` });
      else if (car.hybrid === false) items.push({ id: "model", rule: want, status: "unmet", detail: `This ${car.model} isn't a hybrid` });
      else items.push({ id: "model", rule: want, status: "unknown", detail: "Not confirmed to be a hybrid yet" });
    }
  }
  if (rules.preferColor && car.color && car.color.toLowerCase().includes(rules.preferColor)) pluses.push(`${car.color[0].toUpperCase()}${car.color.slice(1)} (your preferred color)`);
  const overall: FitStatus = items.some((i) => i.status === "unmet") ? "unmet" : items.some((i) => i.status === "unknown") ? "unknown" : "met";
  return { items, overall, pluses };
}

/**
 * Conditions a question states, added to the rules for that answer: "under $15k", "max 15,000", "clean title",
 * "no accidents". Only what's said; nothing guessed.
 */
export function rulesFromQuestion(q: string, base: BuyerRules): BuyerRules {
  const r = { ...base };
  // "They won't go under 9,995" is the seller's floor, not his budget.
  const money = /(?<!\b(?:go|come|drop|sell|take|budge|move|lower|anything)(?: it| any)? )(?:under|below|less than|at most|max(?:imum)?|no more than|up to|budget(?: of)?|≤)\s*\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|K|thousand)?/.exec(q);
  if (money) {
    const n = Number(money[1].replace(/,/g, "")) * (money[2] ? 1_000 : 1);
    if (n >= 500 && n <= 500_000) {
      r.maxAsking = Math.round(n);
      r.models = r.models.map((m) => ({ ...m, limits: [] }));
    }
  }
  if (/\bclean[- ]title\b/i.test(q)) r.cleanTitle = true;
  if (/\bno[- ]accidents?\b|\baccident[- ]free\b|\bnever (?:been )?(?:in an )?accident/i.test(q)) r.noAccidents = true;
  return r;
}

const BRANDED_AD = ["salvage", "rebuilt", "flood", "lemon", "branded"];

/**
 * The page's facts as `fitCheck` reads them: the history report read on the page first, then the seller's own
 * answers, the listing feed (bad news only) and the ad.
 */
export function fitFacts(f: {
  year: number | null; make: string | null; model: string | null; hybrid: boolean | null; price: number | null; fee?: number | null; color: string | null;
  /** The ad's conditional price terms (listing/parse.ts), used only when there's no plain price. */
  terms?: PriceTerms | null;
  /** A charge the ad leaves open (an unstated dealer fee, a product of unknown status), in words. */
  open?: string | null;
  adTitle: string; adAccident: "none" | "reported" | "unknown";
  /** The ad says "accident or damage reported". */
  adAccidentOrDamage?: boolean;
  report: { damage: string; title: string };
  sellerSaysAccident: boolean | null;
  feed: { name: string; accidentCount: number | null } | null;
}): FitCar {
  const title: FitCar["title"] =
    f.report.title === "branded" ? { status: "branded", from: "your history report" }
      : BRANDED_AD.includes(f.adTitle) ? { status: "branded", from: "the ad" }
        : f.report.title === "clean" ? { status: "clean", from: "your history report" }
          : f.adTitle === "clean" ? { status: "clean", from: "the ad says so" }
            : { status: "unknown", from: null };
  const hurt = ["minor", "moderate", "severe"].includes(f.report.damage);
  const accident: FitCar["accident"] =
    hurt ? { status: "reported", from: "your history report" }
      : f.feed?.accidentCount ? { status: "reported", from: `${f.feed.name} listing data: ${f.feed.accidentCount} reported` }
        : f.adAccident === "reported" ? { status: "reported", from: "the ad", ...(f.adAccidentOrDamage ? { orDamage: true } : {}) }
          : f.sellerSaysAccident === true ? { status: "reported", from: "the seller's answer" }
            : f.report.damage === "none" ? { status: "none", from: "your history report" }
              : { status: "unknown", from: null, adSaysNone: f.adAccident === "none" };
  const terms = f.terms ? termsTotals(f.terms) : null;
  return { year: f.year, make: f.make, model: f.model, hybrid: f.hybrid, price: f.price, fee: f.fee ?? null, color: f.color, title, accident, ...(terms ? { terms: { total: terms.total, revised: terms.revised } } : {}), ...(f.open ? { open: f.open } : {}) };
}

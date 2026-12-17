/**
 * One price ledger across the documents of a deal (master brief §3B, VV-078): the ad's own arithmetic
 * (lib/listing/parse `PriceTerms`), a later seller quote (a product they say was removed), and the actual paperwork
 * (a buyer's order read by `parseDealSheet`). Each line keeps its document, date, amount in cents, whether it's
 * charged and required, what superseded it, and how sure the reading is. Every document gives its own scenario, so
 * the ad's figure, the seller's and the paper's stay apart.
 *
 * Rules: an amount nobody gave (tax and registration "extra") stays unknown, never guessed; a product on the paper
 * that no earlier document called required is charged but labeled "ask whether it's required"; a difference between
 * scenarios is "lower" or "higher", never "saved" (the seller's word isn't money in hand). Pure.
 */

import type { PriceTerms } from "@/lib/listing/parse";
import type { DealSheet, LineKind } from "./parse";

export type DocKind = "ad" | "seller" | "paperwork";
export type LedgerDoc = { id: string; kind: DocKind; label: string; date: string | null };
/** Where a line counts: the subtotal before tax (vehicle, fees, delivery, products, other, less discounts) or apart from it. */
export type Bucket = "vehicle" | "fee" | "delivery" | "product" | "other" | "discount" | "tax" | "registration" | "financing" | "deposit" | "tradeIn";
export type Requirement = "required" | "included" | "optional" | "unclear" | "removed" | "declined";
export type Confidence = "stated" | "seller" | "read" | "unknown";

export type LedgerLine = {
  id: string;
  doc: string;
  date: string | null;
  label: string;
  bucket: Bucket;
  /** Cents; null when no document gives the amount. */
  cents: number | null;
  /** In this document's total (a product the ad calls optional, or in the price already, isn't). */
  charged: boolean;
  requirement: Requirement;
  /** The line (or, for a line left off a complete paper, the document) that replaced it. */
  supersededBy: string | null;
  confidence: Confidence;
  note?: string;
};

export type Scenario = {
  doc: string;
  kind: DocKind;
  label: string;
  date: string | null;
  /** Vehicle, fees, delivery, charged products and other charges, less discounts; null when a charged amount is unknown. */
  beforeTax: number | null;
  taxes: number | null;
  registration: number | null;
  /** Products offered but not charged (optional, or not yet known to be required). */
  optional: number;
  financing: number | null;
  deposit: number | null;
  tradeIn: number | null;
  /** Requirements and amounts still to settle, in words. */
  unresolved: string[];
  /** This scenario's subtotal less the previous one's (cents), or null. */
  vsPrevious: number | null;
};

export type Ledger = { docs: LedgerDoc[]; lines: LedgerLine[]; scenarios: Scenario[] };

const c = (dollars: number) => Math.round(dollars * 100);
export const usdCents = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const SUBTOTAL: Bucket[] = ["vehicle", "fee", "delivery", "product", "other"];

const live = (l: Ledger) => l.lines.filter((x) => x.supersededBy == null);
const sum = (xs: LedgerLine[]) => (xs.some((x) => x.cents == null) ? null : xs.reduce((s, x) => s + (x.cents ?? 0), 0));

/** The scenario the ledger's current lines give, for the latest document. */
function scenarioOf(l: Ledger, doc: LedgerDoc): Scenario {
  const now = live(l);
  const charged = now.filter((x) => x.charged && SUBTOTAL.includes(x.bucket));
  const discounts = now.filter((x) => x.bucket === "discount" && x.charged);
  const add = sum(charged);
  const less = sum(discounts) ?? 0;
  const of = (b: Bucket) => {
    const xs = now.filter((x) => x.bucket === b && x.charged);
    return xs.length ? sum(xs) : null;
  };
  const unresolved: string[] = [];
  for (const x of now) {
    if (x.bucket !== "product") continue;
    const amt = x.cents != null ? `${usdCents(x.cents)} ` : "";
    if (x.requirement === "unclear" && x.charged) unresolved.push(`Ask whether the ${amt}${x.label} is required: it's charged on the ${docName(l, x.doc)}, and no earlier document said it was.`);
    else if (x.requirement === "unclear") unresolved.push(`Ask whether the ${amt}${x.label} is required, and whether it's in the price.`);
    else if (x.requirement === "removed" && x.confidence === "seller") unresolved.push(`The ${amt}${x.label}'s removal is seller-reported: get it in writing.`);
  }
  for (const x of now) if (x.bucket === "other" && x.charged) unresolved.push(`Ask what "${x.label}" is${x.cents != null ? ` (${usdCents(x.cents)})` : ""}.`);
  const prev = l.scenarios[l.scenarios.length - 1];
  const beforeTax = add == null ? null : add - less;
  return {
    doc: doc.id,
    kind: doc.kind,
    label: doc.label,
    date: doc.date,
    beforeTax,
    taxes: of("tax"),
    registration: of("registration"),
    optional: now.filter((x) => x.bucket === "product" && !x.charged && (x.requirement === "optional" || x.requirement === "unclear")).reduce((s, x) => s + (x.cents ?? 0), 0),
    financing: of("financing"),
    deposit: of("deposit"),
    tradeIn: of("tradeIn"),
    unresolved,
    vsPrevious: prev?.beforeTax != null && beforeTax != null ? beforeTax - prev.beforeTax : null,
  };
}

const docName = (l: Ledger, id: string) => {
  const d = l.docs.find((x) => x.id === id);
  return d?.kind === "paperwork" ? "paperwork" : d?.kind === "seller" ? "seller's quote" : "ad";
};

function withDoc(l: Ledger, doc: LedgerDoc, lines: LedgerLine[], supersede: Map<string, string>): Ledger {
  const next: Ledger = {
    docs: [...l.docs, doc],
    lines: [...l.lines.map((x) => (supersede.has(x.id) && x.supersededBy == null ? { ...x, supersededBy: supersede.get(x.id)! } : x)), ...lines],
    scenarios: l.scenarios,
  };
  return { ...next, scenarios: [...l.scenarios, scenarioOf(next, doc)] };
}

/** The ad's own lines: the advertised price, a required down payment that's part of the price, the fee and each product. */
export function adLedger(t: PriceTerms, o: { label?: string; date?: string | null } = {}): Ledger {
  const doc: LedgerDoc = { id: "ad", kind: "ad", label: o.label ?? "The ad", date: o.date ?? null };
  const at = (n: number, x: Omit<LedgerLine, "id" | "doc" | "date" | "supersededBy">): LedgerLine => ({ id: `ad-${n}`, doc: doc.id, date: doc.date, supersededBy: null, ...x });
  const lines: LedgerLine[] = [];
  lines.push(at(lines.length, { label: t.down != null ? "Advertised price (the balance after the required down payment)" : "Advertised price", bucket: "vehicle", cents: c(t.advertised), charged: true, requirement: "required", confidence: "stated" }));
  if (t.down != null) lines.push(at(lines.length, { label: "Required down payment (part of the car's price)", bucket: "vehicle", cents: c(t.down), charged: true, requirement: "required", confidence: "stated" }));
  if (t.fee != null) lines.push(at(lines.length, { label: "Documentation fee", bucket: "fee", cents: c(t.fee), charged: true, requirement: "required", confidence: "stated" }));
  for (const a of t.addons) {
    lines.push(at(lines.length, { label: a.label, bucket: "product", cents: c(a.amount), charged: a.status === "required", requirement: a.status, confidence: "stated", ...(a.status === "included" ? { note: "In the advertised price." } : {}) }));
  }
  // Every purchase pays them; the ad gives no amount, so they stay unknown.
  lines.push(at(lines.length, { label: "Sales tax", bucket: "tax", cents: null, charged: true, requirement: "required", confidence: "unknown", note: "Not given in the ad." }));
  lines.push(at(lines.length, { label: "Title and registration", bucket: "registration", cents: null, charged: true, requirement: "required", confidence: "unknown", note: "Not given in the ad." }));
  return withDoc({ docs: [], lines: [], scenarios: [] }, doc, lines, new Map());
}

/** A seller's quote that removes required products (amounts in dollars, as `PriceTerms.removed`): seller-reported. */
export function addSellerQuote(l: Ledger, removed: number[], o: { label?: string; date?: string | null } = {}): Ledger {
  const n = l.docs.filter((d) => d.kind === "seller").length + 1;
  const doc: LedgerDoc = { id: `seller-${n}`, kind: "seller", label: o.label ?? "The seller's quote", date: o.date ?? null };
  const lines: LedgerLine[] = [];
  const supersede = new Map<string, string>();
  for (const x of live(l)) {
    if (x.bucket !== "product" || x.requirement !== "required" || x.cents == null || !removed.some((r) => c(r) === x.cents)) continue;
    const id = `${doc.id}-${lines.length}`;
    lines.push({ id, doc: doc.id, date: doc.date, label: x.label, bucket: "product", cents: x.cents, charged: false, requirement: "removed", supersededBy: null, confidence: "seller", note: "The seller says it was removed." });
    supersede.set(x.id, id);
  }
  return lines.length ? withDoc(l, doc, lines, supersede) : l;
}

const BUCKET: Partial<Record<LineKind, Bucket>> = {
  price: "vehicle", docFee: "fee", dealerFee: "fee", addOn: "product", loanProduct: "product", other: "other",
  discount: "discount", rebate: "discount", tax: "tax", stateFee: "registration", downPayment: "deposit",
  tradeIn: "tradeIn", payoff: "tradeIn", negativeEquity: "tradeIn", amountFinanced: "financing",
};

/**
 * The actual paperwork. A paper with a vehicle price is read as the whole deal: earlier lines it doesn't carry are
 * superseded by it. A paper without one (a quote for one product) only adds and replaces what it lists.
 */
export function addPaperwork(l: Ledger, sheet: DealSheet, o: { label?: string; date?: string | null } = {}): Ledger {
  const n = l.docs.filter((d) => d.kind === "paperwork").length + 1;
  const doc: LedgerDoc = { id: `paper-${n}`, kind: "paperwork", label: o.label ?? "The paperwork", date: o.date ?? null };
  const supersede = new Map<string, string>();
  const lines: LedgerLine[] = [];
  const before = live(l);
  const taken = new Set<string>();
  for (const d of sheet.lines) {
    if (d.fromAi || d.amount === 0) continue;
    let bucket = BUCKET[d.kind];
    if (!bucket) continue;
    if (bucket === "fee" && /\b(?:delivery|destination|freight|shipping)\b/i.test(d.label)) bucket = "delivery";
    const id = `${doc.id}-${lines.length}`;
    const cents = c(Math.abs(d.amount)) * (d.kind === "payoff" || d.kind === "negativeEquity" ? -1 : 1);
    const line: LedgerLine = { id, doc: doc.id, date: doc.date, label: d.label, bucket, cents, charged: !d.declined, requirement: d.declined ? "declined" : "required", supersededBy: null, confidence: "read" };
    if (bucket === "product") {
      // The same product (same amount) from an earlier document keeps its requirement; a new one is asked about.
      const was = before.find((x) => x.bucket === "product" && !taken.has(x.id) && x.cents === cents);
      if (was) {
        taken.add(was.id);
        supersede.set(was.id, id);
        line.requirement = d.declined ? "declined" : was.requirement === "removed" ? "unclear" : was.requirement === "optional" ? "optional" : was.requirement === "required" ? "required" : "unclear";
        if (was.requirement === "removed" && !d.declined) line.note = "The seller said it was removed; it's on the paperwork.";
      } else if (!d.declined) {
        line.requirement = "unclear";
        line.note = "Not in the ad or the seller's quote.";
      }
    } else if (bucket === "other") {
      line.requirement = "unclear";
    }
    lines.push(line);
  }
  const has = (b: Bucket) => lines.some((x) => x.bucket === b);
  const whole = has("vehicle");
  for (const x of before) {
    if (supersede.has(x.id)) continue;
    // The paper's own figure replaces the earlier ones of the same kind (the same amount first); a whole paper
    // replaces what it leaves out, except tax and registration, which stay unknown until a paper gives them.
    const same = x.bucket === "product" ? undefined : lines.find((y) => y.bucket === x.bucket && y.cents === x.cents) ?? lines.find((y) => y.bucket === x.bucket);
    if (same) supersede.set(x.id, same.id);
    else if (whole && x.bucket !== "tax" && x.bucket !== "registration") supersede.set(x.id, doc.id);
  }
  return lines.length ? withDoc(l, doc, lines, supersede) : l;
}

/** The ad, then the seller's removal (when there is one), then the paperwork (when read). */
export function dealLedger(t: PriceTerms, paper: DealSheet | null, o: { paperLabel?: string; paperDate?: string | null } = {}): Ledger {
  let l = adLedger(t);
  if (t.removed?.length) l = addSellerQuote(l, t.removed);
  if (paper?.lines.length) l = addPaperwork(l, paper, { label: o.paperLabel, date: o.paperDate ?? null });
  return l;
}

/** "$1,495 lower than the ad's figure": a difference, never "saved". */
export function changeText(s: Scenario, prev: Scenario | undefined): string | null {
  if (s.vsPrevious == null || !prev || s.vsPrevious === 0) return null;
  const whose = prev.kind === "ad" ? "the ad's figure" : prev.kind === "seller" ? "the seller's quote" : "the earlier paperwork";
  return `${usdCents(Math.abs(s.vsPrevious))} ${s.vsPrevious < 0 ? "lower" : "higher"} than ${whose}`;
}

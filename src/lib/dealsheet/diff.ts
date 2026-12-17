/**
 * "What changed since the last paper": the classic trick is a product slipped into the final contract after the
 * price was agreed on the buyer's order. The buyer keeps a checked paper on their device (only its lines, with
 * personal details already taken out), and the final paper is compared with it, line by line.
 *
 * Pure (snapshots and the comparison) plus the device storage, wrapped so a blocked or private-mode storage just
 * means nothing is kept. Anything read back is checked field by field (storage can be edited by anyone).
 */

import type { DealCheck } from "./check";
import type { PaperVehicle } from "./identity";
import { classify, type DealLine, type DealSheet, type LineKind } from "./parse";

export type PaperLine = { label: string; kind: LineKind; amount: number; declined: boolean };
export type PaperSnapshot = {
  id: string;
  at: string;
  car: string | null;
  from: string;
  lines: PaperLine[];
  total: number | null;
  payment: number | null;
  /** The car the paper is for (lib/dealsheet/identity); absent on papers kept before it was noted. */
  vehicle?: PaperVehicle;
  /** The dealer's name on the paper, tidied ("example motors"). */
  seller?: string | null;
  /** VinVerdict's made-up example (or an edited copy): kept apart from the buyer's own papers. */
  sample?: boolean;
  /** The kept paper this one is an updated quote of, when the buyer said so. */
  parent?: string | null;
  /** Its lines add up to a total it prints, so a line it doesn't show isn't charged. */
  confirmed?: boolean;
};

export type PaperChange =
  | { type: "added"; line: PaperLine }
  /** `proven`: the later paper's lines add up to its own total without it; otherwise it's only not itemized there. */
  | { type: "removed"; line: PaperLine; proven?: boolean }
  /** `was`: the earlier paper's wording, when it differs. */
  | { type: "changed"; label: string; kind: LineKind; from: number; to: number; was?: string };

export type PaperDiff = {
  changes: PaperChange[];
  /** Charges added or raised since the earlier paper (to ask about), and credits lowered. */
  worse: PaperChange[];
  total: { from: number | null; to: number | null };
  payment: { from: number | null; to: number | null };
};

const CHARGES: readonly LineKind[] = ["price", "docFee", "dealerFee", "addOn", "loanProduct", "stateFee", "tax", "negativeEquity", "other", "leaseFee"];
const CREDITS: readonly LineKind[] = ["discount", "rebate", "tradeIn", "downPayment"];
const TOTALS: readonly LineKind[] = ["total", "balanceDue", "amountFinanced", "subtotal"];
const key = (l: { label: string; kind: LineKind }) => `${l.kind}:${l.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\(read by the ai\)/, "").trim()}`;
const live = (l: PaperLine) => !l.declined && l.amount > 0;
// Fees and add-ons are read again with today's rules, so a paper kept before a wording was learned ("Reg Fee" read
// as a dealer fee then, a government fee now) still lines up with the final one.
const FEE_KINDS: readonly LineKind[] = ["docFee", "dealerFee", "addOn", "loanProduct", "stateFee", "other"];
const today = (l: PaperLine): PaperLine => {
  if (!FEE_KINDS.includes(l.kind)) return l;
  const k = classify(l.label).kind;
  return FEE_KINDS.includes(k) ? { ...l, kind: k } : l;
};
// What a line is ("VIN etching" for "VIN Etch", "Etching" or "Theft Etch"), when the reader knows its name.
const nameOf = (l: PaperLine) => classify(l.label).name ?? null;

/** The paper's lines and headline numbers, ready to keep on the device. */
export function snapshot(
  sheet: DealSheet,
  check: DealCheck,
  meta: { car: string | null; from: string; at?: Date; vehicle?: PaperVehicle; seller?: string | null; sample?: boolean; parent?: string | null },
): PaperSnapshot {
  const lines: PaperLine[] = sheet.lines.filter((l: DealLine) => !l.fromAi && l.kind !== "reference").map((l) => ({ label: l.label.slice(0, 80), kind: l.kind, amount: l.amount, declined: l.declined }));
  const total = lines.find((l) => l.kind === "total" && live(l))?.amount ?? null;
  const at = (meta.at ?? new Date()).toISOString();
  return {
    id: `${at}-${Math.round(total ?? 0)}`, at, car: meta.car, from: meta.from.slice(0, 80), lines, total, payment: check.loan?.stated ?? sheet.loan.payment ?? null,
    ...(meta.vehicle ? { vehicle: meta.vehicle } : {}),
    ...(meta.seller !== undefined ? { seller: meta.seller } : {}),
    ...(meta.sample ? { sample: true } : {}),
    ...(meta.parent ? { parent: meta.parent } : {}),
    confirmed: check.confirmed,
  };
}

type Pairing = { pairs: [PaperLine, PaperLine][]; onlyA: PaperLine[]; onlyB: PaperLine[] };

/** Lines of two papers matched up: same wording, the same thing named differently, the same amount, a kind on each once. */
function pairLines(before: PaperSnapshot, after: PaperSnapshot): Pairing {
  const a = before.lines.filter((l) => !TOTALS.includes(l.kind)).map(today);
  const b = after.lines.filter((l) => !TOTALS.includes(l.kind)).map(today);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const pairs: [PaperLine, PaperLine][] = [];
  // Same kind and words first; then the same thing named differently ("VIN Etch" became "Etching"); then the same
  // kind and amount; then a kind that appears once on each paper ("Vehicle Price" became "Cash Price of Vehicle").
  const pairBy = (same: (x: PaperLine, y: PaperLine) => boolean) =>
    b.forEach((y, j) => {
      if (usedB.has(j)) return;
      const i = a.findIndex((x, k) => !usedA.has(k) && x.kind === y.kind && same(x, y));
      if (i >= 0) {
        usedA.add(i);
        usedB.add(j);
        pairs.push([a[i], y]);
      }
    });
  b.forEach((y, j) => {
    const i = a.findIndex((x, k) => !usedA.has(k) && key(x) === key(y));
    if (i >= 0) {
      usedA.add(i);
      usedB.add(j);
      pairs.push([a[i], y]);
    }
  });
  pairBy((x, y) => nameOf(x) != null && nameOf(x) === nameOf(y));
  pairBy((x, y) => Math.abs(x.amount - y.amount) < 0.01 && x.kind !== "other");
  b.forEach((y, j) => {
    if (usedB.has(j)) return;
    const sameKindA = a.map((x, k) => ({ x, k })).filter(({ x, k }) => !usedA.has(k) && x.kind === y.kind);
    const sameKindB = b.filter((z, m) => !usedB.has(m) && z.kind === y.kind);
    if (sameKindA.length === 1 && sameKindB.length === 1 && y.kind !== "other") {
      usedA.add(sameKindA[0].k);
      usedB.add(j);
      pairs.push([sameKindA[0].x, y]);
    }
  });
  return { pairs, onlyA: a.filter((_, k) => !usedA.has(k)), onlyB: b.filter((_, j) => !usedB.has(j)) };
}

const words = (l: { label: string }) => l.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * An updated quote for the same car against the earlier one (only after lib/dealsheet/identity says it's a revision):
 * lines new, removed, renamed or changed, and the ones that cost the buyer more. A line the later paper doesn't show
 * is "not itemized here" unless that paper's lines add up to its own total without it. The down payment is the
 * buyer's own money, never a concession.
 */
export function diffPapers(before: PaperSnapshot, after: PaperSnapshot): PaperDiff {
  const { pairs, onlyA, onlyB } = pairLines(before, after);
  const changes: PaperChange[] = [];
  for (const [x, y] of pairs) {
    const from = live(x) ? x.amount : 0;
    const to = live(y) ? y.amount : 0;
    if (Math.abs(from - to) >= 0.01) changes.push({ type: "changed", label: y.label, kind: y.kind, from, to, ...(words(x) !== words(y) ? { was: x.label } : {}) });
  }
  onlyB.forEach((y) => { if (live(y)) changes.push({ type: "added", line: y }); });
  onlyA.forEach((x) => { if (live(x)) changes.push({ type: "removed", line: x, proven: after.confirmed === true }); });
  const worse = changes.filter((c) =>
    c.type === "added" ? CHARGES.includes(c.line.kind) && c.line.kind !== "tax" && c.line.kind !== "stateFee"
      : c.type === "removed" ? CREDITS.includes(c.line.kind) && c.line.kind !== "downPayment" && c.proven === true
        : CHARGES.includes(c.kind) ? c.to > c.from && c.kind !== "tax" : CREDITS.includes(c.kind) && c.kind !== "downPayment" && c.to < c.from,
  );
  return { changes, worse, total: { from: before.total, to: after.total }, payment: { from: before.payment, to: after.payment } };
}

export type OfferRow = { label: string; kind: LineKind; earlier: number | null; later: number | null };

/**
 * Two offers for the same car (another dealer's, or a quote the buyer keeps separate): each line's amount on each
 * paper, side by side. Neutral: no "added since", no "ask why", nothing called agreed. A blank is "not itemized there".
 */
export function compareOffers(before: PaperSnapshot, after: PaperSnapshot): { rows: OfferRow[]; total: { earlier: number | null; later: number | null } } {
  const { pairs, onlyA, onlyB } = pairLines(before, after);
  const amt = (l: PaperLine) => (live(l) ? l.amount : 0);
  const rows: OfferRow[] = [
    ...pairs.map(([x, y]) => ({ label: y.label, kind: y.kind, earlier: amt(x), later: amt(y) })),
    ...onlyB.filter(live).map((y) => ({ label: y.label, kind: y.kind, earlier: null, later: y.amount })),
    ...onlyA.filter(live).map((x) => ({ label: x.label, kind: x.kind, earlier: x.amount, later: null })),
  ].filter((r) => r.earlier !== 0 || r.later !== 0);
  return { rows, total: { earlier: before.total, later: after.total } };
}

// ----- On the device -----

const STORE = "vinverdict.dealPapers";
/** The made-up examples' papers: this tab only, never among the buyer's own. */
const SAMPLE_STORE = "vinverdict.dealPapers.sample";
const MAX = 6;
const KINDS: readonly LineKind[] = [...CHARGES, ...CREDITS, ...TOTALS, "payoff", "reference", "loan", "leaseTerm"];
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 10_000_000 ? v : null);
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : null);

export function parseSaved(raw: unknown): PaperSnapshot[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX).flatMap((r): PaperSnapshot[] => {
    const o = r as Record<string, unknown>;
    const id = str(o?.id, 80);
    const at = str(o?.at, 40);
    if (!id || !at || Number.isNaN(Date.parse(at)) || !Array.isArray(o.lines)) return [];
    const lines = o.lines.slice(0, 80).flatMap((x): PaperLine[] => {
      const l = x as Record<string, unknown>;
      const label = str(l?.label, 80);
      const kind = KINDS.find((k) => k === l?.kind);
      const amount = num(l?.amount);
      return label != null && kind && amount != null ? [{ label, kind, amount, declined: l.declined === true }] : [];
    });
    const from = str(o.from, 80) ?? "";
    const v = o.vehicle as Record<string, unknown> | undefined;
    const year = num(v?.year);
    const vehicle = v && typeof v === "object"
      ? { vin: typeof v.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin) ? v.vin : null, year: year && year >= 1980 && year <= 2049 ? year : null, make: str(v.make, 40), model: str(v.model, 40) }
      : undefined;
    return [{
      id, at, car: str(o.car, 120), from, lines, total: num(o.total), payment: num(o.payment),
      ...(vehicle ? { vehicle } : {}),
      ...(o.seller !== undefined ? { seller: str(o.seller, 60) } : {}),
      // A paper kept from an example before examples were kept apart says so in where it was read from.
      ...(o.sample === true || /\bmade-up\b.*\bexample\b/i.test(from) ? { sample: true } : {}),
      ...(str(o.parent, 80) ? { parent: str(o.parent, 80) } : {}),
      ...(typeof o.confirmed === "boolean" ? { confirmed: o.confirmed } : {}),
    }];
  });
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const local = (): Store => localStorage;
const tab = (): Store => sessionStorage;
const read = (s: Store, key: string) => parseSaved(JSON.parse(s.getItem(key) ?? "[]"));

/** The buyer's own kept papers (an example kept before examples were kept apart is left out). */
export function loadPapers(store: () => Store = local): PaperSnapshot[] {
  try {
    return read(store(), STORE).filter((p) => !p.sample);
  } catch {
    return [];
  }
}

/** The example papers kept in this tab. */
export function loadSamplePapers(store: () => Store = tab): PaperSnapshot[] {
  try {
    return read(store(), SAMPLE_STORE).map((p) => ({ ...p, sample: true }));
  } catch {
    return [];
  }
}

/**
 * Keeps a paper (newest first, at most six); false when the browser won't store it. An example's paper goes to this
 * tab's own list, so it can never push one of the buyer's papers out or be compared with one.
 */
export function keepPaper(p: PaperSnapshot, stores: { local: () => Store; tab: () => Store } = { local, tab }): boolean {
  try {
    if (p.sample) {
      const next = [p, ...loadSamplePapers(stores.tab).filter((x) => x.id !== p.id)].slice(0, MAX);
      stores.tab().setItem(SAMPLE_STORE, JSON.stringify(next));
      return true;
    }
    // The buyer's papers stay as they were, newest first; an example kept there before examples were kept apart
    // isn't written back (it was never theirs), so it can't take one of their six places.
    const own = loadPapers(stores.local).filter((x) => x.id !== p.id);
    stores.local().setItem(STORE, JSON.stringify([p, ...own].slice(0, MAX)));
    return true;
  } catch {
    return false;
  }
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * One change between an earlier quote and its update, in words. An earlier quote shows what was offered, not what
 * was agreed, so a higher line is a question ("ask why"), never a broken promise.
 */
export function changeWords(c: PaperChange, worse: boolean): string {
  if (c.type === "added") return `New on this paper: ${c.line.label}, ${money(c.line.amount)}.${worse ? " Ask why: it wasn't on the earlier paper." : ""}`;
  if (c.type === "removed") {
    return c.proven
      ? `Removed: ${c.line.label} (${money(c.line.amount)} on the earlier paper). This paper's lines add up to its total without it.${worse ? " Ask why it's gone." : ""}`
      : `Not itemized here: ${c.line.label} (${money(c.line.amount)} on the earlier paper). Ask whether it's still part of the deal.`;
  }
  return `${c.label}${c.was ? ` (was "${c.was}")` : ""}: ${money(c.from)} then, ${money(c.to)} now.${worse ? (c.to > c.from ? " Ask why it went up." : " Ask why it went down.") : ""}`;
}

/** Forgets the buyer's own kept papers (the example's are left alone, and the other way round). */
export function forgetPapers(which: "own" | "sample" = "own", stores: { local: () => Store; tab: () => Store } = { local, tab }) {
  try {
    if (which === "sample") stores.tab().removeItem(SAMPLE_STORE);
    else stores.local().removeItem(STORE);
  } catch {
    // nothing kept anyway
  }
}

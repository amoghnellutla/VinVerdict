/**
 * Cleaning a stored buyer's report before it's shown (the Deep checks page, /reports). A report lives in the owner's
 * inbox (`push_inbox.detail`, kind "digest") exactly as the collector's run sent it, so it's read back as untrusted:
 * known fields only, short plain text (control and direction characters stripped, lengths capped), https links only,
 * whole numbers, enums checked, lists capped. Anything that isn't a report comes back null. Pure.
 */

import { REF } from "@/lib/sources";
import { BLOCKER, buyBlockers, type Alt, type BuyerReport, type BuyEvidence, type Call, type Line, type Tag } from "./report";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);
/** Plain text: no control characters, no bidi overrides or line separators, one space between words, capped. */
const text = (v: unknown, max: number) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";
const textOrNull = (v: unknown, max: number) => text(v, max) || null;
const texts = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.slice(0, n).map((x) => text(x, max)).filter(Boolean) : []);
const list = (v: unknown, n: number): unknown[] => (Array.isArray(v) ? v.slice(0, n) : []);
const whole = (v: unknown, max = 10_000_000) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
const https = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 1_000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
};
const oneOf = <T extends string>(v: unknown, all: readonly T[]): T | null => (all.includes(v as T) ? (v as T) : null);

const CALLS: readonly Call[] = ["buy", "buy-if", "not-as-listed", "skip"];
const TAGS: readonly Tag[] = ["record", "seller", "estimate"];
const STATUS = ["met", "unmet", "unknown"] as const;

function cleanLine(v: unknown): Line | null {
  const l = obj(v);
  const t = text(l?.text, 400);
  const tag = oneOf(l?.tag, TAGS);
  return l && t && tag ? { text: t, tag, source: textOrNull(l.source, 120), href: https(l.href) } : null;
}
const lines = (v: unknown, n: number): Line[] => list(v, n).map(cleanLine).filter((x): x is Line => x !== null);

function cleanAlt(v: unknown): Alt | null {
  const a = obj(v);
  if (!a) return null;
  const url = https(a.url);
  const price = whole(a.price);
  const cost = whole(a.cost);
  const year = whole(a.year);
  if (!url || price == null || cost == null) return null;
  return {
    name: text(a.name, 120) || "Another car",
    url,
    year: year != null && year >= 1980 && year <= 2100 ? year : null,
    miles: whole(a.miles, 1_000_000),
    price,
    cost,
    feesIn: a.feesIn === true,
    tier: typeof a.tier === "string" && /^[a-z-]{1,20}$/.test(a.tier) ? a.tier : null,
    note: text(a.note, 160),
    ...(typeof a.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/i.test(a.vin) ? { vin: a.vin.toUpperCase() } : {}),
    ...(a.titleOnRecord === true ? { titleOnRecord: true } : {}),
    ...(text(a.place, 80) ? { place: text(a.place, 80) } : {}),
  };
}

function cleanMoney(v: unknown): BuyerReport["money"] {
  const m = obj(v);
  const o = obj(m?.otd);
  return {
    fair: cleanLine(m?.fair),
    otd: {
      lines: list(o?.lines, 10).flatMap((x) => {
        const l = obj(x);
        const label = text(l?.label, 100);
        return l && label ? [{ label, amount: whole(l.amount), note: textOrNull(l.note, 160) }] : [];
      }),
      total: whole(o?.total),
      note: text(o?.note, 300),
      href: https(o?.href),
    },
    offer: textOrNull(m?.offer, 300),
    leverage: texts(m?.leverage, 5, 300),
    alternatives: list(m?.alternatives, 3).map(cleanAlt).filter((x): x is Alt => x !== null),
  };
}

/** One buyer's report from what was stored, or null when it isn't one. */
export function cleanReport(raw: unknown): BuyerReport | null {
  const r = obj(raw);
  if (!r || r.v !== 1) return null;
  const key = text(r.key, 300);
  const call = oneOf(r.call, CALLS);
  const price = whole(r.price);
  const at = typeof r.at === "string" && r.at.length <= 40 && !Number.isNaN(Date.parse(r.at)) ? new Date(r.at).toISOString() : null;
  if (!key || !call || price == null || !at) return null;
  const vin = typeof r.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(r.vin) ? r.vin : null;
  const p = obj(r.photos);
  const phone = typeof r.phone === "string" && /^\(\d{3}\) \d{3}-\d{4}$/.test(r.phone) ? r.phone : null;
  const e = obj(r.evidence);
  const evidence: BuyEvidence | undefined = e ? { priced: e.priced === true, titleOnRecord: e.titleOnRecord === true, rulesMet: e.rulesMet === true, pageRead: e.pageRead === true, feesKnown: e.feesKnown === true, vinDecoded: e.vinDecoded === true, pageAgrees: e.pageAgrees === true, milesAgree: e.milesAgree === true } : undefined;
  const pagePrice = whole(r.pagePrice);
  const conditions = texts(r.conditions, 6, 300);
  // A stored "Buy it" is believed only with its evidence on record (a report from before 2026-12-24, or one whose
  // evidence is incomplete, reads as Buy if, with what's missing as its conditions): never an unsupported Buy.
  // A page price that disagrees with the card is a conflict whatever the stored evidence says (no Buy, as when sent).
  const conflict = pagePrice != null && pagePrice > 0 && pagePrice !== price;
  const blockers = call === "buy" ? [...new Set([...buyBlockers(evidence), ...(conflict ? [BLOCKER.pageAgrees] : [])])] : [];
  return {
    v: 1,
    key,
    // The listing's own address: https only (an http one is kept out, and the page just doesn't link it).
    url: https(r.url) ?? "",
    name: text(r.name, 120) || "This car",
    ...(text(r.place, 80) ? { place: text(r.place, 80) } : {}),
    price,
    miles: whole(r.miles, 1_000_000),
    vin,
    at,
    call: blockers.length ? "buy-if" : call,
    ...(call === "not-as-listed" && (r.because === "price" || r.because === "better-car") ? { because: r.because } : {}),
    headline: text(r.headline, 400),
    why: texts(r.why, 6, 400),
    by: r.by === "ai" ? "ai" : "code",
    conditions: blockers.length ? [...conditions, ...blockers.filter((b) => !conditions.includes(b))].slice(0, 6) : conditions,
    instead: cleanAlt(r.instead),
    rules: list(r.rules, 12).flatMap((x) => {
      const u = obj(x);
      const rule = text(u?.rule, 100);
      const status = oneOf(u?.status, STATUS);
      return u && rule && status ? [{ rule, status, detail: text(u.detail, 300), settle: textOrNull(u.settle, 300), href: https(u.href) }] : [];
    }),
    car: lines(r.car, 10),
    timeline: list(r.timeline, 10).flatMap((x) => {
      const t = obj(x);
      const body = text(t?.text, 400);
      const tag = oneOf(t?.tag, TAGS);
      return t && body && tag ? [{ when: text(t.when, 60), text: body, tag }] : [];
    }),
    story: lines(r.story, 8),
    photos: p
      ? {
          read: whole(p.read, 500) ?? 0,
          total: whole(p.total, 500) ?? 0,
          seen: lines(p.seen, 8),
          missing: texts(p.missing, 6, 200),
        }
      : null,
    seller: lines(r.seller, 8),
    money: cleanMoney(r.money),
    costs: lines(r.costs, 8),
    recalls: list(r.recalls, 6).flatMap((x) => {
      const c = obj(x);
      const id = typeof c?.id === "string" && /^[A-Z0-9-]{4,20}$/.test(c.id) ? c.id : null;
      const what = text(c?.what, 400);
      // A recall is safety news: with no good link of its own it still points at NHTSA's recall lookup.
      return c && id && what ? [{ id, part: text(c.part, 80), what, risk: text(c.risk, 300), fix: text(c.fix, 300), href: https(c.href) ?? REF.nhtsaRecalls.href }] : [];
    }),
    steps: list(r.steps, 8).flatMap((x) => {
      const s = obj(x);
      const t = text(s?.text, 300);
      return s && t ? [{ text: t, href: https(s.href) }] : [];
    }),
    message: text(r.message, 900),
    phone,
    checklist: texts(r.checklist, 10, 240),
    changeMind: texts(r.changeMind, 4, 300),
    gaps: texts(r.gaps, 8, 300),
    ...(evidence ? { evidence } : {}),
    ...(pagePrice != null && pagePrice > 0 ? { pagePrice } : {}),
  };
}

/** A report kept in the inbox (`detail` is `{ kind: "buyer-report", report }`), or null. */
export function storedReport(detail: unknown): BuyerReport | null {
  const d = obj(detail);
  return d && d.kind === "buyer-report" ? cleanReport(d.report) : null;
}

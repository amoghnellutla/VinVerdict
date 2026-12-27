/**
 * What would change the verdict (master brief §3A): for each serious or "check this" finding, ONE concrete thing to
 * get, and the explicit condition that settles it. Each request has a state from what's been attached since:
 *
 *  - requested:   nothing attached for it yet;
 *  - received:    something came in that VinVerdict can't read (it's the buyer's to look at);
 *  - reviewed:    read, but it doesn't meet the condition (a seller's "it was fixed" is not a repair invoice; a
 *                 dashboard photo shows today's display, not the car's lifetime miles);
 *  - conflicting: proof that contradicts a claim, or two proofs that disagree;
 *  - resolved:    the condition is met by proof, never by a seller's word.
 *
 * Plus a short message to the seller from the two or three highest-priority open requests (resolved ones left out;
 * on a Stop, not paying comes before meeting). The message is only ever copied, never sent. Pure and browser-safe.
 */

import type { Level, Severity } from "@/lib/decision";
import { REPLY } from "@/lib/seller-replies";

export type RequestId = "payee" | "payment" | "vin" | "title" | "miles" | "miles-history" | "inspection" | "lien" | "accident" | "price";
export type RequestState = "requested" | "received" | "reviewed" | "conflicting" | "resolved";
/** Kinds of proof a request can be settled by. "seller-word" is never proof. */
export type EvidenceKind =
  | "odometer-photo" | "dated-record" | "title-photo" | "title-record" | "vin-photo" | "inspection"
  | "repair-invoice" | "lien-letter" | "in-person" | "written-otd" | "seller-word" | "file";

export type Received = {
  request: RequestId;
  kind: EvidenceKind;
  /** Where it came from, in words ("Dashboard photo", "AutoCheck"). */
  source: string;
  /** supports: meets its part of the condition; contradicts: says otherwise; unread: can't be read by code; said: the seller's word. */
  outcome: "supports" | "contradicts" | "unread" | "said";
  note?: string;
  /** For an odometer reading: the claimed figure it matches. */
  claim?: string;
};

export type EvidenceRequest = {
  id: RequestId;
  /** The findings this one request answers. */
  findings: string[];
  severity: Severity;
  /** The one thing to get. */
  ask: string;
  /** The explicit condition that settles it. */
  resolvesWhen: string;
  /** What looks like an answer but isn't. */
  notEnough: string;
  /** The line for the message to the seller. */
  sellerLine: string;
  state: RequestState;
  /** Why it's in that state, one short line each. */
  notes: string[];
};

type Template = {
  findings: string[];
  ask: string;
  resolvesWhen: string;
  notEnough: string;
  sellerLine: string;
  /** Any one of these sets of proof, all of the set supporting, resolves it. Empty: VinVerdict never marks it resolved. */
  needs: EvidenceKind[][];
};

const NO_PAY = "I won't send any money, deposit or gift card before I've seen the car and the title in person, and I'll pay at a bank.";

/** In priority order: the first open ones go into the message to the seller. */
const TEMPLATES: Record<RequestId, Template> = {
  // Payment redirected to someone other than the business or the titled owner: settled only by the business itself,
  // reached on a contact the buyer finds on their own (never by the channel that redirected it).
  payee: {
    findings: ["pay-third-party"],
    ask: "Pay nothing yet. Confirm the payee with the business itself, on a phone number or website you look up yourself (not one from the ad or the message), quoting the stock number or VIN.",
    resolvesWhen: "Nothing sent through the message that changed the payment settles this. It changes only when the business, reached on a contact you found yourself, confirms in writing who gets paid.",
    notEnough: "A reassuring reply, or a 'confirmation' from the same person, number or email: that's what this scam sends.",
    sellerLine: REPLY["pay-third-party"],
    needs: [],
  },
  payment: {
    findings: ["pay-gift-card", "pay-wire", "pay-app-upfront", "deposit-first", "shipping-only", "seller-remote", "email-hidden", "inspection-after-payment", "pay-app"],
    ask: "Don't pay anything. See the car and the paper title in person first; pay at a bank only after that.",
    resolvesWhen: "Nothing the seller sends settles this. It changes only if they show the car and the title in person and take payment at a bank afterward.",
    notEnough: "A receipt, an escrow or shipping company's email, a promise of a refund, or photos: those are what this scam sends.",
    sellerLine: NO_PAY,
    needs: [],
  },
  vin: {
    findings: ["vin-invalid", "vin-mismatch", "proof-vin-mismatch", "model-conflict", "live-cloned", "history-moved", "history-two-sellers"],
    ask: "A photo of the VIN on the dashboard plate and on the driver's door sticker.",
    resolvesWhen: "The VIN read on the car matches the ad's VIN (and later the title's).",
    notEnough: "The seller typing the VIN again: it has to be read off the car.",
    sellerLine: "Could you send a photo of the VIN plate on the dashboard and the sticker on the driver's door?",
    needs: [["vin-photo"]],
  },
  title: {
    findings: ["title-brand", "report-title", "story-title", "title-washing", "proof-title-paper-brand", "web-record", "reviews-title-brand", "auction", "proof-auction", "proof-total-loss", "proof-stolen"],
    ask: "A photo of the paper title, front and back, and an NMVTIS title check of the VIN.",
    resolvesWhen: "The title photo and a title record (NMVTIS or a history report) show the same title status for this VIN.",
    notEnough: "The seller saying the title is clean, or a history report alone: the paper title has to agree with the record.",
    sellerLine: REPLY["story-title"].replace(/^The ad says the title is clean\. /, ""),
    needs: [["title-photo", "title-record"]],
  },
  miles: {
    findings: ["msg-story-miles", "story-miles", "proof-dash-miles-differ"],
    ask: "A photo of the odometer with the car running (the dash lit), or a dated history report or service record with the last reading.",
    resolvesWhen: "A reading within 1,000 miles or 3% of one of the claimed figures is attached as proof (your own dashboard photo, or a dated record).",
    notEnough: "The seller repeating a number. A dashboard photo supports what the dash shows today, not the car's lifetime miles.",
    sellerLine: REPLY["story-miles"].replace(/^Your message gives different miles from the ad\. /, "").replace(/\?$/, " with the car running?"),
    needs: [["odometer-photo"], ["dated-record"]],
  },
  "miles-history": {
    findings: ["history-rollback", "history-miles-lower", "ad-miles-lower", "live-miles-lower", "proof-odometer", "proof-miles-lower", "proof-dash-rollback", "auction-miles-lower", "odometer-unknown", "mileage-low"],
    ask: "Dated service records or the title's odometer statement covering the lower reading, and an NMVTIS check of the VIN.",
    resolvesWhen: "A dated record explains the lower reading (an instrument-cluster replacement invoice with the old reading, or the title's odometer statement). You or a mechanic judge it: VinVerdict won't mark this settled.",
    notEnough: "A dashboard photo: it shows today's display, not the car's lifetime miles. Nor the seller's explanation without a record.",
    sellerLine: "Do you have dated service records or the title's odometer statement showing past readings?",
    needs: [],
  },
  inspection: {
    findings: ["no-inspection", "check-restricted"],
    ask: "Agreement in writing to a pre-purchase inspection at a shop you choose, before any money changes hands.",
    resolvesWhen: "The inspection happens, at your shop, before you pay.",
    notEnough: "The seller's own mechanic's word, or an inspection only after a deposit.",
    sellerLine: REPLY["no-inspection"],
    needs: [["inspection"]],
  },
  lien: {
    findings: ["lien", "curbstoning", "proof-title-paper-lien", "proof-title-paper-owner"],
    ask: "The seller's ID next to the title's owner name, and, with a loan, the lender's payoff letter.",
    resolvesWhen: "The name on the title matches the seller's ID, and any lien is paid to the lender directly with a release.",
    notEnough: "The seller saying the loan is paid off: the lender's letter or a lien release is the proof.",
    sellerLine: REPLY.lien,
    needs: [["lien-letter"]],
  },
  accident: {
    findings: ["accident-reported", "msg-story-accident", "story-accident", "live-accident", "report-damage", "web-damage", "proof-reports-differ"],
    ask: "The repair invoice (shop, date, parts and cost), then a mechanic's inspection that checks the repair.",
    resolvesWhen: "You've seen a repair invoice for the damage and a mechanic's inspection found the repair sound.",
    notEnough: "The seller saying it was fixed: that's not a repair invoice.",
    sellerLine: REPLY["story-accident"],
    needs: [["repair-invoice", "inspection"]],
  },
  price: {
    findings: ["price-whole", "finance-gap"],
    ask: "The out-the-door price in writing, with every fee and product listed.",
    resolvesWhen: "A written quote or buyer's order lists every charge, and each product's requirement is stated.",
    notEnough: "A monthly payment, or a price 'with approved credit'.",
    sellerLine: "Could you send the out-the-door price in writing, with every fee and product listed?",
    needs: [["written-otd"]],
  },
};
const ORDER = Object.keys(TEMPLATES) as RequestId[];

/** The request a finding belongs to (seller-message findings are "msg-<rule>"), or null. */
export function requestFor(findingId: string): RequestId | null {
  for (const id of ORDER) if (TEMPLATES[id].findings.includes(findingId)) return id;
  const base = findingId.replace(/^msg-/, "");
  for (const id of ORDER) if (TEMPLATES[id].findings.includes(base)) return id;
  return null;
}

/** Two odometer readings agree within 1,000 miles or 3% (the same tolerance as lib/assistant/odometer). */
export const milesWithin = (a: number, b: number) => Math.abs(a - b) <= Math.max(1_000, Math.max(a, b) * 0.03);

export type MilesClaim = { label: string; miles: number };
export type MilesProof = { source: string; miles: number; kind: "odometer-photo" | "dated-record"; date?: string | null };

const mi = (n: number) => `${n.toLocaleString("en-US")} miles`;

/** Each proof reading against the claimed figures: which claim it supports, or none. */
export function milesEvidence(claims: MilesClaim[], proofs: MilesProof[]): Received[] {
  return proofs.map((p) => {
    const at = `${p.source} reads ${mi(p.miles)}${p.date ? ` (${p.date})` : ""}`;
    const match = claims.find((c) => milesWithin(c.miles, p.miles));
    return match
      ? { request: "miles", kind: p.kind, source: p.source, outcome: "supports", claim: match.label, note: `${at}: matches ${match.label}'s ${mi(match.miles)}.` }
      : { request: "miles", kind: p.kind, source: p.source, outcome: "contradicts", note: `${at}: matches none of the claimed figures (${claims.map((c) => `${c.label} ${mi(c.miles)}`).join(", ")}).` };
  });
}

/** What the seller's word looks like for each request: recorded, never proof. */
const SAID: [RequestId, RegExp][] = [
  ["accident", /\b(?:fixed|repaired|taken care of|all good now|good as new|professionally (?:fixed|repaired)|minor (?:fender bender|scratch|dent))\b/i],
  ["title", /\b(?:title is clean|clean title|never (?:been )?(?:salvaged|in a flood|totaled))\b/i],
  ["lien", /\b(?:paid (?:it )?off|no (?:loan|lien)|own it outright)\b/i],
];
/** The seller's words that answer a request without proof ("it was fixed"): recorded as their word. */
export function sellerWord(replies: string): Received[] {
  const out: Received[] = [];
  for (const [request, re] of SAID) {
    const m = re.exec(replies);
    if (m) out.push({ request, kind: "seller-word", source: "The seller's messages", outcome: "said", note: `The seller says "${m[0]}".` });
  }
  return out;
}

export type RequestInput = {
  findings: { id: string; severity: Severity }[];
  /** Claimed odometer figures (the ad's, the seller's) and readings attached as proof. */
  miles?: { claims: MilesClaim[]; proofs: MilesProof[] };
  received?: Received[];
};

function stateOf(t: Template, items: Received[]): { state: RequestState; notes: string[] } {
  const notes = items.map((i) => i.note ?? `${i.source}: ${i.outcome === "unread" ? "attached, not read" : i.outcome}.`);
  if (!items.length) return { state: "requested", notes };
  if (items.some((i) => i.outcome === "contradicts")) return { state: "conflicting", notes };
  const ok = (k: EvidenceKind) => items.some((i) => i.kind === k && i.outcome === "supports");
  if (t.needs.some((set) => set.every(ok))) return { state: "resolved", notes };
  if (items.some((i) => i.outcome === "supports" || i.outcome === "said")) return { state: "reviewed", notes };
  return { state: "received", notes };
}

const SEV: Severity[] = ["stop", "verify", "note"];

/** One request per open question, worst first, then in priority order. Notes ("good to know") ask for nothing. */
export function evidenceRequests(i: RequestInput): EvidenceRequest[] {
  const by = new Map<RequestId, { findings: string[]; severity: Severity }>();
  for (const f of i.findings) {
    if (f.severity === "note") continue;
    const id = requestFor(f.id);
    if (!id) continue;
    const cur = by.get(id) ?? { findings: [], severity: f.severity };
    if (!cur.findings.includes(f.id)) cur.findings.push(f.id);
    if (SEV.indexOf(f.severity) < SEV.indexOf(cur.severity)) cur.severity = f.severity;
    by.set(id, cur);
  }
  const received = [...(i.received ?? [])];
  if (i.miles && i.miles.claims.length) received.push(...milesEvidence(i.miles.claims, i.miles.proofs));
  // A photo or record of the miles is read for the history request too, where it can only ever be "reviewed".
  if (i.miles) for (const p of i.miles.proofs) {
    received.push({ request: "miles-history", kind: p.kind, source: p.source, outcome: "supports", note: `${p.source} reads ${mi(p.miles)}${p.date ? ` (${p.date})` : ""}: ${p.kind === "odometer-photo" ? "today's display, not the car's lifetime miles" : "one dated reading; it doesn't explain a lower one"}.` });
  }
  const out: EvidenceRequest[] = [];
  for (const id of ORDER) {
    const hit = by.get(id);
    if (!hit) continue;
    const t = TEMPLATES[id];
    const { state, notes } = stateOf(t, received.filter((r) => r.request === id));
    // Two readings that each match a different claim: the proofs disagree with each other.
    const backed = new Set(received.filter((r) => r.request === id && r.outcome === "supports" && r.claim).map((r) => r.claim));
    const split = id === "miles" && backed.size > 1;
    const photoOnly = id === "miles" && state === "resolved" && !received.some((r) => r.request === "miles" && r.kind === "dated-record" && r.outcome === "supports");
    out.push({
      id,
      findings: hit.findings,
      severity: hit.severity,
      ask: t.ask,
      resolvesWhen: t.resolvesWhen,
      notEnough: t.notEnough,
      sellerLine: t.sellerLine,
      state: split ? "conflicting" : state,
      notes: [...notes, ...(split ? ["The proofs back different figures: ask which reading is current."] : []), ...(photoOnly && !split ? ["Settles which figure the dash shows; the car's lifetime miles still rest on a dated record."] : [])],
    });
  }
  return out.sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity));
}

export const STATE_LABEL: Record<RequestState, string> = {
  requested: "Requested",
  received: "Received, not read",
  reviewed: "Reviewed, not enough",
  conflicting: "Conflicting",
  resolved: "Resolved",
};

/**
 * A short message to the seller from the open requests: at most three, in priority order (on a Stop, not paying
 * first, and no invitation to meet). Null when nothing is open. Plain text, copied by the buyer, never sent.
 */
export function sellerDraft(requests: EvidenceRequest[], o: { car: string; level: Level }): string | null {
  const open = requests.filter((r) => r.state !== "resolved");
  if (!open.length) return null;
  // A redirected payment: the one message goes to the business through a contact the buyer looks up, never back to the
  // channel that redirected it, and asks nothing else (no price, no visit).
  const payee = open.find((r) => r.id === "payee");
  if (payee) return ["Send this only through the business's own contact you look up yourself, not as a reply to the message that changed the payment.", "", `Hi, about the ${o.car}:`, "", `1. ${payee.sellerLine}`, "", "Thanks."].join("\n");
  const stop = o.level === "stop";
  const ranked = [...open].sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  const lines = ranked.map((r) => r.sellerLine);
  // On a Stop, "I won't pay first" leads even when the reason is the car, and nothing asks to meet.
  const items = (stop && !lines.includes(NO_PAY) ? [NO_PAY, ...lines] : lines)
    .map((l) => (stop ? l.replace(/\s*Can we meet[^.?]*[.?]/g, "").trim() : l))
    .filter((l, i, all) => l && all.indexOf(l) === i)
    .slice(0, 3);
  return [`Hi, about your ${o.car}:`, "", ...items.map((x, i) => `${i + 1}. ${x}`), "", "Thanks."].join("\n");
}

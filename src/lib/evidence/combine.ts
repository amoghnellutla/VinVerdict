/**
 * Turn everything a person attached in "Check it yourself" into answers,
 * warnings and a per-check rating. Pure and browser-safe.
 *
 * Rules: proof for a different car is set aside before anything is read from
 * it, good news included (and said so, naming both cars); a VIN shown only in
 * part waits for the person to confirm it's this car; when two reports
 * disagree, the worse one counts and the disagreement is shown. The order
 * things were attached in never changes the outcome.
 */

import { DAMAGE_LABEL, type Damage, type ReportAnswers, type ReportTitle } from "@/lib/history-report";
import type { RuleHit } from "@/lib/scam/rules";
import { amountWords, SOURCE_NAME, type AuctionRead, type FindingStatus, type NamedCar, type ProofKind, type ProofRead } from "./parse";

/** `confirmed`: the person said a record whose VIN is only partly shown is this car's. */
export type Proof = { id: string; kind: ProofKind; read: ProofRead; confirmed?: boolean };

/**
 * The same report, page or screenshot attached twice is one piece of evidence: this names it, so a repeat is dropped
 * instead of shown (and counted) again. A free AI's reading is named by the text it read.
 */
export function proofKey(p: Proof & { text?: string; ai?: { sentText: string } }): string {
  return p.ai ? `ai:${p.ai.sentText}` : `${p.kind}:${p.text ?? JSON.stringify(p.read)}`;
}

/** The new items that aren't already attached (or repeated within the batch), and the repeats. */
export function newProofs<T extends Proof & { text?: string; ai?: { sentText: string } }>(have: T[], add: T[]): { added: T[]; repeats: T[] } {
  const seen = new Set(have.map(proofKey));
  const added: T[] = [];
  const repeats: T[] = [];
  for (const p of add) {
    const k = proofKey(p);
    if (seen.has(k)) repeats.push(p);
    else {
      seen.add(k);
      added.push(p);
    }
  }
  return { added, repeats };
}

export type CheckRating = "clear" | "problem" | "check" | "read" | "none";

/** The car being checked, as the page knows it (the decoded VIN first, then the ad). */
export type CarId = { year: number | null; make: string | null; model: string | null };

/**
 * Whose record it is:
 *  - match: its VIN is this car's;
 *  - linked: it shows no VIN (or the car has none yet) and names no other car: counted, because the person added it here;
 *  - unconfirmed: its VIN is only partly shown and the shown characters fit: not counted until the person confirms;
 *  - review: its VIN is this car's but it names a different year, make or model: not counted until that's explained;
 *  - other: a different VIN, a partly shown VIN that doesn't fit, or a different car named: never counted.
 */
export type Match = "match" | "linked" | "unconfirmed" | "review" | "other";
export type ProofMatch = { match: Match; why: string | null };
export const counts = (m: Match) => m === "match" || m === "linked";

/** A document that names several VINs is read one car at a time: this car's piece of it. */
export const readFor = (p: Proof, vin: string | null): ProofRead => (vin && p.read.byVin?.[vin]) || p.read;

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const cap = (s: string) => (s === s.toUpperCase() && s.length > 3 ? s.charAt(0) + s.slice(1).toLowerCase() : s);
export const carWords = (c: { year: number | null; make: string | null; model: string | null }) =>
  [c.year, c.make ? cap(c.make) : null, c.model ? cap(c.model) : null].filter(Boolean).join(" ");

/** Can the car a document names be this car? Unknown parts never conflict; "Camry" fits "Camry Hybrid". */
function fits(doc: NamedCar, car: CarId): boolean {
  if (doc.year && car.year && doc.year !== car.year) return false;
  if (doc.make && car.make && squash(doc.make) !== squash(car.make)) return false;
  if (doc.model && car.model) {
    const [a, b] = [squash(doc.model), squash(car.model)];
    if (!a.startsWith(b) && !b.startsWith(a)) return false;
  }
  return true;
}
const maskFits = (mask: string, vin: string) => mask.length === 17 && [...mask].every((ch, i) => ch === "*" || ch === vin[i]);
const noun = (r: ProofRead) => (r.source === "auction" ? "record" : r.source === "unknown" ? "document" : "report");

export function proofMatch(p: Proof, vin: string | null, car: CarId | null): ProofMatch {
  const r = readFor(p, vin);
  const full = !!vin && p.read.vins.includes(vin);
  const thisCar = car && (car.year || car.make || car.model) ? carWords(car) : "this car";
  if (vin && p.read.vins.length && !full) {
    return { match: "other", why: `This ${noun(r)} is for VIN ${p.read.vins.join(", ")}. You're checking ${thisCar}, VIN ${vin}.` };
  }
  const masks = full ? [] : (r.masked ?? []);
  const badMask = vin ? masks.find((m) => !maskFits(m, vin)) : undefined;
  const named = r.cars ?? [];
  const fitting = car ? named.filter((c) => fits(c, car)) : named;
  const nameWhy = named.length && !fitting.length ? `This ${noun(r)} names a ${carWords(named[0])}. You're checking ${car && carWords(car) ? `a ${carWords(car)}` : "this car"}.` : null;
  if (badMask) return { match: "other", why: `${nameWhy ? `${nameWhy} ` : ""}Its VIN is partly hidden (${badMask}), and the characters it shows don't match this car's VIN (${vin}).` };
  if (nameWhy) {
    return full
      ? { match: "review", why: `${nameWhy} Its VIN matches this car's, so the record or the ad may be wrong: check the VIN on the car and ask which car the record is for.` }
      : { match: "other", why: nameWhy };
  }
  // Several cars named and nothing ties the record to one of them (a search page, a lot list).
  if (!full && named.length > 1 && fitting.length < named.length) {
    return { match: "review", why: `This ${noun(r)} names more than one car (${named.map(carWords).join(", ")}) and no full VIN ties it to this one: attach just this car's record.` };
  }
  if (full) return { match: "match", why: null };
  if (!vin) return { match: "linked", why: null };
  if (masks.length) {
    return p.confirmed
      ? { match: "linked", why: `Its VIN is partly hidden (${masks[0]}). You confirmed it's this car's record.` }
      : { match: "unconfirmed", why: `Its VIN is partly hidden (${masks[0]}). The characters it shows match this car's VIN, but that doesn't prove it's the same car.` };
  }
  return { match: "linked", why: null };
}

/** Proof that names a VIN must name this one (a screenshot without a VIN is trusted to be this car). */
export const forThisCar = (p: Proof, vin: string | null, car: CarId | null = null) => counts(proofMatch(p, vin, car).match);

export type ProofSummary = {
  /** Answers settled by proof, with where each came from. */
  report: Partial<ReportAnswers>;
  from: Partial<Record<keyof ReportAnswers, string>>;
  hits: RuleHit[];
  rating: Record<ProofKind, CheckRating>;
  /** Proof for another car (or that names another car): left out, each with why. */
  otherVin: Proof[];
  /** Whose record each attached item is, by id. */
  matches: Record<string, ProofMatch>;
  /** What counts for this car: each counted item with its reading (this car's piece of a multi-car document). */
  counted: { id: string; read: ProofRead }[];
};

const SEVERITY: Damage[] = ["unknown", "none", "minor", "moderate", "severe"];
const KINDS: ProofKind[] = ["history", "nhtsa", "maker", "nicb", "nmvtis", "google"];

const rate = (statuses: FindingStatus[], any: boolean): CheckRating =>
  statuses.includes("bad") ? "problem" : statuses.includes("warn") ? "check" : statuses.includes("good") ? "clear" : any ? "read" : "none";

/** Attached order never decides anything: the same proofs give the same summary whichever came first. */
const ordered = <T extends Proof>(ps: T[]) => [...ps].sort((a, b) => (proofKey(a) < proofKey(b) ? -1 : proofKey(a) > proofKey(b) ? 1 : 0));

const STATUS_SENTENCE: Record<NonNullable<AuctionRead["status"]> | "none", string> = {
  sold: "It says the car sold at that auction",
  "not-sold": "It says the car didn't sell",
  pending: "The sale was waiting on the seller's approval: that isn't a sale",
  withdrawn: "The car was withdrawn from that sale: no sale",
  upcoming: "The car hadn't been auctioned yet when this was captured",
  conflicting: "It gives more than one outcome, so whether it sold isn't clear",
  none: "It doesn't say whether the car sold",
};

/** One auction event per venue, lot and sale date: the same page attached twice (or as text and a screenshot) is one event. */
function auctionHit(reads: ProofRead[]): RuleHit | null {
  const events = new Map<string, AuctionRead>();
  for (const r of reads) {
    const a = r.auction;
    if (!a) continue;
    const k = `${a.venue ?? ""}|${a.lot ?? ""}|${a.date ?? ""}|${a.lot || a.date ? "" : a.status ?? ""}`;
    const had = events.get(k);
    // Mirrors of one attempt: keep what each copy adds (a status one shot shows and the other cut off).
    events.set(k, had ? {
      ...had,
      status: had.status && a.status && had.status !== a.status ? "conflicting" : had.status ?? a.status,
      statusText: had.statusText && a.statusText && had.statusText !== a.statusText ? `${had.statusText} / ${a.statusText}` : had.statusText ?? a.statusText,
      amounts: [...had.amounts, ...a.amounts.filter((x) => !had.amounts.some((y) => y.type === x.type && y.usd === x.usd))],
      damage: [...new Set([...had.damage, ...a.damage])], damaged: had.damaged || a.damaged,
      document: had.document ?? a.document, brand: had.brand ?? a.brand, invoice: had.invoice || a.invoice,
    } : a);
  }
  const all = [...events.values()];
  if (!all.length) return null;
  // The most serious event leads: a branded sale document, then reported damage, then the rest.
  const lead = [...all].sort((x, y) => Number(!!y.brand) - Number(!!x.brand) || Number(y.damaged) - Number(x.damaged))[0];
  const venue = lead.venue ?? "an auction";
  const what = [lead.brand ? `${lead.brand} title document` : null, lead.damaged ? `${lead.damage.filter((d) => d).map((d) => d.toLowerCase()).join(" and ")} damage` : null].filter(Boolean).join(", ");
  const status = `${STATUS_SENTENCE[lead.status ?? "none"]}${lead.status === "not-sold" && lead.statusText && lead.statusText !== "not sold" ? ` (${lead.statusText.toLowerCase()})` : lead.status === "conflicting" && lead.statusText ? ` (${lead.statusText})` : ""}${lead.date && lead.status === "sold" ? ` on ${lead.date}` : ""}.`;
  const amounts = lead.amounts.length ? ` Amounts: ${lead.amounts.map((m) => amountWords(m, lead.status)).join("; ")}. A bid isn't what today's seller paid for the car.` : "";
  const condition = lead.damage.length
    ? lead.damaged
      ? ` It reports ${lead.damage.map((d) => d.toLowerCase()).join(" and ")} damage; it doesn't say how bad it was or whether it was repaired.`
      : ` It describes the condition as ${lead.damage.map((d) => d.toLowerCase()).join(", ")}.`
    : "";
  const doc = lead.document
    ? lead.brand
      ? ` The sale document reads "${lead.document}": a ${lead.brand} title brand at that sale.`
      : ` The sale document says "${lead.document}": the title at that sale, not proof of today's title.`
    : "";
  const invoice = all.some((e) => e.invoice) ? " An auction invoice shows someone paid at that sale; it doesn't show who sells the car today." : "";
  const others = all.filter((e) => e !== lead);
  const more = others.length ? ` You attached ${others.length} more auction record${others.length > 1 ? "s" : ""} for it: ${others.map((e) => `${e.venue ?? "auction"}${e.lot ? ` lot ${e.lot}` : ""}${e.date ? ` ${e.date}` : ""}, ${e.status ? STATUS_SENTENCE[e.status].replace(/^It says the car |^The car /, "").replace(/^It /, "") : "outcome not stated"}`).join("; ")}.` : "";
  const lot = lead.lot ? ` (lot ${lead.lot}${lead.date ? `, sale date ${lead.date}` : ""})` : "";
  const intro = `You attached a ${venue} record for this VIN${lot}. VinVerdict read the record you attached; it didn't check ${venue} itself. ${status}`;
  if (lead.brand || lead.damaged) {
    return {
      id: "proof-auction",
      action: "hide",
      title: `Auction record you attached: ${what}`,
      reason: `${intro}${condition}${doc}${amounts}${invoice}${more} Before going further, get the current title (does it still carry a brand?), the repair invoices for that damage and an independent inspection at a body shop you choose.`,
    };
  }
  return {
    id: "proof-auction-listed",
    action: "flag",
    title: "Auction listing found for this VIN",
    reason: `${intro}${condition}${doc}${amounts}${invoice}${more} Being at an auction isn't damage by itself. Current title status still needs verification: the paper title or an NMVTIS report.`,
  };
}

export function summarizeProof(proofs: Proof[], vin: string | null, listingMiles: number | null, car: CarId | null = null): ProofSummary {
  const all = ordered(proofs);
  const matches: Record<string, ProofMatch> = Object.fromEntries(all.map((p) => [p.id, proofMatch(p, vin, car)]));
  const minePs = all.filter((p) => counts(matches[p.id].match));
  const mine = minePs.map((p) => ({ ...p, read: readFor(p, vin) }));
  const report: Partial<ReportAnswers> = {};
  const from: ProofSummary["from"] = {};
  const hits: RuleHit[] = [];
  const name = (p: Proof) => SOURCE_NAME[p.read.source];

  // Damage: the worst report wins; say so if they disagree.
  const damages = mine.filter((p) => p.read.report.damage).map((p) => ({ d: p.read.report.damage!, who: name(p) }));
  if (damages.length) {
    const worst = damages.reduce((a, b) => (SEVERITY.indexOf(b.d) > SEVERITY.indexOf(a.d) ? b : a));
    report.damage = worst.d;
    from.damage = worst.who;
    const differ = damages.filter((x) => x.d !== worst.d);
    if (differ.length) {
      hits.push({
        id: "proof-reports-differ",
        action: "flag",
        title: "History reports disagree",
        reason: `${worst.who} shows ${DAMAGE_LABEL[worst.d].toLowerCase()}, but ${[...new Set(differ.map((x) => `${x.who} shows ${DAMAGE_LABEL[x.d].toLowerCase()}`))].join(" and ")}. Reports only know what was reported to them, so the worse one counts.`,
      });
    }
  }
  // One report saying both ("No accidents or damage reported" and "Structural damage reported"): the problem stands.
  const self = mine.find((p) => p.read.findings.some((f) => f.key === "damage-conflict"));
  if (self && !hits.some((h) => h.id === "proof-reports-differ")) {
    hits.push({
      id: "proof-reports-differ",
      action: "flag",
      title: `${name(self)} contradicts itself`,
      reason: `${self.read.findings.find((f) => f.key === "damage-conflict")!.label}.`,
    });
  }
  const titles = mine.filter((p) => p.read.report.title).map((p) => ({ t: p.read.report.title as ReportTitle, who: name(p) }));
  const branded = titles.find((x) => x.t === "branded") ?? titles[0];
  if (branded) {
    report.title = branded.t;
    from.title = branded.who;
  }
  const uses = mine.filter((p) => p.read.report.commercial !== undefined && p.read.report.commercial !== null);
  if (uses.length) {
    const risky = uses.find((p) => p.read.report.commercial === true);
    report.commercial = !!risky;
    from.commercial = name(risky ?? uses[0]);
  }

  const bad = (key: string) => mine.filter((p) => p.read.findings.some((f) => f.key === key && f.status === "bad"));
  const stolen = bad("theft");
  if (stolen.length) {
    const nicb = stolen.some((p) => p.read.source === "nicb");
    hits.push({ id: "proof-stolen", action: "hide", title: nicb ? "NICB: reported stolen" : `${name(stolen[0])}: theft reported`, reason: `${nicb ? "Your NICB VINCheck shows" : `The ${name(stolen[0])} report you attached shows`} a theft record for this VIN. Don't buy it; you can report the listing to local police.` });
  }
  const loss = bad("total-loss");
  if (loss.length) {
    const nicb = loss.some((p) => p.read.source === "nicb");
    hits.push({ id: "proof-total-loss", action: "hide", title: nicb ? "NICB: insurance total loss" : `${name(loss[0])}: insurance total loss reported`, reason: "An insurer wrote this car off (salvage record). Unless the title says salvage or rebuilt and the price reflects it, walk away." });
  }
  const flood = bad("flood");
  if (flood.length) {
    const f = flood[0].read.findings.find((x) => x.key === "flood")!;
    hits.push({ id: "proof-flood", action: "hide", title: f.label, reason: "Flood, fire and hail damage can hide problems that show up later (corrosion, wiring, mold). Get the repair records and an independent inspection, and check the title for a brand." });
  }
  const auction = auctionHit(mine.map((p) => p.read));
  if (auction) hits.push(auction);
  if (bad("odometer").length) {
    hits.push({ id: "proof-odometer", action: "hide", title: "History report: odometer problem", reason: "The report flags the odometer (rollback, not actual miles or a broken odometer). The real miles are unknown." });
  }
  const recalls = Math.max(-1, ...mine.map((p) => p.read.openRecalls ?? -1));
  if (recalls > 0) {
    hits.push({ id: "proof-open-recalls", action: "flag", title: `${recalls} open recall${recalls > 1 ? "s" : ""} on this car`, reason: "The recall lookup you attached shows repairs that haven't been done. They're free at the brand's dealer: ask the seller to get them done before you buy, or book them yourself." });
  }
  // A report's last odometer reading above the listing's miles means the miles went down.
  const odo = mine.map((p) => p.read.odometer).filter((o): o is NonNullable<typeof o> => !!o).sort((a, b) => b.miles - a.miles)[0];
  if (odo && listingMiles !== null && odo.miles - listingMiles >= 1_000) {
    hits.push({
      id: "proof-miles-lower",
      action: "flag",
      title: "Fewer miles than the history report",
      reason: `The report's last odometer reading is ${odo.miles.toLocaleString("en-US")}${odo.date ? ` (${odo.date})` : ""}, but the listing says ${listingMiles.toLocaleString("en-US")}. Miles never go down: check the dashboard yourself.`,
    });
  }
  // A record that may be this car's (its VIN partly hidden) and reports a problem: a question to settle, not a fact yet.
  const maybe = all.filter((p) => matches[p.id].match === "unconfirmed" && p.read.findings.some((f) => f.status === "bad"));
  if (maybe.length) {
    const p = maybe[0];
    hits.push({
      id: "proof-unconfirmed",
      action: "flag",
      title: "A record you attached may be this car's: confirm the VIN",
      reason: `${matches[p.id].why} It reports: ${p.read.findings.filter((f) => f.status === "bad").map((f) => f.label.replace(/\.$/, "")).join("; ")}. Compare the full VIN on the car with the record, then mark it as this car's record under "Check it yourself" to count it. Until then it isn't counted.`,
    });
  }

  const rating = Object.fromEntries(
    KINDS.map((k) => {
      const ps = mine.filter((p) => p.kind === k);
      return [k, rate(ps.flatMap((p) => p.read.findings.map((f) => f.status)), ps.length > 0)];
    }),
  ) as Record<ProofKind, CheckRating>;

  return {
    report, from, hits, rating, matches,
    otherVin: all.filter((p) => matches[p.id].match === "other" || matches[p.id].match === "review"),
    counted: mine.map((p) => ({ id: p.id, read: p.read })),
  };
}

/** A small, saveable copy (no images, no raw text) for the owner's My cars. */
export type SavedProof = { source: string; findings: { label: string; status: FindingStatus }[] }[];

export function savedProof(proofs: Proof[], vin: string | null, car: CarId | null = null): SavedProof {
  return proofs
    .filter((p) => forThisCar(p, vin, car))
    .map((p) => ({ ...p, read: readFor(p, vin) }))
    .filter((p) => p.read.findings.length)
    .slice(0, 12)
    .map((p) => ({ source: SOURCE_NAME[p.read.source], findings: p.read.findings.slice(0, 12).map((f) => ({ label: f.label.slice(0, 160), status: f.status })) }));
}

/** The page's verdict as the buyer sees it: the headline and the findings' titles. */
export type VerdictView = { title: string; findings: string[] };

/**
 * "What changed?" after an attachment, in one sentence: what the new items did to the result (changed it, left it as
 * it was, set aside as another car's, or waiting for the buyer to confirm). `before` is the verdict when they were
 * attached, `after` the verdict now. Null once none of them is attached any more.
 */
export function whatChanged(i: { added: Proof[]; matches: Record<string, ProofMatch>; before: VerdictView; after: VerdictView }): { text: string; tone: "changed" | "same" | "waiting" } | null {
  const { before, after } = i;
  if (!i.added.length) return null;
  const m = (p: Proof) => i.matches[p.id]?.match ?? "linked";
  const aside = i.added.filter((p) => m(p) === "other" || m(p) === "review");
  const waiting = i.added.filter((p) => m(p) === "unconfirmed");
  const counted = i.added.filter((p) => counts(m(p)));
  const fresh = after.findings.filter((f) => !before.findings.includes(f));
  const settled = before.findings.filter((f) => !after.findings.includes(f));
  const moved = before.title !== after.title;
  const result = moved
    ? `Your result changed from "${before.title}" to "${after.title}"${fresh.length ? `: ${fresh.slice(0, 2).join("; ")}` : ""}.`
    : `Your result stayed "${after.title}".${fresh.length ? ` New: ${fresh.slice(0, 2).join("; ")}.` : settled.length ? ` No longer open: ${settled.slice(0, 2).join("; ")}.` : ""}`;
  // The first sentence of why: the card and the banner below carry the rest.
  const first = (p: Proof) => (i.matches[p.id]?.why ?? "").split(/(?<=\.)\s/)[0];
  const asideText = aside.length === 1 ? first(aside[0]) || "It's another car's record." : aside.length ? `${aside.length} items are other cars' records.` : "";
  const waitText = waiting.length ? `${first(waiting[0])} It isn't counted until you confirm it's this car's record.`.trim() : "";
  if (counted.length) {
    return { text: [result, aside.length ? `Set aside: ${asideText}` : "", waitText].filter(Boolean).join(" "), tone: moved || fresh.length ? "changed" : "same" };
  }
  if (waiting.length) return { text: `${waitText} ${result}`, tone: "waiting" };
  return { text: `${asideText} ${result}`, tone: "same" };
}

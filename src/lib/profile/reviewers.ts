/**
 * Two reviewers over a car's observations (./evidence), the owner's profile section 4, roles 7 and 8. Pure.
 *
 * The evidence reviewer goes through every claim: who made it, how old it is, whether it names another VIN, whether it
 * only repeats something else, and what contradicts it.
 *
 * The skeptical reviewer looks for the strongest factual reason to reject the car, the alternative that was overlooked,
 * and what would show each to be wrong. It never sees the recommendation: its input has no place for one, and a deep
 * check's or a gate's conclusion is taken out before it reads. Something nobody recorded is a question, never a veto.
 */
import { bucketOf, GATE_READER, groupEvents, independentOrigins, OURS, sayOf, standing, tidy, type Observation } from "./evidence";
import type { BuyerPolicy } from "./policy";
import type { Range } from "./types";

export type EvidenceProblem = "wrong-vin" | "circular" | "stale" | "undated" | "future" | "unread" | "contradiction" | "seller-only" | "copy" | "bad-correction";
export type EvidenceIssue = { kind: EvidenceProblem; field: string; ids: string[]; text: string };
export type EvidenceReview = {
  /** What may be used: about this VIN, read, and not our own conclusion fed back. */
  usable: Observation[];
  issues: EvidenceIssue[];
  /** Per field, how many different record makers speak to it. */
  origins: Record<string, number>;
};

/** Fields a pick needs proof for, and so where a lone seller's word is worth saying. */
const PROOF_FIELDS = ["identity", "title", "accidents", "owners", "use", "auction", "service", "battery", "recalls"];

export function reviewEvidence(all: Observation[], vin: string | null, now: Date): EvidenceReview {
  const issues: EvidenceIssue[] = [];
  const say = (kind: EvidenceProblem, field: string, os: Observation[], text: string) => issues.push({ kind, field, ids: os.map((o) => o.id).sort(), text });
  const car = vin?.toUpperCase() ?? null;
  const usable: Observation[] = [];
  for (const o of tidy(all)) {
    if (o.scope !== "model" && o.vin && car && o.vin.toUpperCase() !== car) {
      say("wrong-vin", o.field, [o], `${o.origin}'s record is about another VIN, so it isn't used`);
      continue;
    }
    if (o.retrieval !== "ok" || o.value == null) {
      say("unread", o.field, [o], sayOf(o));
      continue;
    }
    // Our own check rests on the records already here: counting it again would make one source look like two.
    if (o.origin === OURS || o.extractor === GATE_READER) {
      say("circular", o.field, [o], "VinVerdict's own conclusion isn't a source");
      continue;
    }
    if (o.quotes && !o.adverse) say("circular", o.field, [o], `The ad quotes ${o.quotes}: that's the seller's word, not ${o.quotes}'s record`);
    const b = bucketOf(o, now);
    if (b === "expired") say("stale", o.field, [o], `${sayOf(o)} That's too old to rely on now.`);
    if (b === "undated") say("undated", o.field, [o], `${sayOf(o)} It gives no date.`);
    if (b === "future") say("future", o.field, [o], `${sayOf(o)} That date hasn't come yet.`);
    usable.push(o);
  }
  for (const field of [...new Set(usable.map((o) => o.field))].sort()) {
    const s = standing(usable, field);
    for (const r of s.refused) say("bad-correction", field, [r.by], `A correction isn't taken: ${r.why}`);
    // Different listings ask different prices and show slightly different miles: that isn't a conflict about the car.
    if (["offer", "miles", "fees", "charge", "listed", "reading"].includes(field)) continue;
    const clear = s.clear.filter((o) => o.scope !== "offer" && o.scope !== "seller");
    if (s.adverse.length && clear.length) say("contradiction", field, [...s.adverse, ...clear], `Records disagree about ${field}: ${sayOf(s.adverse[0])} ${sayOf(clear[0])} The bad news stands until a correction of it is on file.`);
    if (PROOF_FIELDS.includes(field) && !s.adverse.length && s.clear.length && !clear.length) say("seller-only", field, s.clear, `Only the seller says so about ${field}`);
  }
  for (const g of groupEvents(usable)) {
    const places = new Set(g.copies.map((o) => o.offer ?? o.url ?? ""));
    if (places.size > 1 && PROOF_FIELDS.includes(g.field)) say("copy", g.field, g.copies, `${g.copies[0].quotes ?? g.copies[0].origin}'s record shows on ${places.size} listings: it counts once`);
  }
  const origins = Object.fromEntries([...new Set(usable.map((o) => o.field))].sort().map((f) => [f, independentOrigins(usable, f).length]));
  return { usable, issues, origins };
}

// ---- the skeptic ----

/** Another car he could buy, by its own evidence and cost: never by its place in a ranking. */
export type Alternative = { id: string; name: string; delivered: Range | null; mpg: number | null; /** Nothing known against it. */ clean: boolean };
/** What the skeptic may see. The `never`s are the point: a decision, a gate or a rank doesn't type-check here. */
export type SkepticInput = {
  vin: string | null;
  evidence: Observation[];
  policy: BuyerPolicy;
  now: Date;
  delivered: Range | null;
  mpg: number | null;
  alternatives: Alternative[];
  decision?: never; outcome?: never; gates?: never; recommendation?: never; rank?: never; verdict?: never; tier?: never; pick?: never;
};
export type Reason = { field: string; text: string; evidence: string[]; disproof: string };
export type Challenge = {
  /** The strongest recorded fact against it. Only this can hold a car back. */
  reject: Reason | null;
  /** The biggest thing nobody has shown yet: a question to settle, with no veto. */
  doubt: Reason | null;
  alternative: { id: string; text: string; disproof: string } | null;
  /** Every other recorded fact against it. */
  also: Reason[];
};

/** Worst first. */
const SEVERITY = ["title", "identity", "accidents", "damage", "odometer", "seller-doubt", "auction", "use", "owners", "lien", "battery", "service", "recalls", "year", "body", "transmission", "mpg", "listed"];
const DISPROOF: Record<string, string> = {
  title: "The same record maker's newer record for this VIN that takes the brand back", identity: "A photo of the VIN on the dashboard that NHTSA decodes to the car in the ad", accidents: "A correction from the same record maker that names this VIN and this event",
  damage: "A correction from the same record maker that names this VIN and this event", odometer: "Dated readings from two record makers that only go up, and a photo of the odometer", "seller-doubt": "The seller's name on this car's title, and the car seen in person",
  auction: "The auction's own record that this VIN didn't sell", use: "A dated report by VIN that shows who used it, for the same years", owners: "A dated report by VIN that counts the owners before the seller", lien: "A lien release that names this VIN",
  battery: "A newer hybrid battery test under load, by VIN, with what was repaired in between", service: "Dated receipts for every item the maker's schedule asks for", recalls: "A dealer's paper that shows the recall repair on this VIN",
  year: "NHTSA's decode of the VIN", body: "NHTSA's decode of the VIN", transmission: "NHTSA's decode of the VIN or a photo of the shifter", mpg: "EPA's page for its exact version", listed: "The listing opened again and showing the car",
};
const NEEDED: { field: string; text: string }[] = [
  { field: "title", text: "No dated record by VIN shows a clean title" }, { field: "accidents", text: "No dated record by VIN says it was never in an accident" }, { field: "identity", text: "Nothing official ties this VIN to the car in the ad" },
  { field: "service", text: "No dated service record names the work done" }, { field: "battery", text: "No proven hybrid battery test is on file" }, { field: "auction", text: "No whole report shows whether it was sold at auction" },
  { field: "use", text: "No dated record says how it was used" }, { field: "owners", text: "No dated record counts its previous owners" }, { field: "recalls", text: "No dated check by VIN says whether a recall is open" },
];
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Facts over the policy's own limits, said by a record: against this buyer even when they're fine for another. */
function overLimits(all: Observation[], p: BuyerPolicy): Observation[] {
  return all.filter((o) => o.scope !== "offer" && typeof o.value === "number" && (
    (o.field === "owners" && ((o.unit === "previous owners" && o.value > p.priorOwnersMax) || (o.unit === "owners in all" && o.value - 1 > p.priorOwnersMax))) ||
    (o.field === "year" && o.value < p.modelYearMin) || (o.field === "mpg" && o.value < p.epaCombinedMpgMin)));
}

export function skeptic(i: SkepticInput): Challenge {
  const { usable } = reviewEvidence(i.evidence, i.vin, i.now);
  const fields = [...new Set(usable.map((o) => o.field))];
  const over = new Set(overLimits(usable, i.policy).map((o) => o.hash));
  const against = fields.flatMap((f) => standing(usable, f).adverse).concat(usable.filter((o) => over.has(o.hash)));
  const place = (f: string) => { const k = SEVERITY.indexOf(f); return k < 0 ? SEVERITY.length : k; };
  // A record before a seller's word; then the newest; never by what was read first.
  const firm = (o: Observation) => (o.scope === "offer" || o.scope === "seller" ? 1 : 0);
  const sorted = [...against].sort((a, b) => firm(a) - firm(b) || place(a.field) - place(b.field) || ((b.effectiveAt ?? "") < (a.effectiveAt ?? "") ? -1 : (b.effectiveAt ?? "") > (a.effectiveAt ?? "") ? 1 : a.hash < b.hash ? -1 : 1));
  const reasons = new Map<string, Reason>();
  for (const o of sorted) {
    const had = reasons.get(o.field);
    if (had) had.evidence.push(o.id);
    else reasons.set(o.field, { field: o.field, text: sayOf(o), evidence: [o.id], disproof: DISPROOF[o.field] ?? "A record by VIN that says otherwise" });
  }
  const [reject = null, ...also] = [...reasons.values()].map((r) => ({ ...r, evidence: [...new Set(r.evidence)].sort() }));
  const gas = usable.some((o) => o.field === "powertrain" && o.value === "none");
  const proven = (f: string) => standing(usable, f).clear.some((o) => o.scope !== "offer" && o.scope !== "seller" && ["fresh", "always"].includes(bucketOf(o, i.now)) && !/unproven/.test(String(o.value)));
  const open = NEEDED.find((x) => !(x.field === "battery" && gas) && !reasons.has(x.field) && !proven(x.field));
  const doubt = open ? { field: open.field, text: open.text, evidence: usable.filter((o) => o.field === open.field).map((o) => o.id).sort(), disproof: `${open.field === "identity" ? "NHTSA's decode of the VIN" : "Such a record, dated and naming this VIN"}` } : null;
  return { reject, doubt, alternative: overlooked(i), also };
}

/** A car that surely costs less at home and burns no more, whatever was recommended. */
function overlooked(i: SkepticInput): Challenge["alternative"] {
  const mine = i.delivered;
  if (!mine) return null;
  const better = i.alternatives.filter((a) => a.clean && a.delivered?.high != null && a.delivered.high < mine.low && (i.mpg == null || (a.mpg != null && a.mpg >= i.mpg)))
    .sort((a, b) => a.delivered!.high! - b.delivered!.high! || (a.id < b.id ? -1 : 1))[0];
  return better ? { id: better.id, text: `${better.name} costs ${usd(better.delivered!.high!)} at most at home, under this one's ${usd(mine.low)} at least, and nothing is known against it`, disproof: `A quote that puts it over ${usd(mine.low)} at home, or bad news about it` } : null;
}


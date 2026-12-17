/**
 * The public examples (/examples): five fictional cases run through the real code (the listing parser, the ad and
 * seller-reply rules, the decision, the price terms and the mileage hold), in the browser, with no lookup, no save and
 * no quota. Each figure that would come from an outside service is a fixed example value and says so. Pure.
 */

import { applyTold, toldReplies, type Told } from "@/lib/assistant/apply";
import { factsFromSentence } from "@/lib/assistant/facts";
import type { Analysis } from "@/lib/analyze";
import { decide, type Level } from "@/lib/decision";
import { mpgLine } from "@/lib/format";
import { EMPTY_REPORT } from "@/lib/history-report";
import { addonsOf, parseListing, termsTotals, type PriceTerms } from "@/lib/listing/parse";
import { normalizeText } from "@/lib/listing/text";
import { RULE_SOURCE, type SourceRef } from "@/lib/sources";
import { paymentAsk } from "@/lib/seller-demand";
import { checkReplies, milesReadings } from "@/lib/seller-replies";
import { buildVerdict } from "@/lib/verdict";
import { milesDispute, milesHoldText, paymentWarning } from "@/lib/verdict/full-check";

export type CaseId = "civic" | "accord" | "payment" | "inspection" | "camry";

const REPO = "https://github.com/amoghnellutla/VinVerdict/blob/main/";

export type CaseDef = {
  id: CaseId;
  title: string;
  /** What to try, in a sentence. */
  try: string;
  ad: string;
  /** One switch on the ad (the package's status, the EPA response), with its two labels. */
  toggle?: { label: string; on: string; off: string };
  /** Messages to send, in order: the visitor adds them one at a time (or writes their own). */
  messages?: string[];
  tests: { name: string; href: string }[];
};

const ACCORD = "2017 Honda Accord EX-L\n$13,900\n98,000 miles, clean title, no accidents\nPrivate seller in Princeton, NJ.";
export const CIVIC = `2020 Honda Civic LX
Garden Example Motors | Newark, NJ
48,211 miles
$249/mo for 72 months
$2,995 down payment
Was $18,995
Internet Price $16,995
The advertised price of $16,995 is the remaining balance AFTER a required down payment of $2,995. Documentation fee $799 extra. Tax and registration extra.
Mandatory dealer-installed protection package $1,495 not included in advertised price.`;
const CAMRY = `Used 2016 Toyota Camry Hybrid XLE FWD
Example Auto Group | San Jose, CA
107,886 mi
Hybrid: Gas/Electric
40 City / 38 Highway
$14,998
Accident or Damage Reported
Multiple Owners`;

export const CASES: CaseDef[] = [
  {
    id: "civic", title: "A dealer price that isn't the cash price",
    try: "Switch the protection package between mandatory and optional.",
    ad: CIVIC,
    toggle: { label: "Protection package", on: "Mandatory", off: "Optional" },
    tests: [{ name: "VV-048, 052, 069", href: `${REPO}src/lib/vv-master.test.ts` }, { name: "price terms", href: `${REPO}src/lib/vv-dec17.test.ts` }],
  },
  {
    id: "accord", title: "Two readings of the miles",
    try: "Add the seller's reading, then undo it.",
    ad: ACCORD,
    messages: ["Seller said: The odometer reads 198k, not 98k."],
    tests: [{ name: "VV-044 to 047, 061 to 067", href: `${REPO}src/lib/vv-master.test.ts` }],
  },
  {
    id: "payment", title: "Money asked for across two messages",
    try: "Send the request, then the condition.",
    ad: ACCORD,
    messages: ["Zelle me $75.", "Then I'll send you the address."],
    tests: [{ name: "VV-028, 049", href: `${REPO}src/lib/vv-dec17.test.ts` }],
  },
  {
    id: "inspection", title: "An inspection allowed, then withdrawn",
    try: "Send the three answers in order; undo the last one.",
    ad: ACCORD,
    messages: ["Seller said: No inspections, sorry.", "Seller said: Ok fine, you can bring your mechanic to look at it.", "Seller said: Actually no, no inspections."],
    tests: [{ name: "VV-041, 060", href: `${REPO}src/lib/vv-dec17.test.ts` }],
  },
  {
    id: "camry", title: "When the fuel-economy service is down",
    try: "Turn the EPA response off.",
    ad: CAMRY,
    toggle: { label: "EPA fuel data", on: "Available", off: "Unavailable" },
    tests: [{ name: "VV-013, 040", href: `${REPO}src/lib/listing/camry-facts.test.ts` }],
  },
];

/** The fixed example values that stand in for outside services. */
const EXAMPLE_ESTIMATE = { low: 12_000, high: 14_500, offer: 12_900 };
const EXAMPLE_EPA = "39 combined";

export type CaseView = {
  level: Level;
  levelTitle: string;
  /** The figure that matters for this case, with its label. */
  headline: { label: string; value: string };
  /** A breakdown (the Civic's charges), each line once. */
  lines: { label: string; amount: string; counted: boolean }[];
  findings: { id: string; title: string; reason: string; quote: string | null; source: SourceRef | null }[];
  /** For the developer view: the claims read from the ad and the messages, anonymized (no names, no VIN). */
  claims: string[];
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const offline = (text: string): Analysis => ({ text, listing: parseListing(text), vinCheck: null, decoded: null, vehicle: null, recalls: null, ratings: null, complaints: null, nhtsaVehicle: null, years: null, checkedAt: "2026-12-17", fuel: null, notices: [] }) as unknown as Analysis;

function breakdown(t: PriceTerms): CaseView["lines"] {
  const out: CaseView["lines"] = [{ label: t.down != null ? "Balance advertised after the required down payment" : "Advertised price", amount: usd(t.advertised), counted: true }];
  if (t.down != null) out.push({ label: "Required down payment", amount: `+${usd(t.down)}`, counted: true });
  if (t.fee) out.push({ label: "Documentation fee", amount: `+${usd(t.fee)}`, counted: true });
  for (const a of t.addons) {
    const name = a.label.replace(/\bgps\b/, "GPS");
    out.push({
      label: a.status === "required" ? `Mandatory ${name}` : a.status === "optional" ? `Optional ${name} (not added)` : a.status === "included" ? `${name} (already in the price)` : `${name} (status not given: ask)`,
      amount: a.status === "required" ? `+${usd(a.amount)}` : usd(a.amount),
      counted: a.status === "required",
    });
  }
  return out;
}

/** Runs one case on its ad, its switch and the messages sent so far. */
export function runCase(def: CaseDef, option: boolean, sent: string[]): CaseView {
  const ad = def.id === "civic" && !option ? def.ad.replace("Mandatory dealer-installed", "Optional dealer-installed") : def.ad;
  const told: Told[] = sent.map((reply, i) => ({ id: `m${i}`, label: "Seller said", reply, facts: factsFromSentence(reply) }));
  const a = applyTold(offline(ad), told);
  const listing = a.listing;
  const original = parseListing(ad);
  const replyHits = sent.length ? checkReplies(toldReplies(told), original) : [];
  const adHits = buildVerdict({ text: ad, listing: original, decoded: null } as Parameters<typeof buildVerdict>[0], {}, new Date("2026-12-17T12:00:00Z")).hits;
  const hits = [...adHits, ...replyHits];
  const d = decide({ hits, kind: "text", hasVin: !!listing.vin, hasPrice: listing.price != null || !!listing.priceTerms, decoded: false, recalls: null, report: EMPTY_REPORT, checklist: {}, listingStatesHistory: false, priced: false, price: null });

  let headline: CaseView["headline"];
  let lines: CaseView["lines"] = [];
  if (def.id === "civic" && listing.priceTerms) {
    const tt = termsTotals(listing.priceTerms);
    headline = { label: "Before tax and registration (required charges only)", value: `${usd(tt.total)}, ${usd(tt.over)} above the advertised ${usd(listing.priceTerms.advertised)}` };
    lines = breakdown(listing.priceTerms);
  } else if (def.id === "camry") {
    const line = mpgLine(option ? { mpg: EXAMPLE_EPA } : null, listing) ?? "No figure";
    headline = { label: "Fuel economy shown", value: option ? `${line}: a fixed example response, not a lookup` : line };
  } else {
    const dispute = milesDispute(hits);
    headline = paymentWarning(hits)
      ? { label: "Price guidance", value: `No offer while the payment warning stands. Example estimate ${usd(EXAMPLE_ESTIMATE.low)}–${usd(EXAMPLE_ESTIMATE.high)} kept as information only.` }
      : dispute
      ? { label: "Price guidance", value: `Paused. ${milesHoldText(dispute)}. Asking ${usd(listing.price ?? original.price ?? 0)} stays.` }
      : { label: "Price guidance (fixed example figures, not a lookup)", value: `Estimate ${usd(EXAMPLE_ESTIMATE.low)}–${usd(EXAMPLE_ESTIMATE.high)}, offer ${usd(EXAMPLE_ESTIMATE.offer)}` };
  }

  const claims: string[] = [];
  for (const x of addonsOf(normalizeText(ad))) claims.push(`ad: ${x.label} ${usd(x.amount)}, ${x.status}`);
  if (original.miles != null) claims.push(`ad: ${original.miles.toLocaleString("en-US")} miles`);
  sent.forEach((m, i) => {
    for (const r of milesReadings(m)) claims.push(`message ${i + 1}: ${r.km ? `${r.km.toLocaleString("en-US")} km = ` : ""}${r.value.toLocaleString("en-US")} miles, ${r.role}`);
    const p = paymentAsk(m);
    if (p) claims.push(`message ${i + 1}: payment asked, ${p.amount ? usd(p.amount) : "amount not given"}${p.method ? ` by ${p.method}` : ""}`);
  });

  return {
    level: d.level, levelTitle: d.title, headline, lines,
    findings: d.findings.map((f) => ({ id: f.id, title: f.title, reason: f.reason, quote: "quote" in f ? ((f as { quote?: string | null }).quote ?? null) : null, source: RULE_SOURCE[f.id.replace(/^msg-/, "")] ?? null })),
    claims,
  };
}

/** "Why did this change?": what's new, what's gone, and a level change, in plain words. */
export function whyChanged(before: CaseView, after: CaseView): string[] {
  const out: string[] = [];
  if (before.levelTitle !== after.levelTitle) out.push(`Verdict: ${before.levelTitle} → ${after.levelTitle}.`);
  if (before.headline.value !== after.headline.value) out.push(`${after.headline.label}: ${before.headline.value} → ${after.headline.value}.`);
  for (const f of after.findings) if (!before.findings.some((b) => b.id === f.id)) out.push(`New: ${f.title}.${f.quote ? ` From "${f.quote}".` : ""}`);
  for (const f of before.findings) if (!after.findings.some((x) => x.id === f.id)) out.push(`Gone: ${f.title}.`);
  return out;
}

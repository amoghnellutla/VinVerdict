/**
 * The report for any car Auto search found (Best so far fix, 2026-12-24): the same seven topics for a pick, a car still
 * being checked, one with bad news and one excluded, built only from what's stored and from the car's shared decision
 * (lib/searches/eligibility), so the report can never praise a car the board holds back. Pure.
 *
 * Each topic carries data or a precise limitation and its next step; nothing is stretched or invented: no safety
 * scores, no severity, no impact dates, no offer targets without evidence, no auction history from an empty search, no
 * warranty or battery verdicts. Money is worked in cents, then formatted.
 */
import { FEE_SOURCE_TEXT } from "@/lib/deal/fees";
import { carAgeYears, milesPerYear } from "@/lib/car-age";
import type { CostLine } from "@/lib/costs/nj";
import { carName } from "@/lib/deal/market";
import type { PriceCard } from "@/lib/deal/offers";
import { dateWords, type HistoryFacts } from "@/lib/evidence/history-facts";
import { REF } from "@/lib/sources";
import { confirmedWords, suspicious, type Decision, type Offer, type Outcome } from "./eligibility";
import { listingKey } from "./run-view";
import type { Reviewed } from "./review";

export type Row = { label: string; value: string; href?: string };
export type Topic = { id: "decision" | "value" | "mileage" | "history" | "auction" | "budget" | "dealer"; title: string; rows: Row[]; notes: string[]; next: string | null };
export type CarReport = {
  name: string;
  vin: string | null;
  /** What the report is built from, for "report revision": changes when any decided fact changes. */
  revision: string;
  at: string;
  /** Checks still pending or unavailable: the report says it's partial while there are any. */
  pending: string[];
  verdict: { outcome: Outcome; head: string; reasons: string[]; change: string };
  /** Its price, when something about it has to be confirmed first: apart from the history and the overall answer. */
  price: PriceCard | null;
  topics: Topic[];
  /** The ready-to-edit message to the seller: never sent by VinVerdict. */
  message: string;
};

export const OUTCOME_HEAD: Record<Outcome, string> = {
  best: "Worth pursuing",
  review: "Hold off on traveling",
  checking: "Not yet: a check is missing",
  excluded: "Skip",
  unavailable: "No longer available",
};
const HEAD_FOR: Partial<Record<Decision["code"], string>> = { "accident-rule": "Skip: outside your rules", "not-confirmed": "Not confirmed lately" };

const cents = (n: number) => Math.round(n * 100) / 100;
const usd = (n: number, c = false) => `$${cents(n).toLocaleString("en-US", { minimumFractionDigits: c ? 2 : 0, maximumFractionDigits: c ? 2 : 0 })}`;
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "listing";
  }
};
const day = dateWords;

/** One history summary's facts in words, each as stated ("4 accidents reported; 2 owners; taxi use; clean title reported"). */
function factsText(h: HistoryFacts): string {
  return [
    h.unread ? "a history summary is on the page but couldn't be read" : null,
    h.accidents != null && h.accidents > 0 ? `${h.accidents} accident${h.accidents === 1 ? "" : "s"} reported` : h.accidents === 0 ? "no accidents reported" : h.accidents === null ? "at least one accident reported" : null,
    h.damageReported ? "accident or damage reported" : null,
    h.structuralNone ? "no structural damage reported" : null,
    h.owners ? `${h.owners} owner${h.owners === 1 ? "" : "s"}` : null,
    h.use?.length ? `${h.use.join(", ")} use` : null,
    h.title ? `${h.title} title reported` : null,
  ].filter(Boolean).join("; ") || "nothing stated";
}

/** A dealer fee known in dollars, which the budget adds; null when none is, or the price already carries it. */
const addedFee = (c: Reviewed["car"]) => (c.feesIncluded || c.seller === "private" || !c.fee?.amount ? null : c.fee.amount);
const feeWords = (c: Reviewed["car"]) => {
  const n = addedFee(c);
  return c.feesIncluded ? "fees included" : n == null ? "fees not stated" : c.fee?.source === "cap" ? `plus a dealer fee of up to ${usd(n)}` : `plus a ${usd(n)} dealer fee`;
};

export type ReportInput = {
  r: Reviewed;
  decision: Decision;
  /** Other listings of this VIN (any site). */
  twins?: Reviewed[];
  /** The cars found by the same search, for comparables (this VIN and its other listings are left out here). */
  comps?: Reviewed[];
  /** The out-the-door lines for his state (lib/costs/outTheDoor), when his ZIP gives a state. */
  otd?: { state: string; lines: CostLine[]; total: number; /** Which inputs the state fees assume (lib/costs/nj `njAssumed`). */ assumed?: string | null } | null;
  /** The state he'd register it in, when there's no `otd`: only for the message. */
  state?: string | null;
  now?: Date;
};

export function carReport(i: ReportInput): CarReport {
  const { r, decision: d } = i;
  const now = i.now ?? new Date();
  const name = carName(r.car) || "This car";
  const vin = (r.vin ?? r.car.vin ?? null)?.toUpperCase() ?? null;
  const twins = (i.twins ?? []).filter((t) => t !== r && t.url !== r.url);
  // This listing, the ones folded into it and the same VIN's other listings, each link once.
  const listings = [r, ...(r.merged ?? []), ...twins].filter((x, k, all) => all.findIndex((y) => listingKey(y.url) === listingKey(x.url)) === k);
  const pending = d.checks.filter((c) => c.status === "missing" || c.status === "unavailable").map((c) => `${c.label}: ${c.text}`);
  const place = [r.car.city, r.car.state].filter(Boolean).join(", ");

  // --- 1. Decision ---
  const uses = d.checks.find((c) => c.id === "use");
  const verdict = {
    outcome: d.outcome,
    head: HEAD_FOR[d.code] ?? OUTCOME_HEAD[d.outcome],
    reasons: (d.concerns.length ? d.concerns : [d.reason]).slice(0, 3),
    change:
      d.outcome === "review" && d.code !== "accident" && d.code !== "web-damage" ? `${d.action}.`
        : d.outcome === "review" ? "Records showing the reported events were minor and properly repaired, a clean independent inspection, and a written out-the-door price."
        : d.outcome === "checking" ? `${d.action}.`
          : d.outcome === "best" ? "Any new accident or title record, or an inspection finding."
            : d.outcome === "excluded" ? "Only a change to your rules or a corrected record." : d.code === "gone" ? "The listing coming back." : "A search or your own look confirming it's still listed.",
  };
  const decision: Topic = {
    id: "decision",
    title: "Decision",
    rows: [
      { label: "Car", value: `${name}${vin ? `, VIN ${vin}` : ""}` },
      { label: "Asking", value: r.notPrice ? `Not stated. The ad shows ${usd(r.price)}, which can't be what this car costs` : `${usd(r.price)}${r.car.feesIncluded ? " (the listing says dealer fees are included)" : ""}`, href: r.url },
      { label: "Miles", value: r.car.miles != null ? `${r.car.miles.toLocaleString("en-US")} miles` : "Not stated" },
      { label: "Where", value: [place || null, r.car.dealer && !/\.(com|net)$/.test(r.car.dealer) ? r.car.dealer : null, r.car.seller === "private" ? "private seller" : "dealer"].filter(Boolean).join(", ") },
      { label: "Accident history", value: d.accident.text },
      { label: "Title", value: d.title.text },
      { label: "Prior use", value: uses?.status === "na" ? "Not reported" : uses?.text ?? "Not reported" },
      { label: "Offer last confirmed", value: `${confirmedWords(d.confirmedAt)} (when a search last read it)` },
    ],
    notes: [`${d.tally}.`],
    next: d.action,
  };

  // --- 2. Value: this VIN's own prices apart from other cars' ---
  // A suspicious repost of this VIN keeps its price to itself: listed below, out of this car's prices and the message.
  const reposts = listings.filter((x) => x !== r && suspicious(x));
  const own = listings.filter((x) => !reposts.includes(x)).map((x) => ({ site: host(x.url), price: x.price, fees: feeWords(x.car), seen: day(x.lastSeen), url: x.url }));
  // Offers he pasted from pages VinVerdict doesn't read itself: shown as his, with the day he pasted them.
  const pastes = listings.flatMap((x) => (x.track?.reports ?? []).filter((a) => !a.vin || a.vin === vin));
  for (const a of pastes) if (a.offer?.price != null && a.vin && !own.some((o) => o.site === a.offer!.site && o.price === a.offer!.price)) own.push({ site: a.offer.site, price: a.offer.price, fees: a.offer.feesIncluded ? "fees included" : "fees not stated", seen: `${day(a.at)}, pasted by you`, url: a.offer.url ?? r.url });
  const lo = Math.min(...own.map((o) => o.price));
  const askings = [...new Set(own.map((o) => usd(o.price)))];
  const dupes = new Set(listings.flatMap((x) => [x.url, ...x.alsoOn.map((a) => a.url)]).map(listingKey));
  const comps = (i.comps ?? []).filter((c) => (c.vin ?? c.car.vin ?? "").toUpperCase() !== vin && !dupes.has(listingKey(c.url)) && !c.alsoOn.some((a) => dupes.has(listingKey(a.url))) && c.car.year != null && Math.abs(c.car.year - (r.car.year ?? 0)) <= 1 && !c.car.miss);
  const sorted = comps.map((c) => c.price).sort((a, b) => a - b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null;
  const mil = comps.map((c) => c.car.miles).filter((m): m is number => m != null).sort((a, b) => a - b);
  const yrs = comps.map((c) => c.car.year!).sort((a, b) => a - b);
  const card = d.price.card;
  const valueRows: Row[] = card ? [...card.rows] : own.map((o) => ({ label: `This VIN on ${o.site}`, value: `${usd(o.price)}, ${o.fees}, seen ${o.seen}${o.price > lo ? ` (${usd(o.price - lo)} more than the lowest)` : ""}`, href: o.url }));
  for (const x of reposts) valueRows.push({ label: `A suspicious listing of this VIN on ${host(x.url)}`, value: `${usd(x.price)}, not counted: ${(x.flags.find((f) => f.level === "stop") ?? x.flags.find((f) => f.level === "check"))?.text ?? "its seller raises doubts"}`, href: x.url });
  if (median != null) valueRows.push({ label: "Other cars found by this search", value: `${comps.length} asking ${usd(sorted[0])} to ${usd(sorted[sorted.length - 1])}, middle ${usd(median)}; model years ${yrs[0]}${yrs[0] !== yrs[yrs.length - 1] ? `–${yrs[yrs.length - 1]}` : ""}${mil.length ? `, ${mil[0].toLocaleString("en-US")}–${mil[mil.length - 1].toLocaleString("en-US")} miles` : ""}; asking prices, not sales; trim, condition and history not matched` });
  else valueRows.push({ label: "Other cars found by this search", value: "Not enough similar cars to compare" });
  const valueNotes: string[] = [];
  if (d.price.charges > 0) valueNotes.push(`The ad adds required charges of ${usd(d.price.charges)} to its price (${(r.car.priceTerms?.charges ?? []).map((c) => `${c.label} ${usd(c.amount)}`).join(", ")}).`);
  if (askings.length > 1) valueNotes.push("Different sites showing different prices for one car isn't a price cut: fees, dates and terms may differ. Ask the seller which price is the cash price, and what it includes.");
  if (d.outcome !== "best" && r.below != null && r.below > 0 && !d.price.held && !d.price.doubt) valueNotes.push(`VinVerdict's typical price for its year and miles is about ${usd(r.below)} above ${addedFee(r.car) == null ? "this asking price" : "this price with its dealer fee"}, but that isn't a deal until the history, condition and fees are comparable.`);
  const value: Topic = { id: "value", title: "Value and negotiation", rows: valueRows, notes: [...valueNotes, "Offer estimate unavailable: no evidence yet supports a specific number for this car."], next: own.length > 1 ? "Ask for one itemized cash price." : null };

  // --- 3. Mileage and mechanical condition ---
  const readings = listings.filter((x) => x.car.miles != null).map((x) => ({ label: `${host(x.url)}, seen ${day(x.lastSeen)}`, value: `${x.car.miles!.toLocaleString("en-US")} miles`, href: x.url }));
  const mechRows: Row[] = readings.length ? readings : [{ label: "Odometer", value: "No reading stated yet" }];
  if (r.car.miles != null && r.car.year) {
    const age = carAgeYears(r.car.year, now);
    mechRows.push({ label: "Miles a year", value: `${milesPerYear(r.car.miles, r.car.year, now).toLocaleString("en-US")} (${r.car.miles.toLocaleString("en-US")} miles over ${age.toFixed(1)} years since Jan 1, ${r.car.year}, its model year; the same formula as your miles-a-year filter)` });
  }
  const hybrid = r.car.hybrid === true;
  const checksToAsk = [
    ...(hybrid ? ["A hybrid battery health test (state of health, a load test) by a hybrid-capable shop", "A brake and ABS scan, with any brake-booster service history"] : []),
    "Cooling system and service records",
    "The underside for corrosion and damage",
    ...(d.accident.state === "reported" || d.accident.state === "conflict" ? ["An independent collision-repair inspection: panel gaps, paint, welds, airbag and structural areas"] : []),
  ];
  const mech: Topic = {
    id: "mileage",
    title: "Mileage and mechanical condition",
    rows: [...mechRows, ...(r.breaksAsk ? [{ label: "What owners of this model year report", value: r.breaksAsk }] : [])],
    notes: [`Ask an independent shop for: ${checksToAsk.join("; ")}.`, "Model-year guidance is about the model, not this car: only a diagnosis says what this car has. Recalls: check this VIN on the maker's and NHTSA's lookups."],
    next: "Book an independent inspection before paying anything.",
  };
  mech.rows.push({ label: "Recalls for this VIN", value: "NHTSA recall lookup", href: REF.nhtsaRecalls.href });
  if (/^toyota$/i.test(r.car.make ?? "")) mech.rows.push({ label: "Maker's campaigns for this VIN", value: "Toyota recall lookup", href: "https://www.toyota.com/recall" });
  if (/^honda$/i.test(r.car.make ?? "")) mech.rows.push({ label: "Maker's campaigns for this VIN", value: "Honda recall lookup", href: "https://owners.honda.com/recalls" });

  // --- 4. History and ownership ---
  const histRows: Row[] = [{ label: "Accidents", value: d.accident.text }];
  for (const x of listings) {
    const h = x.car.history;
    if (!h || reposts.includes(x)) continue;
    const by = [h.provider ? `${h.provider} via ${host(x.url)}` : host(x.url), h.asOf ? `summary dated ${dateWords(h.asOf)}` : null, h.channel === "history-section" ? null : "the listing's own words"].filter(Boolean).join(", ");
    histRows.push({ label: by, value: factsText(h), href: x.url });
  }
  for (const a of pastes) histRows.push({ label: `${a.label[0].toUpperCase()}${a.label.slice(1)}, ${a.facts.asOf ? `dated ${dateWords(a.facts.asOf)}` : "no report date shown"}, read ${day(a.at)}${a.vin ? "" : ", no VIN in it"}`, value: `${factsText(a.facts)} (owner reviewed, not independently verified)`, ...(a.offer?.url ? { href: a.offer.url } : {}) });
  if (r.track?.history) histRows.push({ label: `Your history check, ${day(r.track.historyAt ?? r.track.at)}`, value: `${r.track.history === "clean" ? "Clean title, no accidents" : "Problem found"} (owner reviewed, not independently verified)` });
  const history: Topic = {
    id: "history",
    title: "History and ownership",
    rows: histRows,
    notes: [
      ...(d.accident.state === "reported" || d.accident.state === "conflict" ? ["The summary gives a count only: dates, impact areas, severity, airbags and structural findings are unknown, and so is whether repairs were done properly."] : []),
      ...(d.title.state === "summary" || d.title.state === "seller" ? ["A clean title in a summary is about the title brand only. It doesn't mean accident-free, and it isn't an inspected title document."] : []),
      ...(uses?.status === "concern" ? ["A use label (taxi, personal, non-personal) says nothing about when, for how long or how many miles; two that differ may describe different periods. Ask for the full report's use timeline."] : []),
    ],
    next: d.accident.state === "none" ? null : "Attach the full Carfax or AutoCheck for this VIN, or paste its text: the report shows which questions it answers.",
  };

  // --- 5. Auction trail ---
  const recs = (r.research?.records ?? []).filter((x) => x.auction);
  const auction: Topic = {
    id: "auction",
    title: "Auction trail",
    rows: recs.length
      ? recs.map((x) => ({ label: x.site, value: [x.date ? `dated ${x.date}` : "date not shown", x.miles != null ? `${x.miles.toLocaleString("en-US")} miles` : null, x.price != null ? `${usd(x.price)} (as shown: bid, reserve or sale not established)` : null, x.doc ? `${x.doc.state} ${x.doc.kind}` : null].filter(Boolean).join(", ") }))
      : [{ label: "Public auction records", value: r.research ? `None found by VinVerdict's web search (${r.research.seen ?? 0} page${(r.research.seen ?? 0) === 1 ? "" : "s"} showed this VIN, ${day(r.research.at)})` : "Not searched yet" }],
    notes: ["Not finding a public auction record doesn't establish that the car was never auctioned or damaged: dealer-only auction records aren't public."],
    next: "Ask the dealer whether it was bought at auction, with the lot's condition report.",
  };

  // --- 6. Real budget ---
  const budget: Topic = i.otd
    ? {
      id: "budget",
      title: "Real budget",
      rows: [
        ...i.otd.lines.filter((l) => l.amount > 0).map((l) => ({ label: l.label, value: `${usd(l.amount, true)}${l.note ? ` (${l.note})` : ""}` })),
        { label: `Estimated out the door in ${i.otd.state}`, value: usd(i.otd.total, true) },
      ],
      notes: [
        r.car.feesIncluded ? "The listing says its price includes dealer fees, so none are added; confirm in the written quote."
          : addedFee(r.car) == null ? r.car.seller === "private" ? "A private sale: no dealer fees." : "Dealer fees aren't stated, so none are added: ask for them in the written quote."
          : `Includes a ${usd(addedFee(r.car)!)} dealer fee (${FEE_SOURCE_TEXT[r.car.fee!.source]}); confirm it in the written quote.`,
        ...(d.price.unsettled || d.price.doubt ? [`Worked from this listing's ${usd(r.price)}. Its price isn't settled, so this total isn't either.`] : []),
        ...(i.otd.assumed ? [i.otd.assumed] : []),
        "Not included: transport or travel, insurance, financing, an inspection (usually $100–250, paid to your shop) and any repair reserve you choose to keep (your money, not a dealer charge).",
        "Tax and state fees are estimates from the state's published rates; only an itemized quote is a price.",
      ],
      next: "Ask for an itemized cash out-the-door quote for your state.",
    }
    : { id: "budget", title: "Real budget", rows: [{ label: "Out the door", value: "Add your ZIP to a search to estimate tax and state fees" }], notes: [], next: "Ask for an itemized cash out-the-door quote." };

  // --- 7. Dealer request and sources ---
  const asks: string[] = [];
  if (d.accident.state === "reported" || d.accident.state === "conflict") asks.push("the full history report and the collision repair invoices");
  else if (d.accident.state !== "none") asks.push("the full Carfax or AutoCheck report");
  if (uses?.status === "concern") asks.push(d.use.conflict ? "how the car was used before (the listings differ)" : "when and how the car was used before");
  asks.push(`an itemized cash out-the-door quote${i.otd ?? i.state ? ` for ${i.otd?.state ?? i.state} registration` : ""}`);
  const stock = listings.filter((x) => !reposts.includes(x)).map((x) => /\bstock\s*#?\s*([A-Z0-9-]{3,12})\b/i.exec(x.car.adText ?? "")?.[1]).find(Boolean);
  const priceQ = !card && askings.length > 1 ? ` I saw ${askings.join(" and ")} online. What explains the difference?` : "";
  const which = `${stock ? `stock ${stock}` : `the ${name}`}${vin ? ` (VIN ${vin})` : ""}`;
  const message = `${card ? `Hi, is ${which} available for a cash purchase? ${card.shows}` : `Hi, I'm looking at ${which}.`} Can you send ${asks.length > 1 ? `${asks.slice(0, -1).join(", ")} and ${asks[asks.length - 1]}` : asks[0]}${card?.confirm ? `${asks.length > 1 ? "," : ""} and confirm ${card.confirm}` : ""}?${priceQ} Would you allow an independent ${d.accident.state === "reported" || d.accident.state === "conflict" ? "collision and " : ""}${hybrid ? "hybrid " : ""}inspection?`;
  const dealer: Topic = {
    id: "dealer",
    title: "Dealer request and sources",
    rows: [
      ...listings.map((x) => ({ label: `Listing on ${host(x.url)}`, value: `first seen ${day(x.firstSeen)}, last seen ${day(x.lastSeen)}`, href: x.url })),
      ...(r.pageAside ? [{ label: "The dealer's own page", value: `Not used. ${r.pageAside}.` }] : []),
      ...(r.dealerReport ? [{ label: `The dealer's free ${r.dealerReport.label}`, value: "linked from its listing", href: r.dealerReport.url }] : []),
      { label: "Title and theft check", value: REF.nicbVincheck.name, href: REF.nicbVincheck.href },
      { label: "Title history", value: REF.nmvtis.name, href: REF.nmvtis.href },
    ],
    notes: ["Edit the message before sending it: VinVerdict never contacts sellers."],
    next: null,
  };

  const revision = fnv([d.outcome, d.code, d.confirmedAt, d.use.labels.join(","), ...pastes.map((a) => a.at), d.accident.state, d.accident.count ?? "", d.title.state, ...d.concerns, ...(card ? [card.estimate] : []), ...listings.map((x) => `${x.url}|${x.price}|${x.lastSeen}`)].join("·"));
  return { name, vin, revision, at: now.toISOString(), pending, verdict, price: card, topics: [decision, value, mech, history, auction, budget, dealer], message };
}

/** A short, stable revision id (FNV-1a, hex): the same facts give the same id. */
function fnv(t: string): string {
  let h = 0x811c9dc5;
  for (let k = 0; k < t.length; k++) {
    h ^= t.charCodeAt(k);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * A review card's words (app/searches Best so far), biggest concern first, one line each: what's reported, prior use,
 * the title and what a summary can't say, this VIN's own prices with what each includes, and what to ask for. A lower
 * price elsewhere is never a "price cut", and a gap is never put down to a particular fee.
 */
export type ReviewCard = { concern: string; use: string | null; title: string; price: string; /** Shown instead of `price` when there's something to confirm about it. */ offers: PriceCard | null; action: string; sources: string | null; message: string };
const accidentAsk = (d: Decision) => `Ask for the full history, collision repairs${d.use.taxiFrom || d.use.conflict ? ", use timeline" : ""} and itemized cash quote.`;

export function reviewCard(i: { r: Reviewed; decision: Decision; twins?: Reviewed[]; state?: string | null }): ReviewCard {
  const { decision: d } = i;
  const hurt = d.accident.state === "reported" || d.accident.state === "conflict";
  // The summary's own "(AutoCheck, Oct 24, 2026)" moves to the sources line.
  const bare = (t: string) => t.replace(/ \([^)]*\)$/, "");
  const taxi = d.use.taxiFrom && d.code !== "taxi" ? `${d.use.taxiFrom}${hurt ? " also" : ""} flags taxi use.` : null;
  const use = [taxi, d.use.conflict && d.code !== "use-conflict" ? "Prior-use labels differ across sites." : null].filter(Boolean).join(" ") || null;
  // Who says so, always: a record or a history summary by name and date, or only the seller.
  const title = [d.title.state === "seller" ? "The seller says the title is clean; no record yet." : `${d.title.text}.`, hurt ? "Accident severity and repair quality unknown." : d.accident.state === "none" ? null : `${bare(d.accident.text)}.`].filter(Boolean).join(" ");
  const offers = [...d.price.offers].sort((a, b) => a.price - b.price || Number(b.feesIncluded) - Number(a.feesIncluded));
  const words = (o: Offer) => (o.feesIncluded ? `${usd(o.price)} with dealer fees included` : o.fee != null ? `${usd(o.price + o.fee)} with the ${usd(o.fee)} dealer fee` : i.r.car.seller === "private" && o === d.price.offers[0] ? `${usd(o.price)} asking, private sale` : null);
  const [low, ...rest] = offers.filter((o, k) => offers.findIndex((x) => x.price === o.price) === k);
  const price = [
    `${words(low) ?? `${usd(low.price)} before undisclosed charges`}.`,
    ...rest.slice(0, 1).map((o) => `Another listing showed ${words(o) ?? `${usd(o.price)}, fees not stated`}.`),
  ].join(" ");
  return {
    concern: `Hold off on traveling. ${hurt ? bare(d.accident.text) : d.reason}.`,
    use,
    title,
    price,
    offers: d.price.card,
    // Out by his "no accidents" rule: still what to ask for if he wants it anyway (the list it sits in names the rule).
    action: d.code === "accident-rule" ? accidentAsk(d) : `${d.action}.`,
    sources: d.accident.sources.length ? `History from ${d.accident.sources.join("; ")}` : null,
    message: carReport({ r: i.r, decision: d, twins: i.twins, state: i.state }).message,
  };
}

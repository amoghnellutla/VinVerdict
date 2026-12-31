/**
 * Answers VinVerdict gives from the page itself, with no AI: what's still open, the
 * price, the message to the seller, recalls, the history report, the auction. Pure.
 * Each answer carries actions (buttons) that take the person to the next step.
 */

import { dealAnswer, type Lever } from "./deal";
import type { SellContext } from "./sell";
import { milesPerYear } from "@/lib/car-age";
import type { BatteryLeft } from "@/lib/deal/battery";
import { fitCheck, rulesFromQuestion, type BuyerRules, type Fit, type FitCar } from "@/lib/rules/rules";
import { ruleFacts, type Fact } from "@/lib/verdict/evidence";

export type Action =
  | { kind: "go"; label: string; target: "#verdict" | "#price-check" | "#check-yourself" | "#history-report" | "#before-you-buy" | "#listing-history" | "#safety" | "#costs" | "#dealer-numbers" }
  | { kind: "link"; label: string; href: string }
  | { kind: "attach"; label: string }
  | { kind: "copy"; label: string; text: string }
  /** A screenshot VinVerdict couldn't place: the person says what it is. */
  | { kind: "as"; label: string; as: "chat" | "report" | "listing"; text: string; name: string }
  /** A message read as the seller's that the person says was their own: the item it added is undone. */
  | { kind: "mine"; label: string; told: string }
  /** Whether his own mechanic saw the car: only the yes records a clean inspection. */
  | { kind: "inspected"; label: string; yes: boolean; quote: string };

export type Reply = { text: string; points: string[]; actions: Action[]; quote?: string; next?: string[]; /** The one thing to do next, in code's words. */ step?: string };

/** What the page knows right now (built in Result from the same state the sections use). */
export type PageContext = {
  car: string;
  vin: string | null;
  make: string | null;
  verdict: { title: string; text: string };
  stops: string[];
  checks: string[];
  unknowns: string[];
  price: number | null;
  /** The dealer's fee the ad adds on top of the price (Autotrader "Dealer Fee + $799"), or 0. */
  dealerFee?: number;
  /** The evidence pack (lib/verdict/evidence.ts): what the AI analyst answers from. */
  facts?: Fact[];
  /** The owner's rules (Settings → My rules), and the car's facts to check them against. */
  rules?: BuyerRules | null;
  fitCar?: FitCar | null;
  /** Why every price figure waits (the miles are disputed), or null: the asking price stays, nothing else is priced. */
  priceHold?: string | null;
  /** The ad's own mileage, before anything told: what a seller's different reading is weighed against. */
  adMiles?: number | null;
  /** Price estimate, when the price check ran. */
  estimate: { low: number; high: number; label: string | null; open: number | null; walk: number | null; basis?: string; /** How sure the range is ("low": said with it). */ confidence?: "high" | "medium" | "low" } | null;
  auctionSold: number | null;
  auctionDate: string | null;
  /** The cheapest other listing of this VIN (listing history), for negotiating. */
  otherListing: { seller: string; price: number } | null;
  /** Findings that give the buyer leverage (id for how to say it to the seller, title for the buyer). */
  leverage: Lever[];
  /** Can the listing be trusted, and is it safe to pay? Serious warnings (scam patterns) and things to check. */
  trust: { stops: string[]; checks: string[] };
  /** Who's selling, from the ad and the listing data. */
  seller: { name: string | null; type: "dealer" | "private" | "unknown"; place: string | null; listings: number | null; sellers: string[] };
  /** Bad news about the car's history from listing data (an accident, fleet use…), before any report. */
  feedHistory: string[];
  /** The miles, the car's age in whole years and its model year (lib/car-age works out the miles a year: one rule everywhere). */
  mileage: { miles: number | null; age: number | null; year?: number | null };
  /**
   * Owner complaints to NHTSA, from one source: the hybrid's own list (lib/breaks, `who` names it) when there is one, else
   * NHTSA's list for the model year. And known issues for this year and engine.
   */
  problems: { complaints: number | null; top: { area: string; count: number; /** When owners mostly reported it, against this car's miles. */ when?: string | null }[]; known: string[]; who?: string | null };
  /** What's left of the maker's hybrid battery warranty (lib/deal/battery), or null when there's nothing published. */
  battery?: BatteryLeft | null;
  /** The yearly cost panel: value lost, tax and fees, plus fuel and upkeep when known (`running`). */
  perYear?: { total: number; running: number | null; miles: number; years: number } | null;
  /** Each recall for the model: the part, the risk and the fix, in NHTSA's words. */
  recallList?: { part: string; risk: string; fix: string }[];
  /** What the inspection list says to check on this car. */
  inspect?: string[];
  /** What the seller's replies showed (pasted or told), with a safe reply to send for each. */
  replyTips: { title: string; suggest: string | null }[];
  priced: boolean;
  historyRead: boolean;
  /** The dealer's free Carfax link, if there is one. */
  carfax: string | null;
  recalls: number | null;
  recallLookup: string | null;
  /** Selling their own car ("It's mine: what's it worth?"): the seller's view, or null when buying. */
  sell?: SellContext | null;
  /** What the buyer said their own mechanic found. */
  inspection?: { status: "passed" | "issues"; note: string } | null;
  /** What the model year's recalls are about, grouped by part ("fuel pump (3 recalls); brakes"), or null. */
  recallAreas?: string | null;
  /** Whether a recall check for this VIN has been added (so which are open is known). */
  recallsChecked?: boolean;
  /** NHTSA crash-test stars for the model year: null when they couldn't be loaded, [] when NHTSA didn't rate it. */
  crash?: { version: string; overall: number | null; front: number | null; side: number | null; rollover: number | null }[] | null;
  /** The free NICB VINCheck for this VIN (theft, insurance total loss), or null. */
  nicbLink?: string | null;
  sellerMessage: string;
  dealer: boolean;
  /** Out the door, as the costs section works it out now. */
  otd: { total: number; state: string; inspection: number } | null;
  /** EPA fuel economy and yearly fuel + upkeep, as the costs section shows it. */
  fuel: { label: string; mpg: string; perYear: number; perMonth: number } | null;
};

const $ = (n: number) => `$${n.toLocaleString("en-US")}`;

/** Free price guides a person can look the car up on and quote back (the same ones the price section lists). */
export const GUIDE_LINKS = { edmunds: "https://www.edmunds.com/appraisal/" };

const FOLLOW: Record<string, string[]> = {
  overview: ["What should I offer?", "Is this a scam?"],
  next: ["What should I offer?", "Is this a scam?"],
  price: ["What should I offer?", "How much out the door?"],
  offer: ["What should I ask the seller?", "What should I check when I see it?"],
  seller: ["What should I offer?", "What should I check when I see it?"],
  scam: ["What's next?", "Who is the seller?"],
  who: ["Is this a scam?", "What should I ask the seller?"],
  history: ["Any recalls?", "What are common problems?"],
  recalls: ["What are common problems?", "What's next?"],
  problems: ["What should I check when I see it?", "Any recalls?"],
  miles: ["What are common problems?", "What should I offer?"],
  visit: ["What should I offer?", "How much out the door?"],
  costs: ["What should I offer?", "What's the gas mileage?"],
  fuel: ["How much out the door?", "What are common problems?"],
  auction: ["What should I offer?", "What's next?"],
  safety: ["Any recalls?", "What are common problems?"],
};

/** Two questions that naturally come next (never the offer on a listing with serious warnings). */
export function followUps(intent: string, c: PageContext): string[] {
  if (c.trust.stops.length) return intent === "scam" ? ["What's next?", "Who is the seller?"] : ["Is this a scam?", "What's next?"].filter((q) => !(intent === "next" && q === "What's next?"));
  return (FOLLOW[intent] ?? FOLLOW.next)
    .filter((q) => !(q === "What should I offer?" && !c.price && !c.estimate && !c.auctionSold))
    // Already inspected: seeing it isn't the next step any more.
    .filter((q) => !(q === "What should I check when I see it?" && c.inspection));
}

/** The safe way to pay for a used car, said the same way everywhere. */
const SAFE_PAY = [
  "Don't send any money, deposit or gift card before you've seen the car.",
  "See the car, its title and the seller's ID in person; the names must match.",
  "Pay at a bank (cashier's check) or at the dealer's office, never by gift card, wire or payment app.",
];

function nextSteps(c: PageContext): { points: string[]; actions: Action[] } {
  const points: string[] = [];
  const actions: Action[] = [];
  if (c.trust.stops.length) {
    return {
      points: [SAFE_PAY[0], "Report the ad to the site it's on, and don't share your personal details.", "If you still want this model, check another listing here instead."],
      actions: [{ kind: "go", label: "See the warnings", target: "#verdict" }],
    };
  }
  if (!c.historyRead) {
    points.push(c.carfax ? "Open the dealer's free Carfax and add it here (paste it or attach a screenshot): accidents, owners and title change everything." : "Get the Carfax or AutoCheck and add it here (paste it or attach a screenshot).");
    if (c.carfax) actions.push({ kind: "link", label: "Open the free Carfax", href: c.carfax });
    actions.push({ kind: "attach", label: "Add a history report (PDF, Word or screenshot)" });
  }
  if (!c.priced && c.vin) {
    points.push("Run the price check for an estimate from similar cars nearby.");
    actions.push({ kind: "go", label: "Run the price check", target: "#price-check" });
  }
  if (c.recalls && c.recallLookup) {
    points.push(c.recalls === 1 ? "Check whether the recall for this model year is still open on this exact car." : `Check which of the ${c.recalls} recalls for this model year are still open on this exact car.`);
    actions.push({ kind: "link", label: "Open the recall lookup", href: c.recallLookup });
  }
  points.push("Send the seller the questions VinVerdict wrote, then have your own mechanic inspect it before you pay.");
  actions.push({ kind: "go", label: "See the questions to ask", target: "#before-you-buy" });
  return { points: points.slice(0, 4), actions: actions.slice(0, 4) };
}

/** "is 100k miles a lot?": the miles the person asked about, or null. */
function askedMiles(q: string): number | null {
  const m = /\b(\d{1,3}(?:,\d{3})+|\d{4,6}|\d{1,3}(?:\.\d)?\s?k)\s*(?:miles|mi)\b/i.exec(q);
  if (!m) return null;
  const raw = m[1].replace(/,/g, "").replace(/\s/g, "");
  const n = /k$/i.test(raw) ? Math.round(parseFloat(raw) * 1_000) : Number(raw);
  return n >= 1_000 && n < 1_000_000 ? n : null;
}

const NO_RULES: BuyerRules = { maxAsking: null, cleanTitle: false, noAccidents: false, models: [], preferColor: null };
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

/** The car against his rules plus any condition the question states; null when there are neither. */
export function fitFor(c: PageContext, question: string): Fit | null {
  if (!c.fitCar) return null;
  const base = c.rules ?? NO_RULES;
  const rules = rulesFromQuestion(question, base);
  if (!c.rules && JSON.stringify(rules) === JSON.stringify(base)) return null;
  return fitCheck(rules, c.fitCar);
}

/**
 * The page's answer, led by the buyer's rules: his own (Settings) plus any condition the question states ("for a
 * clean-title, no-accident buyer under $15k"). A broken rule is the first thing said, never left out; a rule that
 * can't be checked yet is said as not known.
 */
export function answerIntent(intent: string, c: PageContext, question = ""): Reply {
  const r = answerFromPage(intent, c, question);
  if (!["price", "offer", "overview"].includes(intent)) return r;
  const fit = fitFor(c, question);
  if (!fit?.items.length) return r;
  const unmet = fit.items.filter((i) => i.status === "unmet");
  const unknown = fit.items.filter((i) => i.status === "unknown");
  const whose = c.rules ? "your rules" : "what you asked for";
  const list = (xs: typeof unmet) => xs.map((i) => `${i.rule}: ${lowerFirst(i.detail)}`).join("; ");
  if (!unmet.length && !unknown.length) return { ...r, points: [`It meets ${whose}: ${list(fit.items)}.`, ...r.points] };
  const lead = unmet.length ? `No, not for ${whose}. ${list(unmet)}.` : `Not confirmed for ${whose} yet. ${list(unknown)}.`;
  return { ...r, text: lead, points: [...(unmet.length && unknown.length ? [`Not known yet: ${list(unknown)}.`] : []), r.text, ...r.points] };
}

/**
 * The evidence pack for a question: the page's facts, with the rule facts redone for the conditions the question
 * states ("for a clean-title, no-accident buyer under $15k") on top of the owner's own rules.
 */
export function factsForQuestion(c: PageContext, question: string): Fact[] {
  const facts = c.facts ?? [];
  if (!c.fitCar) return facts;
  const base = c.rules ?? NO_RULES;
  const rules = rulesFromQuestion(question, base);
  const asked = JSON.stringify(rules) !== JSON.stringify(base);
  if (!c.rules && !asked) return facts;
  return [...ruleFacts(fitCheck(rules, c.fitCar), !c.rules), ...facts.filter((f) => !f.id.startsWith("rule:"))];
}

function answerFromPage(intent: string, c: PageContext, question = ""): Reply {
  const steps = nextSteps(c);
  // Disputed miles: no estimate, offer or walk-away from any source until they're proven (the page's price row says the same).
  if ((intent === "offer" || intent === "price") && c.priceHold) {
    return {
      text: `Price on hold. ${c.priceHold.replace(/^./, (x) => x.toUpperCase())}.`,
      points: [
        ...(c.price ? [c.dealerFee ? `Asking price: ${$(c.price + c.dealerFee)} (${$(c.price)} + ${$(c.dealerFee)} dealer fee).` : `Asking price: ${$(c.price)}.`] : []),
        "Ask the seller for a photo of the dashboard with the car running; once the miles are settled, the estimate and an offer come back.",
      ],
      actions: [{ kind: "go", label: "See the verdict", target: "#verdict" }],
    };
  }
  switch (intent) {
    case "offer": {
      const d = dealAnswer({
        car: c.car, asking: c.price, dealerFee: c.dealerFee, auctionSold: c.auctionSold, auctionDate: c.auctionDate,
        estimate: c.estimate ? { low: c.estimate.low, high: c.estimate.high, open: c.estimate.open, walk: c.estimate.walk, basis: c.estimate.basis } : null,
        otherListing: c.otherListing, leverage: c.leverage, dealer: c.dealer,
        scam: c.trust.stops, concerns: c.trust.checks, inspection: c.inspection ?? null,
      });
      if (!d.message) return { text: d.text, points: d.points, actions: [{ kind: "go", label: "See the warnings", target: "#verdict" }] };
      const noBasis = !c.estimate && !c.auctionSold;
      return {
        text: d.text,
        quote: d.message,
        points: noBasis ? [...d.points, "For a number to offer, run the price check, or tell me an Edmunds value (\"Edmunds private party 12,500\")."] : d.points,
        actions: [
          { kind: "copy", label: "Copy the message", text: d.message },
          ...(!c.priced && c.vin ? [{ kind: "go" as const, label: "Run the price check", target: "#price-check" as const }] : []),
          ...(noBasis ? [{ kind: "link" as const, label: "Edmunds appraisal", href: GUIDE_LINKS.edmunds }] : []),
        ],
      };
    }
    case "price": {
      const points: string[] = [];
      if (c.estimate) {
        points.push(`Estimate from similar cars: ${$(c.estimate.low)}–${$(c.estimate.high)}${c.estimate.label ? ` (${c.estimate.label})` : ""}.`);
        if (c.estimate.open && c.estimate.walk) points.push(`Open at ${$(c.estimate.open)}; walk away above ${$(c.estimate.walk)}.`);
      }
      if (c.auctionSold) points.push(`It sold at a dealer auction for ${$(c.auctionSold)}: that's a wholesale price, what a dealer paid before fees and reconditioning, not a retail price you can expect to pay.`);
      if (c.estimate && c.price && c.trust.stops.length) {
        return {
          text: c.price < c.estimate.low
            ? `${$(c.price)} is far below similar cars (${$(c.estimate.low)}–${$(c.estimate.high)}), and there are serious warning signs: a price this low is the bait. Don't pay anything.`
            : `Similar cars: ${$(c.estimate.low)}–${$(c.estimate.high)}. But the price doesn't matter yet: there are serious warning signs, so don't pay anything.`,
          points: [`What VinVerdict found: ${c.trust.stops.slice(0, 4).join("; ")}.`],
          actions: [{ kind: "go", label: "See the warnings", target: "#verdict" }],
        };
      }
      if (c.estimate && c.price) {
        const e = c.estimate;
        const basis = e.basis ?? "similar cars";
        const comps = basis === "similar cars";
        const where = c.price > e.high ? `${$(c.price - e.high)} above ${comps ? "similar cars" : `the range from ${basis}`} (${$(e.low)}–${$(e.high)})`
          : c.price < e.low ? `${$(e.low - c.price)} below ${comps ? "similar cars" : `the range from ${basis}`} (${$(e.low)}–${$(e.high)})`
          : `within ${comps ? "what similar cars ask" : `the range from ${basis}`} (${$(e.low)}–${$(e.high)})`;
        const head = `${e.label ? `${e.label}: ` : ""}${$(c.price)} is ${where}.`;
        const rest = points.filter((x) => !x.startsWith("Estimate from"));
        if (c.price < e.low) rest.push("Below the range usually has a reason: check the history and get an inspection before you pay.");
        if (!comps) rest.push("That's from one guide value and wasn't compared with cars for sale: run the price check to see what similar cars ask nearby.");
        return { text: head, points: rest, actions: [{ kind: "go", label: "See the price details", target: "#price-check" }] };
      }
      if (c.price) points.push(c.dealerFee ? `Asking price: ${$(c.price + c.dealerFee)} (${$(c.price)} + ${$(c.dealerFee)} dealer fee).` : `Asking price: ${$(c.price)}.`);
      return c.estimate
        ? { text: "Here's the price, from this page:", points, actions: [{ kind: "go", label: "See the price details", target: "#price-check" }] }
        : {
            text: "VinVerdict hasn't priced it yet.",
            points: [
              ...points,
              ...(c.vin ? ["Run the price check for an estimate from similar cars nearby (it uses a small free daily quota)."] : []),
              `${c.vin ? "Or, with no quota at all: " : ""}look it up on Edmunds and tell me the value ("Edmunds private party 12,500"). It's priced from that straight away.`,
            ],
            actions: [
              ...(c.vin ? [{ kind: "go" as const, label: "Run the price check", target: "#price-check" as const }] : []),
              { kind: "link", label: "Edmunds appraisal", href: GUIDE_LINKS.edmunds },
            ],
          };
    }
    case "costs":
      // Insurance depends on the driver, not the car alone: no number is given, only how to get one.
      if (/\binsur(?:ance|e)\b/i.test(question)) {
        return {
          text: "Insurance isn't in VinVerdict's numbers: it depends on you (age, driving record, ZIP and the coverage you pick), not just the car.",
          points: [
            `Get two or three quotes before you buy: insurers quote from the VIN${c.vin ? ` (${c.vin})` : ""} in a few minutes.`,
            "Ask each for the same coverage so the quotes compare, and have it insured before you drive it home.",
            ...(c.otd ? [`Out the door in ${c.otd.state} (without insurance): about ${$(Math.round(c.otd.total))}.`] : []),
          ],
          actions: c.otd ? [{ kind: "go", label: "See the costs", target: "#costs" }] : [],
        };
      }
      return c.otd
        ? {
            text: `Out the door in ${c.otd.state}: about ${$(Math.round(c.otd.total))}.`,
            points: [
              ...(c.otd.inspection ? [`That includes ${$(c.otd.inspection)} for your own mechanic's inspection (not paid to the dealer).`] : []),
              "It's tax, title and registration on the price. Dealer fees beyond the ones in the ad aren't known: ask for the out-the-door price in writing.",
              "Not your state? Tell me your ZIP (\"my zip is 08540\") and it updates.",
            ],
            actions: [{ kind: "go", label: "See the costs", target: "#costs" }],
          }
        : { text: "There's no price yet, so the out-the-door cost can't be worked out. Tell VinVerdict the asking price (\"they're asking 14,500\").", points: [], actions: [] };
    case "fuel":
      return c.fuel
        ? { text: `${c.fuel.label}: ${c.fuel.mpg} (EPA).`, points: [`Fuel and upkeep: about ${$(c.fuel.perYear)} a year (${$(c.fuel.perMonth)} a month) at 12,000 miles a year.`], actions: [{ kind: "go", label: "See the costs", target: "#costs" }] }
        : { text: "No EPA fuel-economy match for this car yet: check fueleconomy.gov with its year, model and engine.", points: [], actions: [{ kind: "link", label: "Open fueleconomy.gov", href: "https://www.fueleconomy.gov/feg/findacar.shtml" }] };
    case "auction":
      return {
        text: "About the auction:",
        points: [
          ...(c.auctionSold ? [`Sold at a dealer auction for ${$(c.auctionSold)}: a wholesale price.`] : []),
          "Dealer auctions are normal for trade-ins and cars that didn't sell, but ask why it went there and for the auction's condition report.",
          "Buying at an auction yourself usually means fees on top of the bid and no test drive: ask for the total and whether you can inspect it.",
        ],
        actions: steps.actions.slice(0, 2),
      };
    case "seller":
      return {
        text: c.trust.stops.length ? "Don't send money whatever they answer. If you write back, this asks what matters:" : "Send this first (it's built from what VinVerdict found):",
        points: [],
        quote: c.sellerMessage,
        actions: [{ kind: "copy", label: "Copy the message", text: c.sellerMessage }, { kind: "go", label: "Edit it under Before you buy", target: "#before-you-buy" }],
      };
    case "ad":
      return { text: "A draft ad is for selling your own car: switch to \"It's mine: what's it worth?\" above and ask again.", points: [], actions: [] };
    case "safety": {
      const go = [{ kind: "go" as const, label: "See safety", target: "#safety" as const }];
      if (c.crash === undefined || c.crash === null) return { text: "NHTSA's crash-test stars couldn't be loaded for this check. Open the Safety section, or check again later.", points: [], actions: go };
      if (!c.crash.length) return { text: "NHTSA hasn't crash-tested this model year, so there are no stars for it (not a bad sign on its own: not every model is tested every year).", points: [], actions: go };
      const top = c.crash.find((x) => x.overall != null)?.overall ?? null;
      const n = (v: number | null) => (v == null ? "not rated" : `${v}`);
      return {
        text: top != null ? `NHTSA crash-test stars: ${top} of 5 overall.` : "NHTSA tested this model year but gave it no overall rating.",
        points: [
          ...c.crash.slice(0, 3).map((x) => `${x.version}: overall ${n(x.overall)}, front ${n(x.front)}, side ${n(x.side)}, rollover ${n(x.rollover)}.`),
          ...(c.recalls ? [`Also ${c.recalls} recall${c.recalls > 1 ? "s" : ""} on record for this model year ("any recalls?").`] : []),
        ],
        actions: go,
      };
    }
    case "recalls":
      return c.recalls
        ? {
            text: `${c.recalls} recall${c.recalls > 1 ? "s" : ""} on record for this model year${c.recallAreas ? `: ${c.recallAreas}` : ""}.`,
            points: [
              c.recallsChecked
                ? "A recall check for this VIN is in Check it yourself: it shows which are still open."
                : "Not every car of the year is affected: the lookup by VIN shows which are still open on this one. Paste or screenshot its result here.",
              "Open recalls are fixed free at any dealer of the brand, even on a used car. Ask the seller to have them done before you buy, or book it yourself.",
            ],
            actions: [...(c.recallLookup ? [{ kind: "link" as const, label: "Open the recall lookup", href: c.recallLookup }] : []), { kind: "go", label: "See the recalls", target: "#safety" }] }
        : { text: c.recalls === 0 ? "No recalls on record for this model year." : "Recalls weren't checked (no year, make and model).", points: [], actions: [] };
    case "history":
      // Stolen, flooded, totalled: the free NICB check answers exactly that, by VIN.
      if (!c.vin && /\b(?:stolen|theft|total(?:l?ed| loss)|writ(?:e|ten)[- ]?off|flood(?:ed)?)\b/i.test(question)) {
        return {
          text: "Thefts and insurance total losses are checked by VIN, and this ad doesn't have one. Ask the seller for it: a seller who won't give the VIN is a warning sign.",
          points: ["With the VIN, the free NICB VINCheck shows reported thefts and total losses (floods included). Paste the VIN here and it's added."],
          actions: [{ kind: "copy", label: "Copy a message asking for the VIN", text: "Hi, could you send me the car's VIN so I can run the history checks?" }],
        };
      }
      if (c.nicbLink && /\b(?:stolen|theft|total(?:l?ed| loss)|writ(?:e|ten)[- ]?off|flood(?:ed)?)\b/i.test(question)) {
        return {
          text: "Reported thefts and insurance total losses (floods included) show on the free NICB VINCheck: open it for this VIN, then paste or screenshot the result here.",
          points: [
            "It lists only what insurers reported. A history report shows the rest: accidents, owners and title brands.",
            ...(c.historyRead ? ["The history report you added is under the history report section."] : []),
          ],
          actions: [{ kind: "link", label: "Free NICB check", href: c.nicbLink }, { kind: "attach", label: "Add the result" }],
        };
      }
      return c.historyRead
        ? { text: "The history report is in: see what it says under the history report section.", points: [], actions: [{ kind: "go", label: "Go to the history report", target: "#history-report" }] }
        : {
            text: c.feedHistory.length
              ? `Already known from the ad and listing data: ${c.feedHistory.join("; ")}. The history report has the details (when, how bad, owners, title).`
              : "Accidents, owners and the title only show on a history report, and VinVerdict can't open Carfax for you.",
            points: [
              ...(c.feedHistory.length ? ["Listing data can add bad news but never clears a car: no accident there doesn't mean no accident."] : []),
              ...(c.seller.listings ? [`${c.seller.listings} online listing${c.seller.listings > 1 ? "s" : ""} of this VIN on record (see where it's been listed).`] : []),
              ...steps.points.filter((x) => /Carfax|AutoCheck/.test(x)).slice(0, 1),
              ...(c.nicbLink ? ["Free meanwhile: NICB VINCheck shows reported thefts and insurance total losses. Paste or screenshot the result here."] : []),
            ],
            actions: [
              ...(c.carfax ? [{ kind: "link" as const, label: "Open the free Carfax", href: c.carfax }] : []),
              { kind: "attach", label: "Add a history report (PDF, Word or screenshot)" },
              ...(c.nicbLink ? [{ kind: "link" as const, label: "Free NICB check", href: c.nicbLink }] : []),
              ...(c.seller.listings ? [{ kind: "go" as const, label: "See where it's been listed", target: "#listing-history" as const }] : []),
            ],
          };
    case "problems": {
      const p = c.problems;
      const points = [
        ...p.known.map((k) => `Known for this model year: ${k}. It's on your inspection list.`),
        ...(p.complaints != null
          ? [p.complaints === 0
              ? `No owner complaints to NHTSA for ${p.who ?? "this model year"}.`
              : `${p.complaints.toLocaleString("en-US")} owner complaint${p.complaints === 1 ? "" : "s"} to NHTSA for ${p.who ? `the ${p.who}` : "this model year"}${p.top.length ? `, most about ${p.top.slice(0, 3).map((t) => `${t.area.toLowerCase()} (${t.count})`).join(", ")}` : ""}. More cars sold means more complaints, so compare the years side by side under Safety.`]
          : []),
        "How long a used car lasts depends mostly on how it was looked after: ask for the service records, and have your mechanic check these areas.",
      ];
      return {
        text: p.known.length || p.top.length ? `What's known about the ${c.car}:` : `Nothing specific is known about the ${c.car}${p.complaints == null ? " yet (complaints weren't checked)" : ""}.`,
        points,
        actions: [{ kind: "go", label: "See complaints and recalls", target: "#safety" }, { kind: "go", label: "See the inspection list", target: "#before-you-buy" }],
      };
    }
    case "miles": {
      const { age } = c.mileage;
      // A number in the question that isn't this car's: answer for that number, and say what this car has.
      const asked = askedMiles(question);
      const own = c.mileage.miles;
      const other = asked && (!own || Math.abs(asked - own) > own * 0.1) ? asked : null;
      const miles = other ?? own;
      if (!miles) return { text: "The miles aren't known yet. Tell me (\"it has 126k miles\") and I'll compare them with a typical car's.", points: [], actions: [] };
      if (!age) return { text: `${miles.toLocaleString("en-US")} miles. Without the model year, they can't be compared with a typical car's (about 13,500 a year).`, points: [], actions: [] };
      const rate = (n: number) => (c.mileage.year ? milesPerYear(n, c.mileage.year) : Math.round(n / age / 100) * 100);
      const per = rate(miles);
      const how = per >= 20_000 ? "very high" : per >= 15_500 ? "above average" : per < 500 && age >= 4 ? "suspiciously low" : per < 8_000 ? "low" : "about average";
      return {
        text: other
          ? `${miles.toLocaleString("en-US")} miles on a car this age (about ${age} year${age === 1 ? "" : "s"}) would be about ${per.toLocaleString("en-US")} a year: ${how}. A typical car does about 13,500 a year (FHWA).`
          : `${miles.toLocaleString("en-US")} miles over about ${age} year${age === 1 ? "" : "s"} is about ${per.toLocaleString("en-US")} a year: ${how}. A typical car does about 13,500 a year (FHWA).`,
        points: [
          ...(other && own ? [`This car has ${own.toLocaleString("en-US")} miles${own ? ` (about ${rate(own).toLocaleString("en-US")} a year)` : ""}.`] : []),
          ...(how === "very high" ? ["Ask how it was used (the miles alone don't show it), and expect more wear on the brakes, suspension and transmission."] : []),
          ...(how === "suspiciously low" ? ["Under 500 a year can mean a rolled-back odometer: check the service records and the history report's odometer readings."] : []),
          "How it was looked after matters more than the number: ask for the service records (oil changes, transmission fluid, any timing belt), and have your mechanic check it.",
        ],
        actions: [{ kind: "link", label: "FHWA: average miles a year", href: "https://www.fhwa.dot.gov/ohim/onh00/bar8.htm" }, { kind: "go", label: "See the inspection list", target: "#before-you-buy" }],
      };
    }
    case "visit":
      return {
        text: c.trust.stops.length ? "Don't go yet: this ad shows a scam pattern. If you still meet, meet somewhere public and bring no money." : "Before you go and while you're there:",
        points: [
          "Bring your license and proof of insurance, and if you can, your mechanic (or book a pre-purchase inspection).",
          c.vin ? `Match the VIN on the dashboard and on the driver's door sticker to ${c.vin}.` : "Read the VIN off the dashboard and the driver's door sticker, and add it here: it unlocks the recall and title checks.",
          "Start it cold: listen at startup, then on the drive check the brakes, the steering (no pull), smooth shifts and no warning lights.",
          c.dealer ? "Ask for the out-the-door price in writing, every fee listed, before you sign anything." : "See the title: the name on it must match the seller's ID, with no salvage, rebuilt or flood brand.",
          "Don't pay anything until the inspection is done.",
        ],
        actions: [{ kind: "go", label: "See the inspection list", target: "#before-you-buy" }],
      };
    case "scam":
      return c.trust.stops.length
        ? {
            text: `Treat it as a scam until it's proven otherwise. VinVerdict found ${c.trust.stops.length === 1 ? "a serious warning sign" : "serious warning signs"}: ${c.trust.stops.slice(0, 4).join("; ")}.`,
            points: [SAFE_PAY[0], "Report the ad to the site it's on, and don't share your personal details."],
            actions: [{ kind: "go", label: "See the warnings", target: "#verdict" }],
          }
        : {
            text: c.trust.checks.length
              ? `No known scam pattern, but check these before you pay: ${c.trust.checks.slice(0, 3).join("; ")}.`
              : "No scam signs in what was checked. That isn't proof, so pay the safe way:",
            points: SAFE_PAY,
            actions: [{ kind: "go", label: "See the buying-day steps", target: "#before-you-buy" }],
          };
    case "who": {
      const s = c.seller;
      const kind = s.type === "dealer" ? "a dealer" : s.type === "private" ? "a private seller" : "a seller (dealer or private isn't clear)";
      const points = [
        ...(s.sellers.length > 1 ? [`Listing data shows ${s.sellers.length} sellers for this VIN: ${s.sellers.slice(0, 4).join(", ")}${s.sellers.length > 4 ? ` and ${s.sellers.length - 4} more` : ""}.`] : []),
        ...c.trust.checks.filter((x) => /seller|title|dealer|curb|lien/i.test(x)).slice(0, 2).map((x) => `To check: ${x}.`),
        s.type === "dealer"
          ? "Look the dealer up before you go: its state dealer license and recent reviews (the steps are under Before you buy)."
          : "Ask to see the title and their ID: the names must match. A seller with several cars for sale is often an unlicensed dealer.",
      ];
      return {
        text: `${s.name ? `${s.name}, ` : "It's "}${kind}${s.place ? ` in ${s.place}` : ""}.`,
        points,
        actions: [{ kind: "go", label: "See the seller checks", target: "#before-you-buy" }, ...(s.listings ? [{ kind: "go" as const, label: "See where it's been listed", target: "#listing-history" as const }] : [])],
      };
    }
    case "overview":
    case "next":
    default:
      return {
        text: `${c.verdict.title}. ${c.verdict.text}${c.stops.length ? ` Serious: ${c.stops.join("; ")}.` : ""}${c.checks.length ? ` To check: ${c.checks.slice(0, 3).join("; ")}.` : ""}`,
        points: [
          ...(c.trust.stops.length ? steps.points : []),
          ...(c.estimate ? [`Price: ${c.price ? `${$(c.price)} asked; ` : ""}${c.estimate.basis && c.estimate.basis !== "similar cars" ? `from ${c.estimate.basis}` : "similar cars"} ${$(c.estimate.low)}–${$(c.estimate.high)}${c.trust.stops.length ? ": far below, which is part of the warning" : c.estimate.label ? ` (${c.estimate.label})` : ""}.`] : []),
          ...(c.auctionSold ? [`It sold at a dealer auction for ${$(c.auctionSold)} (wholesale): a dealer's asking price above that includes their markup, fees and reconditioning.`] : []),
          ...(c.trust.stops.length ? [] : steps.points),
        ],
        actions: steps.actions,
      };
  }
}

/** "thanks", "ok", "great": a short reply instead of the help text. */
export function smallTalk(text: string): Reply {
  if (/\b(?:i |we )?(?:bought|purchased|got) (?:it|the car)\b|\bdeal (?:is )?done\b/i.test(text)) {
    return {
      text: "Congratulations. Three things for the first week:",
      points: [
        "Keep the bill of sale, the signed title (or the dealer's paperwork) and the odometer statement together.",
        "Check the recalls by VIN and book any open ones at a dealer: recall repairs are free.",
        "Register it and get the plates within your state's deadline, and put it on your insurance before you drive it.",
      ],
      actions: [],
    };
  }
  if (/^\s*(?:thanks?|thank you|thx|ty|ok(?:ay)?|cool|great|got it|perfect|nice|awesome|sounds good)\b/i.test(text)) {
    return { text: "You're welcome. When you hear back from the seller or get the Carfax, paste it here and the page updates.", points: [], actions: [] };
  }
  // A greeting or "help" gets the help text; anything else that wasn't understood says so first.
  if (/^\s*(?:hi|hello|hey|yo|help|test|testing)\b/i.test(text) || !text.trim()) return SMALL_TALK;
  return { ...SMALL_TALK, text: "Didn't understand that. Tell VinVerdict about this car, or ask about it, for example:" };
}

export const SMALL_TALK: Reply = {
  text: "Tell VinVerdict anything about this car, or paste a page, and the whole result updates. For example:",
  points: [
    "\"It sold at auction for 9,100\" or \"they're asking 12,500\"",
    "Paste the full listing, the auction record, or the Carfax (or attach screenshots)",
    "Ask \"is the price fair?\", \"what should I ask the dealer?\" or \"what's next?\"",
  ],
  actions: [{ kind: "attach", label: "Attach a file (PDF, Word, screenshot)" }],
};

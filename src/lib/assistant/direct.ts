/**
 * The answer's first sentence, written by code wherever the page already knows it (or knows that nobody does): is it
 * worth it, what to offer, "is $X ok", the miles, the battery, the total, yes or no, "the ad says no accidents". It
 * works with the AI off and for visitors. For the questions marked `ai`, a free AI then adds the why under it
 * (lib/ai/ask.ts), checked, and it can't change this sentence, the decision or the next step.
 *
 * Every number is one the page has; the only arithmetic is the gap between two of them. What no source says is "not
 * known", with how to find out. Pure.
 */

import { batteryNote } from "./battery-note";
import { fitFor, GUIDE_LINKS, type Action, type PageContext, type Reply } from "./answers";
import { dealAnswer } from "./deal";
import { amountIn, partOf, topicOf, type Topic } from "./topics";
import { inspected } from "./inspected";
import { ESCROW, leaning, othersPrice, plainAsk, theirPrice } from "./wording";
import { milesPerYear } from "@/lib/car-age";
import { DOC_FEE_CAPS } from "@/lib/deal/fees";
import { fitCheck, type FitItem } from "@/lib/rules/rules";
import { nextStep, stepText } from "@/lib/verdict/analyst-next";

export type Direct = {
  topic: Topic;
  /** Sentence 1: the answer. */
  lead: string;
  /** Code's own why: the notes an AI words its why from, and what shows when there is none. */
  points: string[];
  /** The one next step. */
  next: string | null;
  actions: Action[];
  quote?: string;
  /** Whether a free AI may add the why. */
  ai: boolean;
};

const $ = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const num = (n: number) => n.toLocaleString("en-US");
/** Mid-sentence, but a name or initials keep their capitals ("NICB: reported stolen", "VIN doesn't match"). */
const lower = (t: string) => (/^(?:[A-Z][A-Z\d]|Auto\.dev|AutoCheck|Carfax|MarketCheck|Honda|Toyota)/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));
const upper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

type Estimate = NonNullable<PageContext["estimate"]>;
const range = (e: Estimate) => `${$(e.low)}–${$(e.high)}${e.confidence === "low" ? ", low confidence" : ""}`;

/** Where an amount sits against the fair range, by arithmetic. */
export function place(n: number, e: Estimate): { where: "below" | "inside" | "above"; text: string } {
  if (n < e.low) return { where: "below", text: `${$(e.low - n)} below the fair range (${range(e)})` };
  if (n > e.high) return { where: "above", text: `${$(n - e.high)} above the fair range (${range(e)})` };
  return { where: "inside", text: `inside the fair range (${range(e)})` };
}

/** What's against the car and what isn't settled, in the page's order. */
type Stand = {
  /** Rules it breaks (his saved ones and any the question states). */
  broken: string[];
  /** Title and accident history no record confirms. */
  open: string[];
  /** "its title and accident history aren't confirmed yet", or null. */
  openText: string | null;
  whose: string;
};

/** `saved`: one of his own rules, or only a condition in the question. */
function breaks(i: FitItem, saved: boolean): string {
  const from = /\(([^:)]+)/.exec(i.detail)?.[1];
  if (i.id === "accidents") return `an accident is reported${from ? ` (${from})` : ""}, which ${saved ? "breaks your no-accidents rule" : "you said you don't want"}`;
  if (i.id === "title") return `the title is branded${from ? ` (${from})` : ""}, which ${saved ? "breaks your clean-title rule" : "you said you don't want"}`;
  if (i.id === "price") return `${lower(i.detail)} your limit`;
  return `${lower(i.detail).replace(/^it's/, "it's")}, which isn't on your list (${i.rule})`;
}

function stand(c: PageContext, question: string): Stand {
  const fit = fitFor(c, question);
  const open: string[] = [];
  if (c.fitCar) {
    const both = fitCheck({ maxAsking: null, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, c.fitCar).items;
    if (both.find((i) => i.id === "title")?.status === "unknown") open.push("title");
    if (both.find((i) => i.id === "accidents")?.status === "unknown") open.push("accident history");
  } else if (!c.historyRead) open.push("title", "accident history");
  return {
    broken: (fit?.items ?? []).filter((i) => i.status === "unmet").map((i) => breaks(i, !!c.rules)),
    open,
    openText: open.length ? `its ${list(open)} ${open.length > 1 ? "aren't" : "isn't"} confirmed yet` : null,
    whose: c.rules ? "your rules" : "what you asked for",
  };
}

/**
 * What's serious on record: a stop finding, a branded title, a reported accident. Every question about buying, paying,
 * offering, travelling, the title or safety names it in its first sentence, whoever asks (`directAnswer` checks).
 * `firm`: the answer is a no (a stop, a brand, or an accident his rules or his question rule out).
 */
export type Serious = { text: string; plain: string; firm: boolean; brand: boolean; stop: boolean; named: (lead: string) => boolean };
const BRAND = /\b(?:writ(?:e|ten)[- ]?off|salvage|rebuilt|branded?|reconstructed|junk|flood\w*|total(?:l?ed| loss))\b/i;
/** The title's brand, from the title record or a stop finding; never from the ad's "clean". */
const brandedBy = (c: PageContext): string | null =>
  c.fitCar?.title.status === "branded" ? `the title is branded (${(c.fitCar.title.from ?? "on record").split(":")[0]})` : warned([...c.trust.stops, ...c.stops].find((x) => BRAND.test(x) && /title|brand|salvage|rebuilt/i.test(x)));
const warned = (stop: string | undefined) => (stop ? `there's a serious warning (${lower(stop)})` : null);
export function seriousOf(c: PageContext, question = ""): Serious | null {
  const broken = (fitFor(c, question)?.items ?? []).filter((i) => i.status === "unmet");
  const ruled = (id: string) => { const i = broken.find((x) => x.id === id); return i ? breaks(i, !!c.rules) : null; };
  const all: { plain: string; text: string; named: (t: string) => boolean }[] = [];
  const brandText = brandedBy(c);
  if (brandText) all.push({ plain: brandText, text: ruled("title") ?? brandText, named: (t) => BRAND.test(t) });
  for (const stop of new Set([...c.trust.stops, ...c.stops])) {
    if ((brandText && BRAND.test(stop)) || (accidentKnown(c) && /accident/i.test(stop))) continue;
    all.push({ plain: warned(stop)!, text: warned(stop)!, named: (t) => t.toLowerCase().includes(stop.toLowerCase()) });
  }
  const stop = all.length > (brandText ? 1 : 0);
  const accidentRule = ruled("accidents");
  if (accidentKnown(c)) {
    const from = c.fitCar!.accident.from?.split(":")[0];
    const plain = `an accident is reported${from ? ` (${from})` : ""}`;
    all.push({ plain, text: accidentRule ?? plain, named: (t) => /\baccident\b/i.test(t) && /report|record/i.test(t) });
  }
  if (!all.length) return null;
  const two = all.slice(0, 2);
  return { text: two.map((x) => x.text).join(", and "), plain: two.map((x) => x.plain).join(", and "), firm: stop || !!brandText || !!accidentRule, brand: !!brandText, stop, named: (t) => two[0].named(t) };
}
/** Questions whose first sentence names what's serious: should I, is it worth it, how much, a deposit, the drive, the title, is it safe. */
const GATED = /\bshould (?:i|we)\b|\bworth\b|\bhow much\b|\bdeposit\b|\b(?:drive|driving|trip)\b[^.?!]{0,24}\b(?:\d|for (?:this|it)|there|out)|\btitle\b|\bsafe\b|\bbuy(?:ing)?\b|\bgood (?:deal|car|price)\b|\boffer\b|\b(?:what|is) (?:the |this |a )?(?:fair )?price\b/i;
const named = (lead: string, s: Serious) => (s.named(lead) ? lead : `${upper(s.plain)}. ${lead}`);

const accidentKnown = (c: PageContext) => c.fitCar?.accident.status === "reported";
const PRICE = (c: PageContext) => c.price! + (c.dealerFee ?? 0);
const feeText = (c: PageContext) => (c.dealerFee ? ` plus the ${$(c.dealerFee)} dealer fee` : "");

/** The concerns this check found, each a short phrase with its own number, worst first. */
function concerns(c: PageContext): string[] {
  const brandText = brandedBy(c);
  const out: string[] = [...(brandText ? [brandText] : []), ...[...new Set([...c.trust.stops, ...c.stops])].filter((x) => !brandText || !BRAND.test(x)).map(lower)];
  if (accidentKnown(c)) out.push(`an accident is reported${c.fitCar?.accident.adSaysNone || c.facts?.some((f) => f.id === "conflict:accident") ? " while the ad says none" : ""}`);
  const b = c.battery ? batteryNote(c.battery) : null;
  if (b?.over) out.push(`the hybrid battery is past ${b.term}`);
  const m = milesView(c);
  if (m?.high) out.push(`the miles are high for its age (about ${num(m.per)} a year)`);
  const sold = c.checks.find((x) => /^For sale \d/.test(x));
  if (sold) out.push(`it was ${lower(sold)}`);
  const far = away(c);
  if (far && far > 200) out.push(`it's ${num(far)} miles away`);
  for (const x of c.checks) if (!/accident|^For sale \d|^Price already cut|miles away|high miles|miles a year/i.test(x)) out.push(lower(x));
  return [...new Set(out)];
}

export const away = (c: PageContext): number | null => {
  const m = /^([\d,]+) miles from you/.exec(c.facts?.find((f) => f.id === "distance")?.text ?? "");
  return m ? Number(m[1].replace(/,/g, "")) : null;
};

/** The one age rule (lib/car-age): miles a year, and how that compares with a typical car's 13,500 (FHWA). */
export function milesView(c: PageContext, miles = c.mileage.miles): { miles: number; per: number; age: string; high: boolean; how: string } | null {
  const { age, year } = c.mileage;
  if (!miles || !age) return null;
  const per = year ? milesPerYear(miles, year) : Math.round(miles / age / 100) * 100;
  const how = per >= 20_000 ? "very high" : per >= 15_500 ? "above average" : per < 500 && age >= 4 ? "suspiciously low" : per < 8_000 ? "low" : "about average";
  return { miles, per, age: `about ${age} year${age === 1 ? "" : "s"}`, high: per >= 15_500, how };
}

const HISTORY = "Get the full Carfax or AutoCheck report for this VIN and add it here.";
const attach: Action = { kind: "attach", label: "Add a history report" };
const priceGo: Action = { kind: "go", label: "See the price details", target: "#price-check" };
const beforeGo = (label: string): Action => ({ kind: "go", label, target: "#before-you-buy" });
const histActions = (c: PageContext): Action[] => [
  ...(c.carfax ? [{ kind: "link" as const, label: "Open the free Carfax", href: c.carfax }] : []), attach,
  ...(c.nicbLink ? [{ kind: "link" as const, label: "Free NICB check", href: c.nicbLink }] : []),
];

/** What owners report for this car, from the page's one complaints source, most reported first. */
export function complaintsText(c: PageContext, k = 3): string | null {
  const p = c.problems;
  if (!p.complaints || !p.top.length) return null;
  return `${list(p.top.slice(0, k).map((t) => `${areaName(t.area)} (${t.count})`))}, out of ${num(p.complaints)} owner complaints to NHTSA about the ${p.who ?? "same model year"}`;
}
export const areaName = (a: string) => ({
  "SERVICE BRAKES": "brakes", "SERVICE BRAKES, HYDRAULIC": "brakes", "ELECTRICAL SYSTEM": "electrical system", "POWER TRAIN": "transmission and drivetrain", "AIR BAGS": "air bags",
  "FORWARD COLLISION AVOIDANCE": "automatic emergency braking", "LANE DEPARTURE": "lane-keeping system", "ELECTRONIC STABILITY CONTROL (ESC)": "stability control", "ELECTRONIC STABILITY CONTROL": "stability control",
  "FUEL/PROPULSION SYSTEM": "fuel and hybrid system", "VEHICLE SPEED CONTROL": "speed control", STRUCTURE: "body and structure",
}[a.toUpperCase()] ?? a.toLowerCase());

/** The direct answer, or null when the page has nothing of its own to say (then a page section or the AI answers). */
export function directAnswer(asked: string, c: PageContext, before: readonly string[] = [], disputed = false): Direct | null {
  if (c.sell) return null;
  const question = plainAsk(asked);
  const d = byTopic(question, c, before, disputed);
  // The gate: whatever the topic said, a question about buying, paying, the title or safety starts with what's serious.
  const serious = seriousOf(c, question);
  // An AI adds to this one: whatever it's about, what's serious on record stands in front, put there by code.
  if (!d || !serious || !(d.ai || GATED.test(question) || GATED_TOPICS.has(d.topic))) return d;
  return { ...d, lead: named(d.lead, serious) };
}
const GATED_TOPICS = new Set<Topic>(["deposit", "worth", "amount", "yes-no", "why", "offer", "firm", "trip", "drop-price", "next", "why-cheap", "catch", "wait", "message", "total", "compare", "title", "brand", "claim", "safe", "no-report", "walk-if", "worst", "accident", "whole", "no-title", "their-inspection", "not-enough", "if-found", "if-passes", "lemon"]);

/** What nothing on the page answers, asked about a car with something serious on record: that first. */
export function settleFirst(asked: string, c: PageContext): Direct | null {
  const serious = c.sell ? null : seriousOf(c, asked);
  if (!serious || !GATED.test(plainAsk(asked))) return null;
  return {
    topic: "next", lead: `Settle this first: ${serious.text}.`, points: ["The rest of your question isn't answered by this page, and it only matters once that's settled."],
    next: serious.stop ? "Don't pay or travel until that's explained." : "Get the full history report before anything else.", actions: histActions(c), ai: false,
  };
}

function byTopic(question: string, c: PageContext, before: readonly string[], disputed: boolean): Direct | null {
  let topic = disputed ? "dispute" : topicOf(question, before);
  if (!topic) return null;
  const asked = amountIn(question, c.mileage.miles);
  // "Is 192k ok" on a car with 192,910 miles is about its miles.
  if (topic === "amount" && asked == null && amountIn(question) != null) topic = "miles";
  const s = stand(c, question);
  const serious = seriousOf(c, question);
  // The fair range is for cars with a clean title and miles nobody disputes: otherwise there isn't one.
  const e = serious?.brand || c.priceHold ? null : c.estimate;
  const step = (): string => (c.facts?.length ? stepText(nextStep(c.facts)) : HISTORY);
  const out = (lead: string, o: Partial<Omit<Direct, "topic" | "lead">> = {}): Direct => ({
    topic, lead, points: (o.points ?? []).filter(Boolean).slice(0, 3), next: o.next === undefined ? step() : o.next, actions: (o.actions ?? []).slice(0, 3), quote: o.quote, ai: o.ai ?? true,
  });
  const openPoint = s.openText ? `${upper(s.openText)}: a history report settles both of those before you pay.`.replace("both of those", s.open.length > 1 ? "both" : "it") : "Have your own mechanic inspect it before you pay.";

  // A listing that looks like a scam: nothing about price, travel or offers is answered as if it were a normal car.
  const talk: Topic[] = ["compare", "safe", "brand", "deposit", "worth", "amount", "yes-no", "why", "offer", "firm", "trip", "drop-price", "next", "why-cheap", "catch", "wait", "message", "total", "whole", "no-title", "their-inspection"];
  if (c.trust.stops.length && talk.includes(topic)) {
    return out(`${leaning(question) === "good" ? "No" : "Walk away"}: this listing has ${c.trust.stops.length === 1 ? "a serious warning sign" : "serious warning signs"} (${lower(c.trust.stops[0])}), so don't pay or travel.`, {
      points: ["A real seller lets you see the car, its title and their ID in person before any money moves."],
      next: "Don't send any money before you've seen the car and its title in person.", actions: [{ kind: "go", label: "See the warnings", target: "#verdict" }], ai: false,
    });
  }
  // Disputed miles: no figure is given for anything about price until they're proven.
  if (c.priceHold && ["worth", "amount", "offer", "firm", "why-cheap", "total"].includes(topic) && !s.broken.length && !serious) {
    return out(`Can't say yet: the miles are disputed, so the price is on hold until they're proven.`, {
      points: [c.price ? `The asking price is ${$(c.price)}${feeText(c)}; no fair price, offer or walk-away is given on either reading.` : ""], next: "Ask for a photo of the odometer today, with the car running.", ai: false,
    });
  }
  // Firm: the answer is a no. Soft: an accident is reported, and nothing he set rules it out, but it isn't settled.
  const no = serious ? (serious.firm ? serious.text : null) : (s.broken[0] ?? null);
  const soft = serious && !serious.firm ? `${serious.plain}, and ${c.historyRead ? "the report you added has the details" : "how bad it was isn't known"}` : null;
  const nay = leaning(question) === "good" ? "No" : "Skip it";
  const fullReport = "Get the full history report, then have a body shop look at the repair.";

  switch (topic) {
    case "dispute": {
      const q = question.toLowerCase();
      if (/accident|damage|wreck|crash|clean (?:carfax|history)/.test(q)) {
        const feed = c.facts?.find((f) => f.id === "conflict:accident")?.text.match(/but ([^.]*(?:\.dev)?[^.]*reports \d+ accidents?)/i)?.[1];
        if (accidentKnown(c)) {
          return out(`The ad does say that, but ${feed ?? `an accident is on record (${c.fitCar!.accident.from ?? "a report"})`}, and that counts until a history report shows otherwise.`, {
            points: ["The ad is the seller's word. Listing data can be wrong too, which is why the full report decides."],
            next: "Ask the dealer for the full Carfax or AutoCheck, and about the accident by name.", actions: histActions(c), ai: false,
          });
        }
        return out(`That's only the ad's word: ${s.open.includes("accident history") ? "no history report confirms it yet" : "it's checked against the report you added"}.`, { points: ["No accident is on record here, but nothing here clears it either."], next: s.open.length ? HISTORY : step(), actions: histActions(c), ai: false });
      }
      if (/title/.test(q)) return out(c.fitCar?.title.status === "branded" ? `The ad says that, but the title is branded on record (${c.fitCar.title.from ?? "a report"}).` : `That's only the ad's word: ${s.open.includes("title") ? "no title record confirms it yet" : "the report you added is what counts"}.`, { next: s.open.includes("title") ? HISTORY : step(), actions: histActions(c), ai: false });
      return out("That's the seller's word, so it's noted as a claim and nothing on this page was changed by it.", {
        points: ["If it corrects something here (the price or the miles), say it as yours: \"they're asking 9,500\" or \"it has 126k miles\"."], next: "Ask the seller to show you the proof for it.", ai: false,
      });
    }
    // Asked before he's seen it: the answer is no, whatever else the check found.
    case "deposit":
      return out(`${/^\s*(?:why|how|what)\b/i.test(question) ? "" : "No: "}${serious ? `${serious.plain}, so ` : ""}don't send a deposit or any payment before you've seen the car, its title and the seller's ID in person.`.replace(/^./, (x) => x.toUpperCase()), {
        points: [ESCROW.test(question) ? "Fake escrow sites are common in car scams: never use one the seller names or links to, only one you found and checked yourself." : "", /refund/i.test(question) ? "\"Refundable\" only counts when the dealer signs it in writing, and only after you've seen the car." : "", "Money asked for to hold a car you haven't seen is one of the most common used-car scams, and Zelle, wire and gift card payments can't be pulled back."],
        next: "Say you'll pay at a bank or at the dealer once the inspection and title check out.", actions: [beforeGo("See the seller checks")], ai: false,
      });
    case "alerts":
      if (!c.rules) return out("The reason isn't on this page: alerts belong to a signed-in account, and this check isn't tied to one.", { points: [serious ? `What this check has against it now: ${serious.plain}.` : s.openText ? `What's still open in this check: ${s.openText}.` : ""], ai: false });
      return out("The reason isn't on this page: it's next to this car on your Alerts page.", {
        points: [no ? `What this check has against it now: ${no}.` : s.openText ? `What's still open in this check: ${s.openText}.` : "", "An alert is held back or withdrawn when something a pick needs, like a clean title on record, isn't confirmed."],
        next: "Open Alerts and find this car; it says what would bring it back.", ai: false,
      });
    case "message":
      return out(no ? `You don't need to: ${no}. If you still want to ask, send this:` : soft ? `${upper(serious!.plain)}, so ask what was damaged and for the repair invoice. Send this:` : "Send this; it asks for what this check couldn't confirm:", {
        quote: c.sellerMessage, points: [], next: "Get the answers in writing before you travel.", actions: [{ kind: "copy", label: "Copy the message", text: c.sellerMessage }, beforeGo("Edit it")], ai: false,
      });
    // The whole car, asked openly: the overall answer, and never the AI's opinion.
    case "whole":
      return /\b(?:anything|something|else|(?:should|to|must) (?:i )?know|i know about|miss|missing|more)\b/i.test(question) ? { ...caught(), ai: false } : { ...worth(), ai: false };
    case "yes-no":
    case "worth":
    case "amount":
    case "firm":
      return worth();
    case "why": {
      const bits = no ? [no] : soft ? [soft] : [...(s.openText ? [s.openText] : []), ...concerns(c)].slice(0, 2);
      return out(bits.length ? `Because ${list(bits)}.` : "Because nothing against it was found, but nobody has inspected it yet.", { points: [], actions: [{ kind: "go", label: "See the verdict", target: "#verdict" }] });
    }
    case "walk-if": {
      if (no) return out(`It's already a no: ${no}.`, { points: [serious ? "Only proof that the record is wrong would change it." : ""], next: c.historyRead || !serious ? "Skip it, and check the next car." : HISTORY, actions: histActions(c) });
      const r = c.rules;
      if (soft) return out(`One thing already might: ${soft}.`, { points: ["A branded title, bent structure or miles that don't match its records would make it a no."], next: HISTORY, actions: histActions(c), ai: false });
      return out(`A branded title, ${r?.noAccidents ? "any reported accident" : "a serious accident"}, or miles that don't match its records would make it a no${e?.walk ? `, and so would a price above ${$(e.walk)}` : ""}.`, {
        points: [c.battery && batteryNote(c.battery).over ? "So would a hybrid battery that fails its health test, or a seller who won't let you test it." : "So would a seller who won't let your mechanic inspect it."],
        next: s.open.length ? HISTORY : step(), actions: histActions(c), ai: false,
      });
    }
    case "worst": {
      if (serious?.brand || serious?.stop) return out(`The worst is already on record: ${serious.plain}.`, { points: ["What it hides, like bent structure or water damage, may only show on a lift."], next: "Skip it, or have a body shop inspect it before any money moves.", actions: histActions(c), ai: false });
      const b = c.battery ? batteryNote(c.battery) : null;
      const bad = accidentKnown(c)
        ? "the reported accident was serious and badly repaired, and nothing here says how bad it was"
        : s.open.length ? `it has a ${list(s.open.map((x) => (x === "title" ? "branded title" : "past accident")))} nobody has told you about, because ${s.openText}` : "the inspection finds something expensive after you've already agreed a price";
      return out(`The worst case is that ${bad}.`, { points: [b?.over ? `Second: the hybrid battery fails, and it's past ${b.term}, so you'd likely pay for it.` : ""], next: accidentKnown(c) ? "Get the full history report, then have a body shop look at the repair." : s.open.length ? HISTORY : step(), actions: histActions(c) });
    }
    case "drop-price":
      if (soft) return out(`Not by itself: a lower price doesn't settle that ${soft}.`, { next: "Get the full history report before you talk price.", actions: histActions(c) });
      if (!no && asked && e) {
        const better = c.price == null || asked < c.price;
        return out(`${better ? "Better on price" : "That isn't a drop"}: ${$(asked)} is ${place(asked, e).text}${s.openText ? `, but ${s.openText}` : ""}.`, {
          points: [e.walk && asked > e.walk ? `It's still above ${$(e.walk)}, the most to pay here.` : "", s.openText ? "A lower price doesn't settle that; a history report does." : "What's left is your own mechanic's inspection.", worry(c)], next: s.open.length ? HISTORY : step(), actions: histActions(c), ai: false,
        });
      }
      if (no) return out(`No: a lower price doesn't change it, because ${no}.`, { points: ["If you'd bend that rule, how bad the damage was matters more than the price."].filter(() => accidentKnown(c)), next: accidentKnown(c) ? "Skip it, or get the full history report before talking price." : "Skip it unless that changes.", actions: accidentKnown(c) ? histActions(c) : [] });
      return out(s.openText ? `Only once the history is clear: a lower price doesn't fix that ${s.openText}.` : `A lower price helps, but only after the inspection comes back clean.`, { points: [e?.open ? `On price alone, ${$(e.open)} is a good place to start.` : ""], actions: histActions(c) });
    case "compare": {
      const mine = [c.price ? `${$(c.price)}${feeText(c)}` : null, c.mileage.miles ? `${num(c.mileage.miles)} miles` : null].filter((x): x is string => !!x);
      return out(soft ? `This one has a mark against it: ${soft}. The other car isn't on this page, so check it the same way.` : no ? `Not this one: ${no}. The other car isn't on this page, so check it the same way.` : `Can't pick from here: this page only knows this car${mine.length ? ` (${mine.join(", ")})` : ""}, not the other one.`, {
        points: [no || soft ? "" : `For this one, ${s.openText ?? "the history is confirmed"}${e && c.price ? `, and the price is ${place(c.price, e).text}` : ""}.`, "Compare the same four things: title, accidents, miles a year, and the price with every fee."],
        next: c.rules ? "Check the other car too, then tick both on your Cars page and press Compare selected." : "Check the other car too, and put the two reports side by side.", ai: false,
      });
    }
    case "wait": {
      if (soft) return out(`Don't commit to this one yet: ${soft}.`, { points: ["If the full report shows real damage, or the seller won't share it, move on.", "Which better cars are for sale isn't on this page: search the same model and years."], next: HISTORY, actions: histActions(c) });
      if (no) return out(`Pass on this one: ${no}.`, { points: ["Which better cars are for sale isn't on this page: search the same model and years."], next: "Move on and check the next car." });
      if (/\b(?:walk|skip|pass)\b/i.test(question)) {
        return out(s.openText ? `Not yet: nothing on record rules it out, but ${s.openText}.` : "Nothing on record rules it out, and your mechanic's inspection is what's left.", { points: [e && c.price ? `The price is ${place(c.price, e).text}.` : "", worry(c)], next: s.open.length ? HISTORY : step(), actions: histActions(c) });
      }
      const good = !!(e && c.price && (c.price < e.low || /good|great/i.test(e.label ?? "")));
      return out(good ? `Not yet: at ${$(c.price!)} the price is good for this car, so check its history before you pass on it.` : `You can wait: ${e && c.price ? `${$(c.price)} is ${place(c.price, e).text}, fair rather than a bargain` : "nothing here shows it's a bargain"}${s.openText ? `, and ${s.openText}` : ""}.`, {
        points: ["Which better cars are for sale now isn't on this page.", worry(c)], next: s.open.length ? HISTORY : step(), actions: histActions(c),
      });
    }
    case "trip": {
      const far = away(c);
      if (soft) return out(`Not yet: ${soft}.`, { points: ["Both the report and photos of the repair can reach you before you drive.", far ? `It's listed ${num(far)} miles from you.` : ""], next: "Ask for the full Carfax and the repair invoice first, then decide on the drive.", actions: histActions(c) });
      return out(no ? `Not worth the trip: ${no}.` : s.openText ? `Not yet: ${s.openText}, and both can be checked from home first.`.replace("both", s.open.length > 1 ? "both" : "that") : "Call first: have the dealer confirm it's still there and that your mechanic can inspect it, then it's a reasonable trip.", {
        points: [e && c.price && !no ? `On price it could earn the drive: ${$(c.price)} is ${place(c.price, e).text}.` : "", far ? `It's listed ${num(far)} miles from you.` : "", no ? "" : worry(c)],
        next: no ? "Move on and check the next car." : s.open.length ? "Ask for the Carfax and the out-the-door price in writing, then decide on the drive." : "Call ahead and book an inspection near the dealer.", actions: no ? [] : histActions(c),
      });
    }
    case "running": {
      const y = c.perYear;
      if (y?.running) return out(`About ${$(y.running)} a year in fuel and upkeep, or ${$(y.total)} a year counting the value it loses, tax and fees.`, { points: [`That's at ${num(y.miles)} miles a year over ${y.years} years. Insurance isn't in it: that depends on you.`], next: "Get an insurance quote by VIN before you buy.", actions: [{ kind: "go", label: "See the costs", target: "#costs" }], ai: false });
      if (c.fuel) return out(`About ${$(c.fuel.perYear)} a year in fuel and upkeep, at 12,000 miles a year.`, { points: ["Insurance isn't in it: that depends on you."], next: "Get an insurance quote by VIN before you buy.", actions: [{ kind: "go", label: "See the costs", target: "#costs" }], ai: false });
      return out("The full yearly cost isn't known: the EPA fuel figure for this car didn't load in this check.", {
        points: [y ? `Without fuel, upkeep and insurance, count about ${$(y.total)} a year for the value it loses, tax and fees, over ${y.years} years.` : "", c.battery && batteryNote(c.battery).over ? "A hybrid battery repair would be on top: it's past the maker's term." : ""],
        next: "Run the check again later for the fuel figure, and get an insurance quote by VIN.", actions: [{ kind: "go", label: "See the costs", target: "#costs" }], ai: false,
      });
    }
    case "fee": {
      if (!c.dealerFee) return out("The ad doesn't name a dealer fee, so there isn't one to judge yet.", { points: ["Dealers often add one at the desk, on top of the asking price."], next: "Ask for the out-the-door price in writing, with every fee listed.", ai: false });
      const st = /,\s*([A-Z]{2})$/.exec(c.seller.place ?? "")?.[1];
      const cap = st ? DOC_FEE_CAPS[st] : undefined;
      const total = PRICE(c);
      if (cap && c.dealerFee > cap.cap) return out(`No: ${st} law caps a dealer's document fee at ${$(cap.cap)}, and this one is ${$(c.dealerFee)}.`, { points: [`With it, the price is ${$(total)}, not ${$(c.price!)}.`], next: "Ask what the fee is for, in writing, and to bring it to the legal limit.", actions: [{ kind: "link", label: cap.source.name, href: cap.source.href }], ai: false });
      return out(`Can't say if ${$(c.dealerFee)} is normal: VinVerdict has no source for typical fees${st && !cap ? `, or a legal cap for ${st}` : ""}. What's certain is that it makes the price ${$(total)}, not ${$(c.price!)}.`, {
        points: [`It's the dealer's own charge, not a tax${e?.walk ? `. The ${$(e.walk)} walk-away is before it, so ask for the fee to come off the price` : ", so it's fair to ask for it off the price"}.`],
        next: `Make your offer on the total: ask for the out-the-door price with the ${$(c.dealerFee)} taken off.`, actions: [priceGo], ai: false,
      });
    }
    case "total": {
      if (!c.otd) return null;
      const far = away(c);
      return out(`About ${$(c.otd.total)} out the door in ${c.otd.state}: the ${c.price ? `${$(c.price)} price` : "price"}${feeText(c)}, tax, title and registration${c.otd.inspection ? `, and ${$(c.otd.inspection)} for your own inspection` : ""}.`, {
        points: [c.dealerFee ? "" : "The ad names no dealer fee, so any fee they add goes on top.", far && far > 60 ? `Getting it home from ${num(far)} miles away (fuel, a tow or shipping) isn't in that.` : ""],
        next: "Ask for the out-the-door price in writing, with every fee listed.", actions: [{ kind: "go", label: "See the costs", target: "#costs" }], ai: false,
      });
    }
    case "battery-cost":
      return out("Not known: VinVerdict has no reliable price for a replacement hybrid battery on this car, so it won't guess one.", {
        points: [c.battery && batteryNote(c.battery).over ? `It's your cost if it fails, since it's past ${batteryNote(c.battery).term}.` : ""],
        next: `Get two installed quotes by VIN, one from a ${brand(c) ?? "brand"} dealer and one from a hybrid shop, before you agree a price.`, ai: false,
      });
    case "battery-warranty":
    case "battery": {
      if (!c.battery) return topic === "battery" || topic === "battery-warranty" ? out("Not known: VinVerdict has no published battery warranty terms for this car, and nothing here shows the battery's health.", { next: "Have the battery tested before you pay, and ask a dealer to check the warranty by VIN." }) : null;
      const b = batteryNote(c.battery);
      const last = b.over && b.maybe ? b.maybe : null;
      if (topic === "battery-warranty") {
        return out(b.over ? (last ? `Probably not: it's past ${b.term} (${b.past}). ${last}` : `No: it's past ${b.term} (${b.past}).`) : `By the maker's terms it should be: ${b.left} left.`, {
          points: [b.over ? "A certified or extended warranty could still cover it, if one was bought." : "The exact start date is when it was first sold, which a dealer can look up."], next: "Ask a dealer to check the battery warranty by VIN.", ai: false,
        });
      }
      return out(`Nobody can tell from records: the battery's health isn't known${b.over ? `, and it's past ${b.term}` : `, though ${b.left} of the maker's battery warranty should be left`}.`, {
        points: [b.over ? `If it fails, you'd likely pay (${b.past}).` : ""], next: "Have the hybrid battery's health tested before you pay.", actions: [beforeGo("See the inspection list")],
      });
    }
    case "outcome":
      return out("Not known: nobody has inspected it, and no record can say whether it would pass.", {
        points: ["A pre-purchase inspection can check what a state station looks at: warning lights, stored codes, brakes, tires and lights."], next: "Have a mechanic inspect it first, and make the deal depend on it passing, in writing.", actions: [beforeGo("See the inspection list")], ai: false,
      });
    case "use": {
      const f = c.facts?.find((x) => /\b(?:rental|fleet|taxi|ride-?share|commercial)\b/i.test(x.text) && (x.weight === "bad" || x.weight === "warn") && x.trust !== "computed");
      if (f) return out(`There's a sign of it: ${lower(f.text.split(/(?<=\.)\s/)[0].replace(/\.$/, ""))}.`, { points: [`Source: ${f.source}.`], next: "Ask how the car was used, and check the use section of its history report.", actions: histActions(c) });
      const m = milesView(c);
      return out(`Not known: nothing here says how it was used${c.historyRead ? "" : ", and no history report has been read"}.`, { points: [m?.high ? `About ${num(m.per)} miles a year is above average, but that alone doesn't show who drove it.` : ""], next: "Check the use section of its Carfax or AutoCheck, and ask the seller.", actions: histActions(c), ai: false });
    }
    case "dealer": {
      const sf = c.facts?.find((x) => x.topic === "seller" && (x.weight === "bad" || x.weight === "warn") && x.id !== "distance");
      const who = c.seller.name ?? "the seller";
      if (c.trust.stops.length) return out(`Don't trust this listing: ${lower(c.trust.stops[0])}.`, { next: "Don't send any money before you've seen the car and its title in person.", ai: false });
      return out(sf ? `Be careful: ${lower(sf.text.split(/(?<=\.)\s/)[0])}` : `Not confirmed: no scam sign was found in the ad, but nothing here verifies ${who}'s license or reviews.`, {
        points: [c.seller.sellers.length > 1 ? `Listing data shows ${c.seller.sellers.length} sellers for this VIN (${c.seller.sellers.slice(0, 3).join(", ")}${c.seller.sellers.length > 3 ? "…" : ""}).` : ""],
        next: `Look up ${c.seller.type === "private" ? "the name on the title and match it to their ID" : "its state dealer license and recent reviews, and call a number you find yourself"}.`, actions: [beforeGo("See the seller checks")], ai: false,
      });
    }
    // The seller's own inspection, or "a mechanic" nobody names: a claim, and no result is recorded from it.
    case "their-inspection": {
      const look = inspected(question);
      const mine = c.inspection ? `What counts here is your own mechanic's result: ${c.inspection.status === "passed" ? "no problem was named" : "they found issues"}.` : "";
      return out(look?.whose === "unsaid" ? "That counts only if it was your own mechanic, looking at this car: otherwise it's the seller's word." : "That's the seller's word, not an inspection of yours: get your own before you pay.", {
        points: [mine, look?.whose === "unsaid" ? "If it was yours, say \"my mechanic found nothing wrong\", or what they found: you'll be asked to confirm a clean result." : look?.result === "issues" ? "Take a problem they admit to as real, and have your mechanic say what it costs." : "A seller's inspection is the seller checking the seller's car, and leaves out what they'd rather not say.", "Ask for the written report, with the shop's name, the date and the VIN."],
        next: "Book an independent mechanic near the seller, and make the deal depend on it in writing.", actions: [beforeGo("See the inspection list")], ai: false,
      });
    }
    case "not-enough":
      return out("No: that isn't enough on its own, because it can't show leaks, worn parts, rust or hidden repairs the way a mechanic's inspection on a lift can.", { points: ["A scan only reads stored codes, and those can be cleared the day before you come."].filter(() => /obd|scan|code/i.test(question)), next: "Use it to decide whether to go on, then have your own mechanic inspect it before you pay.", actions: [beforeGo("See the inspection list")], ai: false });
    // A pass clears one step; the rest is listed, and nothing here says to buy.
    case "if-passes": {
      const left = [...s.open.map((x) => (x === "title" ? "a clean title on record" : "an accident history on record")), "the paper title, in the seller's name", "the final price with every fee"];
      return out(no ?? soft ? `Not on that alone: ${no ?? soft}, and a clean inspection doesn't change that.` : `Not on that alone: a pass clears that step only${s.openText ? `, and ${s.openText}` : ""}.`, {
        points: [`Still open: ${list(left)}.`, c.battery && batteryNote(c.battery).over ? "Ask for the hybrid battery's health test in the same visit: a general inspection may leave it out." : ""], next: s.open.length ? HISTORY : "See the paper title and the seller's ID, then agree the final price in writing before you pay.", actions: histActions(c), ai: false,
      });
    }
    case "lemon":
      return out("Not known from this check: whether it was ever bought back as a lemon, or has a fault that keeps coming back.", { points: ["Some states mark the title of a car its maker bought back, so look for that on the history report and the paper title.", "The same repair again and again in the service records is the other sign."], next: "Get the history report, and ask a brand dealer what warranty repairs are on record for this VIN.", actions: histActions(c), ai: false });
    case "if-found":
      return out("Then don't agree to a price yet: get the repair quoted in writing, and take it off the offer or walk away.", { points: [/\brust/i.test(question) ? "Ask where it is: rust on the frame, brake lines or suspension mounts is a reason to walk away, not to haggle." : "Walk away if it's the frame, the air bags or something nobody will put a price on."], next: "Tell VinVerdict what they found (\"my mechanic found…\") and it's added to this car.", actions: [beforeGo("See the inspection list")], ai: false });
    // Whatever a report says about the car, nobody can sell it to him without its title.
    case "no-title": {
      const other = /\bname\b|\b(?:mom|mother|dad|father|brother|sister|wife|husband|friend|uncle|cousin|son|daughter)/i.test(question);
      return out(`Don't pay until you've seen the title itself, in the seller's name${c.seller.type === "dealer" ? " or signed over to the dealer" : ""}, with this car's VIN on it.`, {
        points: [
          /\bregist\w*|\bplates?\b|\btags?\b|\bbill of sale\b/i.test(question) ? "Without it you may not be able to put the car in your name: ask your state's DMV what it accepts before any money moves." : "",
          other ? "If it's in somebody else's name, that person has to sign it over, so meet them and match their ID to the title." : "",
          /\b(?:bank|lender|loan|lien)/i.test(question) ? "If a lender holds it, close the sale at the lender, so the loan is paid and the title released in front of you." : "",
          "A title that's lost, late or held by somebody else is the seller's to sort out first: they can order a replacement from their DMV.",
        ], next: "Ask for a photo of the front and back now, and match its VIN and name to the car and the seller's ID.", actions: histActions(c), ai: false,
      });
    }
    case "inspection": {
      const refused = /\brefus|\bden(?:y|ies|ied)\b|\b(?:they|he|she|seller|dealer|owner)\b[^.?!]{0,16}\b(?:won'?t|wont|not|doesn'?t|don'?t|says? no|said no)\b/i.test(question);
      if (/\bafter\b[^.?!]{0,20}\b(?:pay|paid|buy|bought|purchase)\b|\b(?:sign|pay|commit)\w*\b[^.?!]{0,24}\bbefore\b/i.test(question)) return out("Have it inspected before you pay or sign, not after: once they have your money, what the inspection finds is your problem.", { points: ["A seller with nothing to hide has no reason to want the money first."], next: "Say you'll pay the same day your own mechanic clears it, and move on if they refuse.", actions: [beforeGo("See the inspection list")], ai: false });
      if (refused) return out("Walk away if they won't budge: don't buy a car whose seller won't let your own mechanic inspect it.", { points: ["A dealer's own inspection isn't a substitute: it's the seller checking the seller's car.", "Offer to pay for it and to have it done at a shop near them, so there's no good reason to say no."], next: "Say in writing that the deal depends on your mechanic's inspection. If the answer is still no, move on.", actions: [beforeGo("See the inspection list")], ai: false });
      if (c.inspection) return out(`Your own mechanic has already looked at it, by what you told this page: ${c.inspection.status === "passed" ? "no problem was named" : "they found issues"}.`, { points: ["Have it looked at again only if something changed since."], actions: [beforeGo("See the inspection list")], ai: false });
      const friend = /\b(?:buddy|friend|dad|father|brother|uncle|cousin|myself|my ?self|neighbou?r)\b/i.test(question);
      return out(`${friend ? "A friend's look helps, but it doesn't replace a mechanic's inspection" : "Don't skip the inspection"}: nobody has inspected this car yet, and it's the one check no record can replace.`, { points: [accidentKnown(c) ? "Ask for the repaired area to be looked at on a lift: how bad the accident was isn't known." : "It finds leaks, worn parts and hidden repairs before you pay instead of after."], next: "Book an independent mechanic near the seller, and make the deal depend on it in writing.", actions: [beforeGo("See the inspection list")], ai: false });
    }
    case "safe": {
      const stars = c.crash?.find((x) => x.overall != null)?.overall;
      return out(serious ? `Not settled: ${serious.plain}, and nobody has inspected this car.`.replace("nobody has inspected this car", c.inspection ? "that comes before anything else" : "nobody has inspected this car") : `Not known for this car: ${c.inspection ? "only an inspection of the brakes, tires, structure and air bags can say" : "nobody has inspected it"}${s.openText ? `, and ${s.openText}` : ""}.`, {
        points: [stars ? `The model scored ${stars} of 5 stars overall in NHTSA's crash tests. That's about the design, not this car's condition.` : "", c.recalls && !c.recallsChecked ? "Whether its recalls were done isn't known either." : ""],
        next: accidentKnown(c) ? "Have a body shop check the structure and the air bags before you drive it home." : "Have a mechanic check the brakes, tires, structure and warning lights before you drive it home.", actions: [beforeGo("See the inspection list"), { kind: "go", label: "See recalls and crash tests", target: "#safety" }], ai: false,
      });
    }
    case "title": {
      const t = c.fitCar?.title;
      // "Any title issues" wants the opposite yes to "is it clean": the record is said instead of either.
      const asksBrand = BRAND.test(question) || /\b(?:problems?|issues?|wrong|bad)\b/i.test(question);
      const onReport = t?.status === "clean" && !s.open.includes("title");
      const sure = histActions(c);
      if (serious?.brand) return out(`${asksBrand || leaning(question) !== "good" ? "It's on record" : "No"}: ${serious.text}.`, { points: ["A brand stays with the car for good, even after a repair.", t?.from === "the ad" ? "That's the seller's own ad saying so." : ""], next: "Skip it, or see the title itself and the repair papers before you talk price.", actions: sure, ai: false });
      const also = accidentKnown(c) ? `, and ${serious!.plain}` : "";
      if (onReport) return out(also ? `The title shows no brand on the report you added${also}.` : asksBrand ? "No brand is on the report you added." : `${leaning(question) === "good" && !serious ? "Yes: the" : "The"} report you added shows no title brand.`, { points: ["See the paper title before you pay: the VIN and the seller's name must match."], ai: false });
      const claimed = t?.status === "clean";
      return out(`Not confirmed: ${claimed ? "a clean title is only the ad's word" : "no record here shows its title"}${also}.`, { points: ["No title brand is on record here either, but that doesn't clear it."], next: "Get the history report, and see the paper title: the VIN and the seller's name must match.", actions: sure, ai: false });
    }
    case "brand": {
      if (serious?.brand) return out(`${nay}: ${serious.text}.`, { points: ["A brand stays with the car even after it's fixed, and the fair prices here are for clean titles."], next: "Skip it, or get the pre-repair photos, parts invoices and state rebuilt inspection before anything else.", actions: histActions(c), ai: false });
      return out(`${leaning(question) === "good" ? "No, not on their word" : "Be careful"}: "rebuilt" is a title brand that stays with the car even after it's fixed${c.rules?.cleanTitle ? ", and your rule is a clean title" : ""}.`, {
        points: ["Ask for photos from before the repair, the parts invoices and the state's rebuilt-title inspection papers.", "The fair prices here are for clean titles, so they wouldn't apply to it."],
        next: "Confirm the title's status with a history report, then have a body shop check the repair before you talk price.", actions: histActions(c), ai: false,
      });
    }
    case "lien":
      return out("Not known from this check: whether a lender still has a claim on it.", { points: ["If money is owed, the lender has to be paid and release the title before it can be yours."], next: "Ask to see the paper title and look for a lienholder's name, and ask your state's DMV whether a lien is recorded on the VIN.", ai: false });
    // A recorded total loss or brand answers it; otherwise the page's section says where to look by VIN.
    case "totaled": {
      const hit = [...c.trust.stops, ...c.stops].find((x) => BRAND.test(x));
      if (!serious?.brand && !hit) return /\binsur/i.test(question) ? out("Not known from this check: whether an insurer ever paid out on this car.", { points: [c.nicbLink ? "The free NICB check shows insurance total losses for this VIN, but not smaller claims." : "", "Smaller claims only show if somebody reported them, so ask the seller too."], next: "Get the history report: it lists reported damage and total losses.", actions: histActions(c), ai: false }) : null;
      return out(`It's on record: ${hit ? warned(hit) : serious!.text}.`, { points: ["Ask what happened, and for the insurer's papers and photos from before the repair."], next: "Skip it, or see the title itself and the repair papers before you talk price.", actions: histActions(c), ai: false });
    }
    case "as-is":
      return out("As-is means repairs are yours to pay for once you buy it, so your own inspection has to come first.", { points: ["Dealers must post a Buyers Guide on the car that says whether it's sold as-is or with a warranty, and some states limit as-is sales.", c.battery && batteryNote(c.battery).over ? `That includes the hybrid battery: it's past ${batteryNote(c.battery).term}.` : ""], next: "Read the Buyers Guide, get any promise in writing, and have a mechanic inspect it before you sign.", actions: [beforeGo("See the inspection list")], ai: false });
    case "payment":
      return out(`${serious ? `${upper(serious.plain)}, so nothing yet. When you do pay, use` : "Use"} a cashier's check from your own bank, or pay at the dealer's office, once you've seen the car, its title and the seller's ID.`, { points: ["Never a wire, a gift card or a payment app: that money can't be pulled back.", "Get a signed bill of sale or buyer's order before you hand it over."], next: "Agree the full price with every fee in writing first, then have the check made out for it.", actions: [beforeGo("See the seller checks")], ai: false });
    case "resale": {
      const y = c.perYear;
      return out(y ? `About ${$(y.running ? y.total - y.running : y.total)} a year for the value it loses plus tax and fees, over ${y.years} years; the loss alone in one year isn't worked out here.` : "Not known: this check has no figure for how much value it will lose.", { points: ["A quick sale usually costs more than that: you pay tax and fees once, and a dealer pays less than it sells for."], next: "See the yearly cost, and compare what the same car a year older sells for now.", actions: [{ kind: "go", label: "See the costs", target: "#costs" }], ai: false });
    }
    case "report-trust":
      return out("Trust what it lists, not what it leaves out: a Carfax or AutoCheck only shows what was reported to it.", {
        points: ["An accident nobody reported won't be on it, so a clean report lowers the risk but doesn't prove there was none.", accidentKnown(c) ? `Here, ${serious!.plain}, so see how the report describes it.` : c.historyRead ? "" : "No report has been read here yet."],
        next: c.historyRead ? "Have a mechanic look for repaired damage the report wouldn't show." : "Open it yourself, match its VIN to the car, and still have a mechanic look for repaired damage.", actions: histActions(c), ai: false,
      });
    case "warranty": {
      const b = c.battery ? batteryNote(c.battery) : null;
      return out(b ? `Only the hybrid battery's warranty is known here: ${b.over ? `it's past ${b.term}` : `${b.left} should be left by the maker's terms`}.` : "Not known: no warranty terms for this car are on this page.", {
        points: ["Whether any other maker's, certified or extended warranty is left, and whether it passes to you, isn't on this page."], next: "Give a brand dealer the VIN and ask what warranty is left and whether it transfers to you.", ai: false,
      });
    }
    case "battery-done": {
      const f = c.facts?.find((x) => x.trust !== "computed" && x.trust !== "outside" && /battery/i.test(x.text) && /\b(?:replaced|new|changed)\b/i.test(x.text) && !/not known|warranty/i.test(x.text));
      return out(f ? `There's a mention of it, but no proof here: ${lower(f.text.split(/(?<=\.)\s/)[0].replace(/\.$/, ""))}.` : `Not known: nothing here says whether the ${c.battery ? "hybrid battery" : "battery"} was ever replaced.`, {
        points: [f ? `Source: ${f.source}.` : "", c.battery && batteryNote(c.battery).over ? `The original one is past ${batteryNote(c.battery).term}, so a replacement would be worth proving.` : ""], next: "Ask for the invoice, with its date and miles, and have the battery tested either way.", ai: false,
      });
    }
    case "battery-12v":
      return out(`Not known: nobody has tested the 12-volt battery${c.battery ? ", which is separate from the hybrid battery" : ""}.`, { points: ["It's an ordinary wear part, like tires."], next: "Read the date on it, and have it load-tested at the inspection.", actions: [beforeGo("See the inspection list")], ai: false });
    case "claim":
    case "no-report": {
      // "Do I need the report": yes when it's needed, said first.
      if (topic === "no-report" && /\b(?:do|should|must|would) i (?:\w+ )?(?:need|get|buy|pay|have to)\b|\b(?:is|are) [^.?!]{0,30}\b(?:needed|necessary|required)\b/i.test(question) && !/\b(?:no|without|won'?t|not have|doesn'?t|dont)\b/i.test(question)) {
        const need = s.open.length || (serious && !c.historyRead);
        return out(need ? `Yes, before you pay: ${serious ? serious.plain : s.openText}${serious && s.openText ? `, and ${s.openText}` : ""}.` : `You already have it: the report you added covers its history${serious ? `, and ${serious.plain}` : ""}.`, {
          points: [need ? "Ask the seller for it first: a dealer can run one in minutes, often free to you." : "Match its VIN to the car, and still have a mechanic look for repairs it wouldn't show.", need && c.nicbLink ? "The free NICB check shows reported thefts and insurance total losses in the meantime." : ""], next: need ? "Ask the seller for the Carfax or AutoCheck; if they won't, buy one before you pay." : step(), actions: histActions(c), ai: false,
        });
      }
      if (topic === "no-report" && serious) return out(`Not on this car: ${serious.plain}, so you need the full report before anything else.`, { points: ["A dealer can run one in minutes, so ask why it isn't there."], next: "Ask the dealer for the Carfax or AutoCheck; if they won't, buy one before you pay.", actions: histActions(c), ai: false });
      if (topic === "no-report") return out(s.open.length ? `It's fine to look, not to pay: without a report, ${s.openText}.` : "It's fine: the report you added already covers its history.", { points: [c.nicbLink ? "The free NICB check shows reported thefts and insurance total losses in the meantime." : "", "A dealer can run one in minutes, so ask why it isn't there."], next: "Ask the dealer for the Carfax or AutoCheck; if they won't, buy one before you pay.", actions: histActions(c), ai: false });
      if (serious) return out(`Don't rely on it: ${serious.plain}.`, { points: [c.historyRead ? "" : "No history report has been read here yet, so see what it says for yourself."], next: c.historyRead ? step() : HISTORY, actions: histActions(c), ai: false });
      return out(s.open.length ? `Not proven yet: that's the ad's word, and ${c.historyRead ? s.openText : "no history report has been read here"}.` : leaning(question) === "good" ? "Yes: the report you added lists no accident and no title brand." : "The report you added lists no accident and no title brand.", {
        points: [s.open.length ? "No accident or title problem is on record here, but no record here clears it either." : ""], next: s.open.length ? "Open the Carfax yourself and match its VIN to the car, then add it here." : step(), actions: histActions(c), ai: false,
      });
    }
    case "accident": {
      if (accidentKnown(c)) {
        const read = c.historyRead;
        return out(read ? "The report you added has the details: see how the damage is described there." : `Not known yet: ${c.fitCar!.accident.from ? `${c.fitCar!.accident.from.replace(/: (\d+) reported$/, " reports $1 accident")}` : "an accident is reported"}, but not how bad it was${/air ?bags?/i.test(question) ? " or whether the air bags went off" : ""}.`, {
          points: ["It could be a scraped bumper or bent structure: the full report gives the date and damage, and a body shop can check the repair."], next: "Get the full Carfax or AutoCheck, then have a body shop look at the repair.", actions: histActions(c), ai: false,
        });
      }
      return out(s.open.includes("accident history") ? "None is on record here, but that's not confirmed: no history report has been read." : "No accident is on the report you added.", { points: ["Listing data adds bad news but never clears a car."], next: s.open.length ? HISTORY : step(), actions: histActions(c), ai: false });
    }
    case "why-cheap": {
      if (serious) return out(`A possible reason is on record: ${serious.plain}.`, { points: [e && c.price ? `${$(c.price)} is ${place(c.price, e).text}.` : ""], next: serious.brand ? "Skip it, or see the repair papers before you talk price." : fullReport, actions: histActions(c), ai: false });
      if (!e || !c.price) return null;
      const p = place(c.price, e);
      const mid = (e.low + e.high) / 2;
      const why = concerns(c).filter((x) => !/miles away/.test(x)).slice(0, 2);
      const head = p.where === "below" ? `Nobody has said why, so treat it as a question: ${$(c.price)} is ${p.text}` : c.price < mid ? `It's low but not strangely low: ${$(c.price)} is ${p.text.replace("inside", "near the bottom of")}` : `It isn't cheap for this car: ${$(c.price)} is ${p.text}`;
      const cut = c.checks.find((x) => /^Price already cut/.test(x));
      return out(`${head}.`, { points: [why.length ? `What could explain a low price here: ${list(why)}.` : "", cut ? `${cut}.` : ""], next: s.open.length ? "Ask the dealer why, and get the history report before you believe the answer." : "Ask the dealer why it's priced there.", actions: histActions(c) });
    }
    case "catch":
      return caught();
    case "part": {
      const part = partOf(question)!;
      const k = c.problems.top.findIndex((t) => part.nhtsa.test(t.area));
      const who = c.problems.who ?? "same model year";
      if (!c.problems.complaints) return out(`Not known: owner complaints weren't loaded for this car, and nobody has checked its ${part.name}.`, { next: part.check, actions: [beforeGo("See the inspection list")] });
      const are = part.plural ? "are" : "is";
      if (k < 0) return out(`The ${part.name} ${part.plural ? "aren't" : "isn't"} among what owners report most, but this car's own haven't been checked.`.replace("own haven't", part.plural ? "own haven't" : "own hasn't"), { points: [complaintsText(c) ? `Owners report the ${complaintsText(c)}.` : ""], next: part.check, actions: [beforeGo("See the inspection list")], ai: false });
      const n = c.problems.top[k].count;
      const tie = c.problems.top[0].count === n;
      return out(tie ? `${part.plural ? "Check them" : "Check it"}: the ${part.name} ${are} among the most reported problems, ${n} of ${num(c.problems.complaints)} owner complaints to NHTSA about the ${who}.` : `Some owners report the ${part.name}: ${n} of ${num(c.problems.complaints)} complaints to NHTSA about the ${who}, behind the ${areaName(c.problems.top[0].area)} (${c.problems.top[0].count}).`, {
        points: [c.problems.top[k].when ?? "", `That counts complaints, not how often it fails, and nobody has checked this car's ${part.name}.`], next: part.check, actions: [beforeGo("See the inspection list")], ai: false,
      });
    }
    case "breaks": {
      const t = complaintsText(c);
      if (!t && !c.problems.known.length) return out(c.problems.complaints === 0 ? "Nothing stands out: NHTSA has no owner complaints for this model year." : "Not known: owner complaints weren't loaded for this car.", { next: "Have a mechanic check it before you pay.", actions: [beforeGo("See the inspection list")] });
      return out(t ? `Owners most often report the ${t}.` : `Known for this model year: ${list(c.problems.known.slice(0, 2))}.`, {
        ai: false,
        points: [t && c.problems.known.length ? `Known for this model year: ${list(c.problems.known.slice(0, 2))}.` : "", whens(c), t ? "Those are counts of complaints, not how often it fails; more cars sold means more complaints." : ""],
        next: topCheck(c), actions: [beforeGo("See the inspection list"), { kind: "go", label: "See complaints and recalls", target: "#safety" }],
      });
    }
    case "checklist": {
      const first = c.problems.top.slice(0, 2).map((t) => areaName(t.area));
      const things = [`the VIN plate against the title`, ...(c.mileage.miles ? [`the odometer against ${num(c.mileage.miles)} miles`] : []), ...(first.length ? [`the ${list(first)} (what owners report most)`] : []), ...(c.battery ? ["the hybrid battery's health"] : [])];
      if (c.inspection || things.length < 3) return null;
      return out(`${upper(["", "one", "two", "three", "four"][things.length] ?? "these")} things first: ${things.slice(0, -1).join(", ")}, and ${things[things.length - 1]}.`, {
        points: ["Start it cold: listen, then check for warning lights and a straight, quiet stop on the drive.", accidentKnown(c) ? "Look for repainted panels and uneven gaps: an accident is reported." : ""], next: "Bring your own mechanic, or book an inspection near the dealer.", actions: [beforeGo("See the inspection list")], ai: false,
      });
    }
    case "longevity": {
      const b = c.battery ? batteryNote(c.battery) : null;
      return out(`Nobody can say: no record predicts how long it will last${c.mileage.miles ? `, and at ${num(c.mileage.miles)} miles its service history decides it` : ""}.`, {
        points: [b?.over ? `The part to worry about is the hybrid battery: it's past ${b.term}.` : "", complaintsText(c, 2) ? `Owners report the ${complaintsText(c, 2)}.` : ""], next: b ? "Ask for the service records, and have the hybrid battery tested." : "Ask for the service records, and have a mechanic inspect it.", actions: [beforeGo("See the inspection list")],
      });
    }
    case "miles": {
      const m = milesView(c);
      if (!m) return null;
      // Another number than this car's ("is 100k miles a lot?"): the page's own answer compares it.
      const other = /\b(\d{1,3}(?:,\d{3})+|\d{4,6}|\d{1,3}(?:\.\d)?\s?k)\s*(?:miles|mi)\b/i.exec(question);
      if (other) {
        const raw = other[1].replace(/[,\s]/g, "");
        const n = /k$/i.test(raw) ? parseFloat(raw) * 1_000 : Number(raw);
        if (Math.abs(n - m.miles) > m.miles * 0.1) return null;
      }
      const b = c.battery ? batteryNote(c.battery) : null;
      const says = m.how === "very high" ? "That's very high" : m.how === "above average" ? "It's high" : m.how === "suspiciously low" ? "They're suspiciously low" : m.how === "low" ? "They're low" : "About normal for its age";
      return out(`${says}: ${num(m.miles)} miles over ${m.age} is about ${num(m.per)} a year, and a typical car does about 13,500.`, {
        points: [b?.over ? `What to worry about more is the hybrid battery: it's past ${b.term}.` : "", m.high && e?.label ? `The fair range (${range(e)}) already counts its miles.` : ""],
        next: m.how === "suspiciously low" ? "Check the odometer readings on its history report." : m.high ? "Ask how the car was used, and for its service records." : "Ask for the service records: they matter more than the number.",
        actions: [{ kind: "link", label: "FHWA: average miles a year", href: "https://www.fhwa.dot.gov/ohim/onh00/bar8.htm" }],
      });
    }
    case "offer": {
      const d = dealAnswer({ car: c.car, asking: c.price, dealerFee: c.dealerFee, auctionSold: c.auctionSold, auctionDate: c.auctionDate, estimate: e ? { low: e.low, high: e.high, open: e.open, walk: e.walk, basis: e.basis } : null, otherListing: c.otherListing, leverage: c.leverage, dealer: c.dealer, scam: c.trust.stops, concerns: c.trust.checks, inspection: c.inspection ?? null });
      if (no && (!e?.open || !e.walk || serious?.stop || serious?.brand)) return out(`Don't make an offer: ${no}.`, { points: [serious?.brand ? "The fair prices here are for clean titles, so no figure is given for this one." : ""], next: "Skip it, and check the next car.", ai: false });
      if (soft) return out(`Hold any offer: ${soft}.`, { points: [e?.open ? `On price alone it would start at ${$(e.open)}; how bad the accident was should bring that down further.` : ""], next: "Get the full history report before you name a price.", actions: histActions(c), ai: false });
      if (!e?.open || !e.walk) return null;
      const walk = Math.min(e.walk, c.price ?? e.walk);
      const before = c.dealerFee ? `, before the ${$(c.dealerFee)} fee` : "";
      if (no) return out(`Nothing, by ${s.whose}: ${no}. If you'd still consider it, start at ${$(e.open)} and don't go above ${$(walk)}${before}.`, { points: [accidentKnown(c) ? "How bad the accident was should bring that down further, and that isn't known yet." : ""], next: accidentKnown(c) ? "Get the full history report before you name a price." : null, actions: histActions(c), ai: false });
      const cheap = !!(c.price && c.price <= e.open);
      if (cheap) return null;
      return out(`Start at ${$(e.open)}, and don't go above ${$(walk)}${before}.`, { points: [c.price ? `They ask ${$(c.price)}, which is ${place(c.price, e).text}.` : `The fair range is ${range(e)}.`, s.openText ? `Hold the offer until the history is in: ${s.openText}.` : ""], quote: d.message ?? undefined, next: s.open.length ? "Ask for the history report first, then send the offer." : "Send the offer, and ask for the out-the-door price.", actions: d.message ? [{ kind: "copy", label: "Copy the message", text: d.message }] : [], ai: false });
    }
    case "next":
      if (soft) return out(`Get the full history report first: ${soft}.`, { points: ["After that: a body shop's look at the repair, your own mechanic, then the price."], next: null, actions: histActions(c), ai: false });
      if (no) return out(`Move on: ${no}.`, { points: [c.historyRead ? "" : "If you'd still consider it, the full history report comes before anything else."], next: c.historyRead ? "Check the next car." : "Check the next car, or get this one's full history report.", actions: histActions(c), ai: false });
      return out(`${step()}${s.openText && /Carfax/.test(step()) ? ` ${upper(s.openText)}.` : ""}`, { points: ["After that: the questions for the seller, then your own mechanic, then the price."], next: null, actions: /Carfax/.test(step()) ? histActions(c) : [beforeGo("See the steps")], ai: false });
  }

  /** Is it worth it: at its price, at an amount he names, or as a yes or no. */
  /** What this check has against it, worst first. */
  function caught(): Direct {
    const all = concerns(c);
    const found = [...all.slice(0, 2), ...(s.openText ? [s.openText] : [])];
    return out(all.length ? `${["", "One thing", "Two things", "Three things"][found.length]} so far: ${found.length > 1 ? `${found.slice(0, -1).join("; ")}; and ${found[found.length - 1]}` : found[0]}.` : s.openText ? `None found so far, but ${s.openText}.` : "None found in what was checked.", { points: [all.length > 2 ? `Also: ${list(all.slice(2, 4))}.` : ""], next: s.open.length ? HISTORY : step(), actions: histActions(c) });
  }
  function worth(): Direct {
    const n = topic === "amount" || topic === "firm" ? (asked && !othersPrice(question) ? asked : c.price) : null;
    const conf: Action[] = e ? [priceGo] : [];
    const batteryPoint = c.battery && batteryNote(c.battery).over ? `The hybrid battery is past ${batteryNote(c.battery).term}, so a failure would be yours to pay for.` : "";
    if (no) {
      return out(`${nay}${nay === "No" && n && !/^asking/.test(no) ? `, not at ${$(n)} or any price` : ""}: ${no}.`, {
        points: [e && n ? `On price alone, ${$(n)} is ${place(n, e).text}.` : e && c.price ? `On price alone, ${$(c.price)} is ${place(c.price, e).text}.` : serious?.brand ? "The fair prices here are for clean titles, so none is given for this one." : "", accidentKnown(c) && !c.historyRead ? "How bad the accident was isn't known, so the price can't make up for it yet." : ""], next: accidentKnown(c) ? "Skip it, or get the full history report if you'd bend that rule." : "Skip it, and check the next car.", actions: conf,
      });
    }
    if (soft) return out(`Not yet: ${soft}.`, { points: [e && (n ?? c.price) ? `On price alone, ${$((n ?? c.price)!)} is ${place((n ?? c.price)!, e).text}, but the damage isn't counted until it's known.` : ""], next: fullReport, actions: histActions(c) });
    // Confirmed history and an amount or a price that fits is the most code ever says: worth inspecting, never "safe".
    const but = s.openText ? ` But don't pay until its ${list(s.open)} ${s.open.length > 1 ? "are" : "is"} confirmed.` : " Your mechanic's inspection is what's left.";
    if (n && topic !== "yes-no") {
      if (!e) return out(`Can't say if ${$(n)} is right yet: this car hasn't been priced, so there's no fair range to compare it with.`, { next: "Run the price check for what similar cars go for.", actions: [{ kind: "go", label: "Run the price check", target: "#price-check" }, { kind: "link", label: "Edmunds appraisal", href: GUIDE_LINKS.edmunds }], ai: false });
      const p = place(n, e);
      const walk = e.walk ? Math.min(e.walk, c.price ?? e.walk) : null;
      if (e.open && n < e.open && theirPrice(question)) return out(`On price, that's low: ${$(n)} is ${p.text}, and under the ${$(e.open)} this page would open at.${but}`, { points: [batteryPoint], next: s.open.length ? HISTORY : step(), actions: conf });
      if (e.open && n < e.open) return out(`It's a low first offer: ${$(n)} is ${$(e.open - n)} under the ${$(e.open)} this page suggests opening at.`, { points: [walk ? `Don't go above ${$(walk)}.` : ""], next: "Offer it if you like, and be ready to come up.", actions: conf });
      if (e.open && n === e.open && c.price && n < c.price) return out(`A good opening offer: ${$(n)} is what this page suggests starting at, against the ${$(c.price)} asked.`, { points: [walk ? `Don't go above ${$(walk)}.` : "", s.openText ? `Don't pay anything until its ${list(s.open)} ${s.open.length > 1 ? "are" : "is"} confirmed.` : ""], next: "Ask for the history report first, then make the offer.", actions: conf });
      if (p.where === "above") return out(`Too much: ${$(n)} is ${p.text}.`, { points: [walk ? `Don't go above ${$(walk)}.` : ""], next: e.open ? `Offer ${$(e.open)} to start.` : step(), actions: conf });
      if (walk && n > walk) return out(`It's fair but more than you should pay: ${$(n)} is ${p.text}, and the walk-away here is ${$(walk)}.`, { points: [openPoint], next: e.open ? `Offer ${$(e.open)} to start.` : step(), actions: conf });
      return out(`${p.where === "below" ? "A low price" : "A fair price"}: ${$(n)} is ${p.text}.${but}`, { points: [walk && n === walk ? `${$(walk)} is also the most to pay here, so there's no room above it.` : e.open && n > e.open ? `${$(e.open)} is where to start; ${walk ? `${$(walk)} is the most to pay` : ""}.`.replace("; .", ".") : "", c.dealerFee ? `The ${$(c.dealerFee)} dealer fee comes on top.` : "", batteryPoint], next: s.open.length ? HISTORY : step(), actions: conf });
    }
    const price = !c.price ? "there's no price yet" : e ? `${$(c.price)} is ${place(c.price, e).text}` : `${$(c.price)} hasn't been compared with similar cars yet`;
    const priceOk = !!(e && c.price && c.price <= e.high);
    // "Is this a rip off", "isn't it overpriced": a yes or a no would be read either way, so the price is said instead.
    if (leaning(question) !== "good" && topic !== "yes-no" && topic !== "whole" && e && c.price) {
      const at = place(c.price, e).where;
      return out(`${at === "above" ? "The price is high" : at === "below" ? "The price is low" : "The price is fair"}: ${price}${s.openText ? `, ${at === "above" ? "and" : "but"} ${s.openText}` : ""}.`, { points: [concerns(c).length ? `To settle: ${list(concerns(c).slice(0, 2))}.` : ""], next: s.open.length ? HISTORY : step(), actions: conf });
    }
    if (s.openText) return out(topic === "yes-no" ? `Not yet: ${s.openText}.` : priceOk ? `Maybe: ${price}, but ${s.openText}.` : `Not yet: ${price}, and ${s.openText}.`, { points: [topic === "yes-no" ? upper(`${price}.`) : concerns(c).length ? `Also: ${list(concerns(c).slice(0, 2))}.` : ""], next: HISTORY, actions: histActions(c) });
    return out(priceOk ? `Yes, worth seeing: ${price}, and nothing on record rules it out.` : `${e && c.price ? "Not at this price" : "Not settled yet"}: ${price}.`, { points: [concerns(c).length ? `To settle: ${list(concerns(c).slice(0, 2))}.` : ""], next: "Have an independent mechanic inspect it before you pay.", actions: conf });
  }
  return null;
}

/** The one thing most likely to cost him later, besides the title and history: the battery, or the miles. */
function worry(c: PageContext): string {
  const m = milesView(c);
  const b = c.battery ? batteryNote(c.battery) : null;
  if (b?.over) return `${m ? `At ${num(m.miles)} miles the` : "The"} hybrid battery is past ${b.term}, so its health test matters as much as the price.`;
  return m?.high ? `The miles are high for its age: about ${num(m.per)} a year.` : "";
}
/** When the most reported parts tend to go, against this car's miles, for the first one that says. */
function whens(c: PageContext): string {
  const t = c.problems.top.slice(0, 3).find((x) => x.when);
  return t ? `${upper(areaName(t.area))}: ${lower(t.when!)}` : "";
}

const brand = (c: PageContext) => (c.make ? c.make.charAt(0) + c.make.slice(1).toLowerCase() : null);
const topCheck = (c: PageContext) => {
  const p = c.problems.top[0];
  const k = p ? partOfArea(p.area) : null;
  return k?.check ?? "Have a mechanic check those parts before you pay.";
};
const partOfArea = (area: string) => partOf(areaName(area));

/** A direct answer as a page reply: the first sentence, code's own why, and the one next step. */
export const asReply = (d: Direct): Reply => ({ text: d.lead, points: d.points, actions: d.actions, quote: d.quote, ...(d.next ? { step: d.next } : {}) });

/** Four short questions chosen for this car, the most telling first; code answers each one's first sentence. */
export function starters(c: PageContext): string[] {
  if (c.trust.stops.length) return ["Is this a scam?", "What should I do next?", "Can I trust the seller?", "What would change your mind?"];
  const e = c.estimate;
  const m = milesView(c);
  const priced = !!(e && c.price && !c.priceHold);
  const broken = !!fitFor(c, "")?.items.some((i) => i.status === "unmet");
  const pick: [boolean, string][] = [
    [accidentKnown(c), "How bad is the accident?"],
    [priced && !broken && c.price! < (e!.low + e!.high) / 2 && /good|great|below/i.test(`${e!.label ?? ""}${c.price! < e!.low ? " below" : ""}`), "Why so cheap?"],
    [!!c.price, `Is it worth ${$(c.price ?? 0)}?`],
    [broken, "Would a lower price fix it?"],
    [priced && !broken && !!e!.open && c.price! > e!.open, "What should I offer?"],
    [!!m?.high, `Is ${Math.round((m?.miles ?? 0) / 1_000)}k miles too much?`],
    [!!c.dealerFee, `Is the ${$(c.dealerFee ?? 0)} fee normal?`],
    [!!c.battery, "Will the battery last?"],
    [stand(c, "").open.includes("title"), "Is the clean title real?"],
    [c.problems.top.length > 0, "What breaks on these?"],
    [true, "What's the catch?"],
    [true, "What should I do next?"],
    [true, "Is the dealer legit?"],
  ];
  return pick.filter(([on]) => on).map(([, q]) => q).slice(0, 4);
}

/** A page section's answer, opened with what's serious when the question (or the section, `always`) is about going on with it. */
/** The line in front of anything a free AI wrote: what's serious on record, whatever was asked and whatever the AI said. */
export function warning(c: PageContext, asked: string): string | null {
  const serious = c.sell ? null : seriousOf(c, asked);
  return serious ? `${upper(serious.plain)}.` : null;
}

export function leadWithSerious(text: string, asked: string, c: PageContext, always = false): string {
  const serious = c.sell ? null : seriousOf(c, asked);
  return serious && (always || GATED.test(plainAsk(asked))) ? named(text, serious) : text;
}

/** How to find out what no record says, by what was asked: the step has to fit the question. */
const FIND_OUT: [RegExp, string][] = [
  [/\brust\w*|\bcorro\w+|\bunder(?:neath|body|carriage)\b|\bframe\b/i, "Have it put on a lift and look underneath: the sills, wheel arches, brake lines and frame."],
  [/\bflood\w*|\bwater (?:damage|leak)|\bmold\b/i, "Look for silt under the seats and in the trunk, smell the carpets, and check the title for a flood brand."],
  [/\bstolen\b|\btheft\b/i, "Run the free NICB VINCheck, and match the VIN on the dash, the door and the title."],
  [/\bliens?\b|\bowed?\b|\bpaid off\b|\brepo\w*\b/i, "Ask to see the paper title: a lender named on it means a loan has to be cleared before you pay."],
  [/\bodometer\b|\brolled\b|\breal miles\b|\bmileage (?:real|right|true)\b/i, "Compare the odometer with the dated readings on the history report and the service records."],
  [/\bowners?\b|\bwho(?:'?s| has| is)? (?:had|owned)\b/i, "Open the history report: it lists the owners and how long each one kept it."],
  [/\b(?:check[- ]?engine|warning|dash) lights?\b|\bcodes?\b/i, "Have a mechanic read the stored codes, and don't pay until the cause is known."],
  [/\ba\/?c\b|\bair con\w*|\bheat(?:er|ing)?\b(?! seats?)/i, "Run the A/C on cold for ten minutes on the test drive, then the heat."],
  [/\bpaper ?work\b|\bdocuments?\b|\bbill of sale\b/i, "Ask for the title, a signed bill of sale or buyer's order, and the service records; your state's DMV site lists the rest."],
  [/\bdealers?\b[^.?!]{0,16}\b(?:had|before|owned)\b|\bchang\w+ hands\b|\brelist\w*/i, "Ask the seller why it keeps changing hands, and check the sale dates on the history report."],
  [/\bseller'?s car\b|\b(?:ad|listing|car|this|it) (?:even )?(?:real|legit|fake)\b|\breally (?:owns?|theirs|his|hers)\b/i, "See the car, its paper title and the seller's ID in person: the VIN and the names must match."],
  [/\bwhy\b[^.?!]{0,24}\b(?:sold|sell\w*|trad\w+|get\w* rid)\b/i, "Ask the seller why, then compare the answer with the sale dates on the history report."],
  [/\bdrive (?:it )?(?:to|home|back|across)\b|\broad ?trip\b|\blong drive\b/i, "Have a mechanic check the tires, fluids, brakes and warning lights before a long drive."],
  [/\bkeys?\b|\bfobs?\b/i, "Ask how many keys come with it, and try each one: lock, unlock and start."],
  [/\bcar ?play\b|\bandroid auto\b|\bbluetooth\b|\bphone\b/i, "Connect your own phone when you see it, before you pay."],
  [/\bsun ?roof\b|\bseats?\b|\bleather\b|\bawd\b|\b4wd\b|\ball[- ]wheel\b|\btrim\b|\boptions?\b|\bcamera\b|\bnavigation\b|\bcolou?r\b/i, "Ask the seller for the window sticker or a photo of it, and try it yourself when you see the car."],
  [/\bextended warrant|\bservice contract|\bgap insurance/i, "Read what it covers, what it leaves out and its full cost before you sign; it's optional."],
  [/\bfinanc\w*|\bloans?\b|\bcredit\b|\bcash\b|\bdown ?payment\b|\bpayments?\b/i, "Get a written rate from your own bank or credit union first, then compare the total cost with the dealer's."],
  [/\bship\w*|\btransport\w*/i, "Have the car inspected first, then get two written quotes from carriers you've looked up."],
  [/\binsur\w+/i, "Get an insurance quote by VIN before you buy."],
  [/\breturn\b|\brefund\b|\bmoney back\b|\bcancel\b(?! my)|\bback out\b|\bchange my mind\b|\bcontract\b|\bsign\w*\b/i, "Ask before you sign: read the contract's return terms, and get any promise in writing."],
  [/\boil\b|\bsmok\w+|\bleaks?\b|\bburn\w*/i, "Start it cold and watch for smoke and drips, and have a mechanic check the oil level and for leaks."],
  [/\btiming\b|\bbelts?\b|\bchain\b|\bservice(?:d)?\b|\bmaint\w+|\brecords?\b|\btune\b|\bspark\b|\bfluid/i, "Ask for the service records, and check them against the maker's schedule for this engine."],
  [/\btrade\b/i, "Get trade-in offers from two dealers in writing, and compare them with what similar cars sell for privately."],
  [/\b(?:too|how|years?|it) old\b|\bage\b/i, "Ask for the service records: how it was looked after matters more than its age."],
  [/\bscratch\w*|\bdents?\b|\bpaint\w*|\bbumper\b|\bglass\b|\bwindshield\b/i, "Ask for close photos in daylight, then walk around it and look for panels that don't match."],
  [/\bsmell\w*|\bodou?r\b|\bpets?\b|\binterior\b/i, "Sit in it with the windows closed before the seller airs it out."],
  [/\btow(?:ing)?\b|\bfit\b|\bcargo\b|\btrunk\b/i, "Check the owner's manual for this exact model and trim."],
  [/\bbattery\b/i, "Have the battery tested before you pay."],
  [/\bfull coverage\b/i, "Get an insurance quote by VIN before you buy."],
  [/\bhow much\b|\bcosts?\b|\bfix(?:ing)?\b|\brepairs?\b/i, "Get a written quote for that exact part or job, by VIN."],
];
const PUT_IT = "Ask now, before you travel, and don't pay until you have an answer you can check.";
/** The next step for a question nothing on the page answers: how to find that thing out. */
export const findOut = (question: string): string => FIND_OUT.find(([re]) => re.test(question))?.[1] ?? PUT_IT;

/** Said when nothing on the page answers it and no AI could (`tried`), or it's off: never a shrug, always how to find out. */
export function unknownAnswer(c: PageContext, tried: boolean, question = ""): Reply {
  // What's serious on record comes first even when there is no answer: a vague question still gets the warning.
  const first = c.sell ? null : warning(c, question);
  return {
    text: `${first ? `${first} ` : ""}Not known from this check${tried ? ", and the free AI couldn't answer it just now" : ""}.`,
    points: ["Put the question to the seller in writing, and to the mechanic who inspects it: a refusal is an answer too."],
    actions: [beforeGo("See the questions to ask")],
    step: findOut(plainAsk(question)),
  };
}

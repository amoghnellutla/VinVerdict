/**
 * Checks what the seller wrote back (pasted, or read from chat screenshots on
 * the device). Many scams only show after the first message: the deposit
 * request, the shipping story, the refusal to meet. This finds those, and
 * stories that change from the ad (miles, title, accidents), quotes the line,
 * and suggests a safe reply. Pure and browser-only in use: nothing is sent or
 * saved.
 */

import { hasUnnegated, normalizeText } from "@/lib/listing/text";
import type { ParsedListing } from "@/lib/listing/parse";
import { evaluateScamRules, type RuleHit } from "@/lib/scam/rules";
import { moneyBeforeViewing } from "@/lib/seller-demand";

/** The ad rules that can fire from words in a message. */
const MESSAGE_RULES = new Set([
  "pay-gift-card", "pay-wire", "pay-app-upfront", "pay-app", "deposit-first", "pay-third-party", "shipping-only", "seller-remote",
  "no-inspection", "rushed", "curbstoning", "lien", "title-washing", "auction", "odometer-unknown",
]);

export const NO_DEPOSIT = "I don't send money before I've seen the car and the title in person. Can we meet so I can see it first? I'll pay at a bank once everything checks out.";
const IN_PERSON = "I only buy a car I can see in person with the title. Can we meet locally?";

/** The safe reply to each warning, also the lines of the short seller draft (lib/evidence/requests). */
export const REPLY: Record<string, string> = {
  "pay-gift-card": NO_DEPOSIT,
  "pay-wire": NO_DEPOSIT,
  "pay-app-upfront": NO_DEPOSIT,
  "deposit-first": NO_DEPOSIT,
  "pay-app": "I'd rather pay at a bank, once the title is signed over to me.",
  // Not a negotiation and not a reply to whoever redirected the payment: what the buyer tells the business itself,
  // on a number they looked up (the warning's reason says how).
  "pay-third-party": "I'll pay only the business (or the person on the title) directly, in person or at a bank. I'm confirming the payment details with your office on its published number first.",
  "shipping-only": IN_PERSON,
  "email-hidden": "I'll keep our messages here on the site. When can I see the car and the title in person?",
  "seller-remote": IN_PERSON,
  "no-inspection": "I'll need my mechanic to inspect it before I buy. Is that OK?",
  rushed: "I'm interested, but I need a day to check the title and history. If it's still available after that, I'll come see it.",
  curbstoning: "Whose name is on the title? I need to buy from the person named on it, with matching ID.",
  lien: "Which bank holds the loan? I'd want to pay the bank directly and get the lien release.",
  "title-washing": "Can you send a photo of the title, front and back?",
  auction: "Was it bought at an insurance or salvage auction? Can you share the auction listing?",
  "odometer-unknown": "What does the title say about the mileage? Can you send a photo of it, and any service records that show past readings?",
  "story-miles": "Your message gives different miles from the ad. Could you send a photo of the odometer today?",
  "story-title": "The ad says the title is clean. Can you send a photo of the title, front and back?",
  "story-accident": "What was damaged, and do you have the repair invoice?",
};

export type ReplyHit = RuleHit & { quote: string | null; suggest: string | null };

const sentencesOf = (text: string) =>
  text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

// A reading with its unit ("198,000 miles", "98k mi", "198k km"), or without one ("198k", "198,000") when the sentence
// is about the odometer or mileage. Never a dollar amount, and never a bare 4-6 digit number without a unit (a year).
const MILES = /(?<![$\d.,])(\d{1,3}(?:,\d{3})+|\d{4,6}|\d{1,3}(?:\.\d)?\s?k)\b(?:\s*(miles|mi|km|kms|kilomet(?:er|re)s?)\b)?/g;
const ODO_CONTEXT = /\b(odometer|odo|mileage|miles|mi|km)\b/;
const KM_TO_MI = 0.621371;
// What a number of miles is about, from the words just before and after it. Only "current" readings can contradict
// the ad: "replaced at 60,000 miles" is a past service, "the ad says 98,000 miles" repeats the ad, "every 5,000 miles"
// is an interval, "100,000-mile warranty" a limit, "30 miles away" a distance.
// "my last car had 198,000 miles" is another car; "the replacement engine has 60,000 miles" is a part; "I drive 15,000
// miles a year" is use.
// "rejected": a reading the message denies ("198k, not 98k", "it's not 98k"): kept as evidence, never a claim.
export type MilesRole = "current" | "advertised" | "service" | "interval" | "warranty" | "distance" | "annual" | "part" | "other-car" | "rejected";
const SERVICE_BEFORE = /\b(replaced|rebuilt|swapped|installed|changed|serviced|done|put in|new|fixed|repaired|had|got)\b[^.!?]{0,40}\bat (about |around |roughly )?$/;
const OTHER_CAR = /\b(my|our|his|her|their|the) (last|old|previous|other|first|former|second|wife'?s|husband'?s|son'?s|daughter'?s|dad'?s|mom'?s|brother'?s|sister'?s)\b/;
const PART_BEFORE = /\b(replacement|replaced|swapped|rebuilt|remanufactured|reman|new|newer|used|different)\s+(engine|motor|transmission|trans|gearbox|battery|hybrid battery)\b[^.!?]{0,30}$/;
function roleOf(before: string, after: string): MilesRole {
  if (/^\s*(away|from (you|here|me)|drive|round ?trip|each way|one way)\b/.test(after)) return "distance";
  if (/^\s*(a|per|each|every|\/)\s?(year|yr|month|mo|week|day)\b/.test(after) || /\b(i|we|you)\s+(drive|commute|put on|do)\b[^.!?]{0,20}$/.test(before)) return "annual";
  if (PART_BEFORE.test(before)) return "part";
  if (OTHER_CAR.test(before) && !/\b(this|the) (car|one|vehicle|accord|camry|civic|corolla)\b[^.!?]*$/.test(before.replace(OTHER_CAR, ""))) return "other-car";
  if (/\b(every|each|intervals? of|after|until|within|up to)\s*$/.test(before) || /^\s*(intervals?|service intervals?)\b/.test(after)) return "interval";
  if (/\b(due|needs?|recommended)\b[^.;,]{0,30}\bat\s*$/.test(before) || /^\s*(?:of )?(?:warranty|left on)\b/.test(after)) return "service";
  if (/^[\s-]*(\/\s*\d+\s*(years?|yrs?)\s*)?(warranty|powertrain|coverage)\b/.test(after) || /\bwarranty\b[^.!?]{0,30}$/.test(before)) return "warranty";
  if (SERVICE_BEFORE.test(before) || /\b(ago|back)\b/.test(after.slice(0, 15))) return "service";
  if (/\b(the )?(ad|listing|post|posting)\b[^.!?]{0,20}\b(says?|said|shows?|listed|lists|had|has|was)\b[^.!?]{0,10}$|\b(listed|advertised) (it )?(at|as|with)\s*$/.test(before)) return "advertised";
  return "current";
}
/** `value` is in miles; `km` is the reading as given when it was in kilometers. */
export type MilesReading = { value: number; role: MilesRole; sentence: string; km?: number };
/**
 * Every mileage a message gives, in the order given, with what it's about. Read sentence by sentence: a sentence about
 * another car ("My last car was a Civic.") carries over to the next one that only says "it" ("It had 198,000 miles"),
 * until a sentence names this car again.
 */
export function milesReadings(raw: string): MilesReading[] {
  const out: MilesReading[] = [];
  let otherSubject = false;
  for (const sentence of sentencesOf(raw.trim().replace(/([^.!?\s])[ \t]*(?=\r?\n)/g, "$1."))) {
    const t = normalizeText(sentence);
    if (/^(this|the) (car|one|vehicle|accord|camry|civic|corolla|odometer)\b|\bthis (car|one|vehicle|accord|camry|civic|corolla)\b/.test(t)) otherSubject = false;
    const carriesOther = otherSubject && /^(it|that one|that car|that|she)\b/.test(t);
    const odo = ODO_CONTEXT.test(t);
    for (const m of t.matchAll(MILES)) {
      const rawN = m[1].replace(/,/g, "").replace(/\s/g, "");
      if (!m[2] && (!odo || /^\d{4,6}$/.test(rawN))) continue;
      const n = rawN.endsWith("k") ? Math.round(parseFloat(rawN) * 1000) : Number(rawN);
      if (!Number.isFinite(n) || n < 1000) continue;
      const km = !!m[2] && /^k/.test(m[2]);
      const before = t.slice(Math.max(0, m.index - 70), m.index);
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 40);
      let role = roleOf(before, after);
      if (role === "current" && carriesOther) role = "other-car";
      if ((role === "current" || role === "advertised") && /\b(?:not|isn'?t|never|no longer)\s*(?:even\s*)?$/.test(before)) role = "rejected";
      out.push({ value: km ? Math.round(n * KM_TO_MI) : n, role, sentence, ...(km ? { km: n } : {}) });
    }
    if (OTHER_CAR.test(t) && /\b(car|truck|vehicle|suv|van|one|accord|camry|civic|corolla|honda|toyota)\b/.test(t)) otherSubject = true;
  }
  return out;
}
/** The readings given as this car's mileage now, in order. */
function currentMiles(t: string): number[] {
  return milesReadings(t).filter((r) => r.role === "current").map((r) => r.value);
}
// A seller letting the buyer's mechanic look at the car ("ok fine, bring your mechanic", "an inspection is fine").
const INSPECT_OK = /\b(bring|take|have)\b[^.!?]{0,30}\b(mechanic|inspection|shop)\b|\b(inspection|inspect(ed|ing)?)\b[^.!?]{0,20}\b(is |are )?(fine|ok|okay|no problem|welcome|allowed)\b|\byou can (have it |get it )?inspect/;
// Access only once money has changed hands ("only after you pay me in full", "once you put down a $200 deposit"): not an
// inspection before buying, whatever the rest of the sentence allows.
const AFTER_PAY = /\b(?:only )?(?:after|once|when|until) (?:you(?:'ve| have)? )?(?:pa(?:y|id)|bought|buy|purchased?|sign(?:ed)?|put (?:down )?(?:a |the )?(?:\$?\d[\d,]*\s)?deposit|send (?:me )?(?:the |a )?(?:\$?\d[\d,]*\s)?(?:deposit|money|payment))\b|\bafter (?:the )?(?:payment|purchase|sale|deposit)\b|\b(?:pay|deposit)\b[^.!?]{0,20}\bfirst\b/;
const INSPECT_WORD = /\b(inspect\w*|mechanic|shop|ppi|look at it|check it out)\b/;
const DEPOSIT_WORD = /\bdeposit\b/;
// Limits on what the buyer can check ("no scanners", "you can't plug anything in").
const RESTRICT = /\bno (?:scanners?|obd|code (?:readers?|scanners?)|diagnostics?|lifts?)\b|\b(?:won'?t|will not|can'?t|cannot|don'?t) (?:let|allow) (?:you )?(?:to )?(?:plug|scan|put it on a lift|run (?:a )?diagnostics?)/;
const offFromAd = (said: number, ad: number) => Math.abs(said - ad) > Math.max(3000, ad * 0.1);

// A brand the seller only denies ("never had a salvage title") or a buyer's question repeated back ("you asked if it
// has a salvage title. It does not.") isn't a disclosure.
const BRAND = /\b(salvage|rebuilt|reconstructed|flood|branded|junk) title\b|\btitle is (salvage|rebuilt|branded)\b/;
const ECHOED = /\b(you asked|asked (me )?(if|whether)|asking (if|whether)|wondering (if|whether))\b/;
const brandSaid = (sentence: string) => {
  const s = normalizeText(sentence);
  if (ECHOED.test(s) || /\?\s*$/.test(s)) return false;
  return hasUnnegated(s, BRAND);
};

export function checkReplies(replies: string, listing: ParsedListing): ReplyHit[] {
  // Each line is its own message or statement: "Cash only" and, in another message, "98,000 miles today" aren't one
  // sentence (the rules read the text with line breaks collapsed, so a line without an end mark gets one).
  const text = replies.trim().replace(/([^.!?\s])[ \t]*(?=\r?\n)/g, "$1.");
  if (!text) return [];
  const sentences = sentencesOf(text);
  const quoteFor = (id: string): string | null => {
    const fires = (s: string) => evaluateScamRules({ text: s, listing, checklist: {} }).hits.some((h) => h.id === id);
    for (const s of sentences) if (fires(s)) return s;
    // A request split over two lines or sentences ("Send $150 via Zelle" / "to hold it before you see it") is quoted whole.
    for (let i = 0; i + 1 < sentences.length; i++) {
      const pair = `${sentences[i]} ${sentences[i + 1]}`;
      if (fires(pair)) return pair;
    }
    return null;
  };

  const out: ReplyHit[] = [];
  for (const h of evaluateScamRules({ text, listing, checklist: {} }).hits) {
    if (!MESSAGE_RULES.has(h.id)) continue;
    out.push({ ...h, id: `msg-${h.id}`, title: `In their reply: ${h.title.toLowerCase()}`, quote: quoteFor(h.id), suggest: REPLY[h.id] ?? null });
  }

  // Money asked for before seeing the car, in words the ad rules miss ("a hundred bucks to pencil you in, I'll share
  // the pickup address once that clears"): the same Stop as a plain "send a deposit".
  const PAID = new Set(["msg-pay-app-upfront", "msg-deposit-first", "msg-pay-gift-card", "msg-pay-wire"]);
  const demand = out.some((h) => PAID.has(h.id)) ? null : moneyBeforeViewing(text);
  if (demand) {
    const app = !!demand.method && !/gift|wire|western|moneygram/i.test(demand.method);
    const generic = out.findIndex((h) => h.id === "msg-pay-app");
    if (generic >= 0) out.splice(generic, 1);
    out.push({
      id: app ? "msg-pay-app-upfront" : "msg-deposit-first", action: "hide",
      title: app ? "In their reply: payment-app deposit upfront" : "In their reply: money before you see the car",
      reason: `They ask for ${demand.amount ? `$${demand.amount.toLocaleString("en-US")}` : "money"}${demand.method ? ` by ${demand.method}` : ""} ${demand.purpose === "address" ? "before you get the address" : demand.purpose === "reservation" ? "to hold the car for you" : "before you've seen the car"}. Money sent before you've seen the car and the title is the most common used-car scam, and it can't be recovered.`,
      quote: demand.quote, suggest: NO_DEPOSIT,
    });
  }

  // Stories that change from the ad.
  const t = normalizeText(text);
  const ad = listing.miles;
  // Every reading they gave, in the order they gave it: a correction ("sorry, typo: 121,000") is another claim, not
  // proof, so the whole sequence is kept (198,000 → 148,000 → 198,000 stays three claims) and the newest is quoted.
  // The same figure twice in a row is one claim said twice.
  const readings = ad ? milesReadings(t) : [];
  const said = readings.filter((r) => r.role === "current").map((r) => r.value).filter((n, i, all) => i === 0 || all[i - 1] !== n);
  if (ad && said.some((n) => offFromAd(n, ad))) {
    const kmOf = (n: number) => readings.find((r) => r.value === n && r.km)?.km;
    const fmt = (n: number) => `${kmOf(n) ? `${kmOf(n)!.toLocaleString("en-US")} km (about ${n.toLocaleString("en-US")} miles)` : n.toLocaleString("en-US")}${offFromAd(n, ad) ? "" : " (the ad's figure)"}`;
    // "198k, not 98k": the seller denies the ad's figure (kept as evidence, not as one of their readings).
    const disputes = readings.some((r) => r.role === "rejected" && !offFromAd(r.value, ad)) ? ` and disputes the ad's ${ad.toLocaleString("en-US")}` : "";
    const last = said[said.length - 1];
    const wait = "Until an odometer photo settles it, every figure is possible, so the price figures wait for it (the asking price stays).";
    out.push({
      id: "msg-story-miles", action: "flag",
      title: said.length > 1 ? "Their miles keep changing" : "Their miles don't match the ad",
      reason: said.length > 1
        ? `The ad says ${ad.toLocaleString("en-US")} miles; their messages say ${said.map(fmt).join(", then ")}. A seller's correction is another claim, not proof. ${wait}`
        : `The ad says ${ad.toLocaleString("en-US")} miles; their message says ${fmt(last)}${disputes} (${Math.abs(last - ad).toLocaleString("en-US")} apart). ${wait}`,
      quote: [...sentences].reverse().find((s) => currentMiles(normalizeText(s)).includes(last)) ?? null, suggest: REPLY["story-miles"],
    });
  }
  // Inspection, in the order they answered: refused, allowed, allowed only once you've paid. The latest answer
  // decides (refused → allowed → refused is a refusal again), and the earlier ones stay in the reason. A question
  // isn't an answer, and an allowance that waits for payment isn't an inspection before buying.
  const events: { kind: "refuse" | "allow" | "after-pay"; s: string; deposit: boolean }[] = [];
  const refuses = (s: string) => evaluateScamRules({ text: s, listing, checklist: {} }).hits.some((h) => h.id === "no-inspection");
  for (const s of sentences) {
    if (/\?\s*$/.test(s)) continue;
    const ns = normalizeText(s);
    if (INSPECT_WORD.test(ns) && AFTER_PAY.test(ns)) events.push({ kind: "after-pay", s, deposit: DEPOSIT_WORD.test(ns) });
    else if (refuses(s)) events.push({ kind: "refuse", s, deposit: false });
    else if (hasUnnegated(ns, INSPECT_OK)) events.push({ kind: "allow", s, deposit: false });
  }
  const last = events[events.length - 1];
  if (last) {
    const before = events.slice(0, -1).filter((e) => e.kind !== last.kind);
    const earlier = before.length ? ` Earlier: ${before.map((e) => `"${e.s}"`).join(", then ")}. The latest answer counts.` : "";
    const generic = out.findIndex((h) => h.id === "msg-no-inspection");
    const base = generic >= 0 ? out[generic] : null;
    if (generic >= 0) out.splice(generic, 1);
    if (last.kind === "refuse") {
      out.push({
        id: "msg-no-inspection", action: "hide", title: base?.title ?? "In their reply: won't allow an inspection",
        reason: `${base?.reason ?? "A seller who won't let your mechanic look at the car before you pay is hiding something, or is a scam."}${before.length ? ` They agreed earlier (${before.filter((e) => e.kind === "allow").map((e) => `"${e.s}"`).join(", ") || "with conditions"}), then refused again.` : ""}`,
        quote: last.s, suggest: REPLY["no-inspection"],
      });
    } else if (last.kind === "after-pay") {
      out.push({
        id: "msg-inspection-after-payment", action: "hide", title: `In their reply: an inspection only after you ${last.deposit ? "pay a deposit" : "pay"}`,
        reason: `Your mechanic could look at it only once money has changed hands. An inspection is for before you pay: after it, a problem it finds can't stop the sale${last.deposit ? ", and a deposit sent first is the most common scam" : ""}. Don't pay first.${earlier}`,
        quote: last.s, suggest: "I'll need my mechanic to inspect it before I pay anything, deposit included. Is that OK?",
      });
    } else if (before.length) {
      const first = before[0];
      out.push({
        id: "msg-inspection-agreed", action: "flag", title: "They refused an inspection, then agreed",
        reason: `First they wrote "${first.s}", later "${last.s}". Book the inspection at a shop you choose before any money changes hands, and walk away if it's refused again. It only counts once it's done.`,
        quote: last.s, suggest: "Great, thanks. Which day works for my mechanic to look at it?",
      });
    }
  }
  const limited = sentences.find((s) => !/\?\s*$/.test(s) && RESTRICT.test(normalizeText(s)));
  if (limited) {
    out.push({
      id: "msg-check-restricted", action: "flag", title: "They limit what you can check",
      reason: "A scanner reads stored and cleared trouble codes, and a test drive shows how it shifts, brakes and steers: limits on either can hide a problem. Ask why, and have your mechanic do it as part of the inspection.",
      quote: limited, suggest: "My mechanic will need to scan it for codes and drive it as part of the inspection. Is that OK?",
    });
  }
  const brandLine = sentences.find(brandSaid);
  if (brandLine && listing.titleStatus === "clean") {
    out.push({
      id: "msg-story-title", action: "hide", title: "Title isn't clean after all",
      reason: "The ad says clean title, but their message mentions a branded title. A branded title means major past damage and lower value.",
      quote: brandLine, suggest: REPLY["story-title"],
    });
  }
  const ACCIDENT = /\b(accident|fender bender|was hit|got hit|rear[- ]ended|body ?work|front end damage|minor damage)\b/;
  if (listing.accident === "none" && hasUnnegated(t, ACCIDENT)) {
    out.push({
      id: "msg-story-accident", action: "flag", title: "An accident the ad didn't mention",
      reason: "The ad says no accidents, but their message mentions one. Get the history report and the repair invoice, and price it lower.",
      quote: sentences.find((s) => ACCIDENT.test(normalizeText(s))) ?? null, suggest: REPLY["story-accident"],
    });
  }
  return out;
}

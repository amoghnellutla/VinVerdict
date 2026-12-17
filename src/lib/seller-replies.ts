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
  "pay-gift-card", "pay-wire", "pay-app-upfront", "pay-app", "deposit-first", "shipping-only", "seller-remote",
  "no-inspection", "rushed", "curbstoning", "lien", "title-washing", "auction", "odometer-unknown",
]);

export const NO_DEPOSIT = "I don't send money before I've seen the car and the title in person. Can we meet so I can see it first? I'll pay at a bank once everything checks out.";
const IN_PERSON = "I only buy a car I can see in person with the title. Can we meet locally?";

const REPLY: Record<string, string> = {
  "pay-gift-card": NO_DEPOSIT,
  "pay-wire": NO_DEPOSIT,
  "pay-app-upfront": NO_DEPOSIT,
  "deposit-first": NO_DEPOSIT,
  "pay-app": "I'd rather pay at a bank, once the title is signed over to me.",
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

const MILES = /\b(\d{1,3}(?:,\d{3})+|\d{4,6}|\d{1,3}(?:\.\d)?\s?k)\s*(?:miles|mi)\b/g;
// What a number of miles is about, from the words just before and after it. Only "current" readings can contradict
// the ad: "replaced at 60,000 miles" is a past service, "the ad says 98,000 miles" repeats the ad, "every 5,000 miles"
// is an interval, "100,000-mile warranty" a limit, "30 miles away" a distance.
type MilesRole = "current" | "advertised" | "service" | "interval" | "warranty" | "distance";
const SERVICE_BEFORE = /\b(replaced|rebuilt|swapped|installed|changed|serviced|done|put in|new|fixed|repaired|had|got)\b[^.!?]{0,40}\bat (about |around |roughly )?$/;
function roleOf(before: string, after: string): MilesRole {
  if (/^\s*(away|from (you|here|me)|drive|round ?trip|each way|one way)\b/.test(after)) return "distance";
  if (/\b(every|each|intervals? of)\s*$/.test(before) || /^\s*(intervals?|service intervals?)\b/.test(after)) return "interval";
  if (/^[\s-]*(\/\s*\d+\s*(years?|yrs?)\s*)?(warranty|powertrain|coverage)\b/.test(after) || /\bwarranty\b[^.!?]{0,30}$/.test(before)) return "warranty";
  if (SERVICE_BEFORE.test(before) || /\b(ago|back)\b/.test(after.slice(0, 15))) return "service";
  if (/\b(the )?(ad|listing|post|posting)\b[^.!?]{0,20}\b(says?|said|shows?|listed|lists|had|has|was)\b[^.!?]{0,10}$|\b(listed|advertised) (it )?(at|as|with)\s*$/.test(before)) return "advertised";
  return "current";
}
/** Every reading of the car's miles the message gives as its mileage now (the order of sentences doesn't matter). */
function currentMiles(t: string): number[] {
  const out: number[] = [];
  for (const m of t.matchAll(MILES)) {
    const raw = m[1].replace(/,/g, "").replace(/\s/g, "");
    const n = raw.endsWith("k") ? Math.round(parseFloat(raw) * 1000) : Number(raw);
    if (!Number.isFinite(n) || n < 1000) continue;
    const before = t.slice(Math.max(0, m.index - 70), m.index);
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 40);
    // Only the same sentence counts.
    const b = before.split(/[.!?]\s/).pop() ?? before;
    const a = after.split(/[.!?](\s|$)/)[0];
    if (roleOf(b, a) === "current") out.push(n);
  }
  return out;
}
// A seller letting the buyer's mechanic look at the car ("ok fine, bring your mechanic", "an inspection is fine").
const INSPECT_OK = /\b(bring|take|have)\b[^.!?]{0,30}\b(mechanic|inspection|shop)\b|\b(inspection|inspect(ed|ing)?)\b[^.!?]{0,20}\b(is |are )?(fine|ok|okay|no problem|welcome|allowed)\b|\byou can (have it |get it )?inspect/;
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
  // Every reading they gave, in the order they gave it: a correction ("sorry, typo: 121,000") is another claim,
  // not proof, so the whole sequence is kept and the newest is quoted.
  const said = ad ? [...new Set(currentMiles(t))] : [];
  if (ad && said.some((n) => offFromAd(n, ad))) {
    const fmt = (n: number) => `${n.toLocaleString("en-US")}${offFromAd(n, ad) ? "" : " (the ad's figure)"}`;
    const last = said[said.length - 1];
    const wait = "Until an odometer photo settles it, every figure is possible, so the price figures wait for it (the asking price stays).";
    out.push({
      id: "msg-story-miles", action: "flag",
      title: said.length > 1 ? "Their miles keep changing" : "Their miles don't match the ad",
      reason: said.length > 1
        ? `The ad says ${ad.toLocaleString("en-US")} miles; their messages say ${said.map(fmt).join(", then ")}. A seller's correction is another claim, not proof. ${wait}`
        : `The ad says ${ad.toLocaleString("en-US")} miles; their message says ${last.toLocaleString("en-US")} (${Math.abs(last - ad).toLocaleString("en-US")} apart). ${wait}`,
      quote: [...sentences].reverse().find((s) => currentMiles(normalizeText(s)).includes(last)) ?? null, suggest: REPLY["story-miles"],
    });
  }
  // An inspection refused and then allowed later in the conversation: no longer a Stop, but the refusal stays on
  // record next to the agreement (it's the inspection actually happening that settles it).
  const refused = out.findIndex((h) => h.id === "msg-no-inspection");
  if (refused >= 0) {
    const q = out[refused].quote;
    const from = q ? sentences.findIndex((s) => q.startsWith(s)) : -1;
    const agreed = from >= 0 ? sentences.slice(from + 1).find((s) => !/\?\s*$/.test(s) && hasUnnegated(normalizeText(s), INSPECT_OK)) : undefined;
    if (agreed) {
      out[refused] = {
        id: "msg-inspection-agreed", action: "flag", title: "They refused an inspection, then agreed",
        reason: `First they wrote "${q}", later "${agreed}". Book the inspection at a shop you choose before any money changes hands, and walk away if it's refused again.`,
        quote: agreed, suggest: "Great, thanks. Which day works for my mechanic to look at it?",
      };
    }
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

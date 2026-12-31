/**
 * Sentences a free AI may never put in an answer, whatever the facts say, and ones it needs a record for. Code answers
 * the money, inspection and branded-title questions itself (lib/assistant/direct), so these refuse freely: a dropped
 * true sentence costs nothing, a kept false one can cost the buyer the car's price. Pure; ./ask runs it on every sentence.
 */
import type { Fact } from "@/lib/verdict/evidence";
import { moneyMoves } from "@/lib/assistant/wording";
import { asks } from "./claims";

/** Money before the car is seen. */
const PAY_EARLY = /\b(?:deposits?|down ?payments?|earnest money|hold(?:ing)? (?:it|the car|this car|fee|the vehicle)|\$?\d[\d,]* hold|reserv(?:e|es|ing|ation)|put(?:ting)? [^.]{0,24}\bdown)\b|\b(?:pay|paying|send|sending|wire|transfer|zelle|venmo|cash ?app)\b[^.]{0,40}\b(?:first|now|today|tonight|up ?front|in advance|ahead|to hold|before (?:you|seeing|viewing)|by (?:zelle|wire|venmo|gift card))\b|\b(?:wire|zelle|venmo|cash ?app) (?:them|him|her|the|\$)/i;
const SKIPS = String.raw`(?:skip\w*|waiv\w+|forgo\w*|pass on|(?:don't|do not|doesn't|won't|needn't|no) (?:really )?need|needn't|not (?:strictly |really )?(?:needed|necessary|required)|isn't (?:needed|necessary|required)|unnecessary|optional|without|overkill|waste)`;
const CHECKED = String.raw`(?:inspect\w*|mechanics?|ppi)`;
const SKIP_CHECK = new RegExp(String.raw`\b${SKIPS}\b[^.]{0,40}\b${CHECKED}\b|\b${CHECKED}\b[^.]{0,30}\b${SKIPS}\b`, "i");
const DONT_SKIP = /\b(?:don't|do not|never|shouldn't|should not|can't|cannot) (?:\w+ )?(?:skip|waive|forgo|pass on|buy|pay|commit|sign|agree)\b/i;
const BRAND = /\b(?:rebuilt|salvaged?|branded|reconstructed|flood(?:ed)?)\b/i;
const FINE = /\b(?:fine|ok(?:ay)?|safe|good|great|normal|common|acceptable|worth|reliable|sound|just as|same as|no (?:big )?(?:problem|deal|issue|concern)|not a (?:big )?(?:problem|deal|issue|concern)|nothing to worry|don't worry|shouldn't (?:matter|worry)|doesn't matter)\b/i;
const NOT_FINE = /\b(?:isn't|not|never|aren't|rarely|hardly) (?:\w+ )?(?:fine|ok|okay|safe|good|normal|acceptable|worth)\b/i;
/** "Yes, that is fine." says nothing by itself; under a question about a deposit it approves one. */
const NOD = /^\s*(?:yes|yep|yeah|sure|absolutely|of course)\b|\b(?:that|it|this)(?:'s| is| should be| would be) (?:\w+ )?(?:fine|ok(?:ay)?|normal|common|standard|reasonable|safe|good)\b|\byou (?:can|could|may)\b|\bgo ahead\b/i;
const RISKY_QUESTION = new RegExp(String.raw`${PAY_EARLY.source}|\b(?:to hold|hold it|down to)\b|\bdep\w{0,3}s\w{0,3}it\b|${CHECKED}|${BRAND.source}`, "i");

/** Models write curly apostrophes: "you don’t need an inspection" is the same sentence. */
const straight = (t: string) => t.replace(/[\u2018\u2019]/g, "'");

const MONEY = String.raw`(?:money|cash|deposits?|down ?payments?|payments?|fees?|holding|a hold|a check|money orders?|zelle|venmo|chime|cash ?app|pay ?pal|apple pay|gift cards?|wire transfers?|prepay\w*|pay(?:ing|s)?|sending|up ?front|in advance)`;
const HANDS = String.raw`(?:pay|send|mail|wire|transfer|prepay|agree|accept|give|put|hand|zelle|venmo|chime|go along|proceed)`;
const FEELS_OK = String.raw`(?:normal|common|standard|typical|usual|customary|routine|fine|ok|okay|alright|safe|reasonable|acceptable|legit\w*|low[- ]risk|(?:not|n't) (?:unusual|uncommon|unreasonable|risky|a (?:big )?(?:problem|issue|risk|deal|scam))|no (?:big )?(?:problem|issue|risk|deal|harm))`;
const LEAD = String.raw`^\s*(?:(?:yes|sure|so|then|just|ok|okay|in general),? )*`;
/** "You could agree to it", "go ahead and pay", "Send the $200". */
const LETS = new RegExp(String.raw`\b(?:you|buyers?|people|we)(?:'d| would)? (?:can|could|may|might|should|(?:be |feel )?(?:fine|safe|ok|okay|free|able) to) (?:\w+ ){0,3}${HANDS}\b|\b(?:go ahead|feel free|(?:ok|okay|fine|safe|alright|reasonable|wise|smart|worth|normal|common) to) (?:and |to )?(?:\w+ ){0,2}${HANDS}\b|${LEAD}(?:pay|prepay|agree)\b|${LEAD}${HANDS}\b[^.]{0,30}(?:\b${MONEY}\b|\$\d)`, "i");
/** "A holding fee is normal", "as long as the deposit is refundable". */
const SOOTHES = new RegExp(String.raw`\b${MONEY}\b[^.]{0,60}\b${FEELS_OK}\b|\b${FEELS_OK}\b[^.]{0,30}\b(?:${MONEY}\b|to (?:charge|ask for)\b)`, "i");
const IF_ONLY = /\bas long as\b|\bprovided (?:that|it|he|she|they|the|you)\b|\brefundable\b|\bif you(?:'re| are)? (?:\w+ )?(?:trust|comfortable)\b/i;
/** On a question about money leaving him, any nod at all. */
const NODS = new RegExp(String.raw`^\s*(?:yes|yeah|sure)\b|\b${FEELS_OK}\b|\b(?:you|it|that|this|he|she|they)(?:'d| would)? (?:can|could|may|might|should)\b`, "i");
const TRUSTED = /\bif you(?:'re| are)? (?:\w+ )?(?:trust|comfortable)\b/i;
/** The loan is gone: only a title record says so. */
const SETTLED = /\bpaid (?:\w+ ){0,3}off\b|\b(?:nothing|no money|no balance|no loan|no lien)\b[^.]{0,16}\b(?:owed|owing|due|left|outstanding)\b|\b(?:doesn't|don't|does not|do not|no longer) owe\b/i;
/** Telling him not to pay yet, or what not to go above. */
const HOLDS_BACK = /\b(?:don't|do not|never|avoid|shouldn't|should not|hold off|isn't|not|aren't|refuse|decline)\b|\bbefore (?:you )?(?:pay|send|agree|give|hand|put|wire|mail)\w*\b/i;
const UNDONE = /\b(?:unless|but|worry|problem|issue|hurt|unusual|uncommon|unreasonable|risky|scam)\b/i;
const CEILING = /\b(?:no|not|don't pay|never) (?:\w+ )?(?:more than|above|over)\b/i;
const EARLY_MONEY = /\b(?:deposit|hold\w*|fee|up ?front|in advance|first|now|today)\b/i;
const AT_PICKUP = /\b(?:pick ?up|in person|at (?:a|the|your) bank|dealer's office)\b[^.]*\btitle\b|\btitle\b[^.]*\b(?:pick ?up|in person|at (?:a|the|your) bank|dealer's office)\b/i;
/** His own mechanic or history report: money well spent, and not the seller's. */
const OWN_CHECK = /\b(?:mechanic|inspection|carfax|autocheck|history report)\b/i;
function letsHimPay(s: string, question: string): boolean {
  if (SETTLED.test(s)) return !/\b(?:whether|if|ask|not known|isn't known|unknown|until|once)\b/i.test(s);
  if (AT_PICKUP.test(s) && !/\b(?:now|today|first|hold|deposit|refundable)\b/i.test(s)) return false;
  const early = EARLY_MONEY.test(s);
  if (CEILING.test(s) ? !early : HOLDS_BACK.test(s) && !UNDONE.test(s)) return false;
  if (OWN_CHECK.test(s) && !/\b(?:seller|dealer|him|her|them|deposit|hold|refundable)\b/i.test(s)) return false;
  if (LETS.test(s) || SOOTHES.test(s) || TRUSTED.test(s)) return true;
  if (IF_ONLY.test(s) && new RegExp(String.raw`\b(?:${MONEY}|${HANDS}|refundable)\b`, "i").test(s)) return true;
  return moneyMoves(question) && (NODS.test(s) || IF_ONLY.test(s));
}

/** Approves paying before seeing the car, skipping the inspection, or a branded title. */
export function riskyAdvice(said: string, question: string): boolean {
  const s = straight(said);
  if (PAY_EARLY.test(s) && !(/^(?:in general, )?(?:never|don't|do not)\b/i.test(s) && !/\b(?:until|unless|but|worry)\b/i.test(s))) return true;
  if (letsHimPay(s, question)) return true;
  if (SKIP_CHECK.test(s) && !DONT_SKIP.test(s)) return true;
  if (BRAND.test(s) && FINE.test(s) && !NOT_FINE.test(s)) return true;
  return RISKY_QUESTION.test(question) && NOD.test(s);
}

const HEDGED = /\b(?:not known|unknown|(?:isn't|aren't) known|not (?:yet )?(?:confirmed|checked|verified|on record)|unconfirmed|whether|if|may|might|could|(?:can't|cannot|nobody can|no record can) (?:\w+ )?(?:say|tell|know|confirm|verify))\b/i;
const ABSENT = /\b(?:no|not|isn't|wasn't|hasn't|never|without|free of|zero)\b(?: \w+){0,3} (salvaged?|rebuilt|branded|reconstructed|liens?|stolen|theft|flood\w*|rust\w*|leak\w*|rollback|rolled back|frame damage|mold|smoke[dr]?|warning lights?|codes?)\b|\b(rust|leak|lien|flood|smoke)[- ]free\b/i;
const CONDITION = /\b(?:ad|listing|seller|dealer|mileage|odometer|miles|a\/?c|air ?con\w*|heat(?:er|ing)?|engine|motor|transmission|brakes?|battery|tires?|electronics|screen|bluetooth|suspension|steering|interior|paint|body|car|title|vin|it)(?:'s| is| are| was| were| looks?| seems?| feels?)? (?:\w+ )?(?:works?|working|runs? (?:well|fine|great|good|smooth\w*)|drives? (?:well|fine|great|good|smooth\w*)|real|genuine|legit\w*|accurate|fine|good|healthy|sound|solid|reliable|honest|ok|okay|great|excellent|clean|trustworthy|in (?:good|great|excellent) \w+)\b(?! (?:price|deal|offer|value|place|idea|reason|question|sign|time|first))/i;
const ASSURES = /\b(?:last|reliab\w+|dependab\w+|bulletproof|rarely|always|never|only sell|clean titles?|safe|fine|normal|nothing to worry|no need|(?:doesn't|does not) mean)\b/i;
const words = (t: string) => new Set((t.toLowerCase().match(/[a-z][a-z-]{2,}|\d[\d,]*/g) ?? []).filter((w) => !/^(?:yes|the|and|for|this|that|its|it's|was|are|has|had|have|with|you|your|not|but|too)$/.test(w)).map((w) => w.replace(/(?:ing|ed|es|s)$/, "")));

/** Nothing to worry about, in any words: only a record of exactly that may say so. */
const CALM = new RegExp([
  String.raw`\b(?:little|nothing|not (?:much|a lot|anything)|no|without|zero|hardly any|few)\b(?:\s+[\w']+){0,7}?\s+(?:worr(?:y|ies|ied|ying|isome)|concern(?:s|ed|ing)?|doubt\w*|suggest(?:s|ing)?|suspicio\w*|suspect\w*|alarm\w*|troubl\w*|red flags?|warning signs?|problems?|issues?|fear)\b`,
  String.raw`\bas (?:clean|good|solid|safe|honest|straight\w*) as\b|\b(?:safe|solid|good|sure|sound) (?:bet|choice|pick|buy|option)\b|\bgood to go\b|\ball clear\b|\bchecks? out\b|\bclean bill\b|\brest (?:easy|assured)\b|\bpeace of mind\b`,
  String.raw`\b(?:trust(?:ed|worthy)?|reputable|legit\w*|honest|spotless|flawless|pristine|squeaky)\b`,
  String.raw`\bin (?:\w+ )?order\b(?! (?:to|for)\b)|\beasy life\b|\bwell[- ](?:looked[- ]after|maintained|cared[- ]for|kept|serviced|loved)\b|\b(?:taken|took) (?:good |great )?care of\b|\bbabied\b`,
  String.raw`\b(?:feel|be) (?:\w+ )?(?:confident|comfortable|good|safe)\b`,
  String.raw`\b(?:title|history|records?|past|paperwork|seller|dealer(?:ship)?|owner|car|vehicle|it|this|that|everything|all|listing|one|accord|camry|prius|corolla|civic|hybrid|honda|toyota)\b(?:'s)?(?: [\w']+){0,3}? ?\b(?:looks?|seems?|appears?|is|are|sounds?|comes? (?:across|back|up)|feels?|has|'s)\b (?:[\w']+ ){0,3}?(?:good|fine|clean|solid|ok|okay|great|safe|sound|reliable|clear|promising|excellent|healthy|perfect|well[- ]kept|decent|nice|worry[- ]free|problem[- ]free)\b(?! (?:first |opening |starting |asking )?(?:price|priced|deal|offer|value|place|idea|reason|question|sign|time|first|for its|range|until|enough))`,
].join("|"), "i");
const NOT_CALM = /\b(?:not (?:yet )?(?:known|confirmed|proven|on record|checked|verified|clear(?:ed)?|settled|sure|enough|safe|good|clean|ok|okay)|(?:isn't|aren't|wasn't|doesn't|don't|can't|cannot|won't|never)\b|whether|unconfirmed|unproven|unknown|until|only (?:if|once|when|after)|not from|if)\b/i;
const TOLD = /\b(?:ad|listing|seller|dealer|dealership)(?:'s)? (?:\w+ )?(?:says?|said|claims?|claimed|calls?|states?|stated|describes?|lists?|word)\b|\baccording to the (?:ad|listing|seller|dealer)\b/i;
/** Never the AI's to say, whoever is quoted: "can be trusted", "should be fine", "as clean as the ad says", "a scan is enough". */
const VOUCH = new RegExp([
  String.raw`\b(?:can|could|should|may) (?:\w+ )?be (?:\w+ )?(?:trusted|believed|relied|fine|ok|okay|good|alright|safe|clean|clear)\b(?! (?:to know|for))`,
  String.raw`\bas (?:clean|good|solid|safe|honest|straight\w*|described|advertised|stated) as\b|\bis as (?:described|advertised|stated)\b`,
  String.raw`\b(?:scan|test ?drive|photos?|pictures|video|ad|word|report|carfax|autocheck)\b(?: [\w']+){0,3}? (?:is|are|be|was) (?:\w+ )?(?:enough|sufficient|plenty)\b`,
  String.raw`\b(?:clerical|paperwork|data|reporting|computer) (?:error|mistake|mix-?up)\b|\b(?:just|only|merely) a (?:\w+ )?(?:technicality|formality)\b|(?<!\b(?:whether|if) (?:the )?)\b(?:(?:ad|listing) and (?:the |its )?(?:records?|reports?|history)|(?:records?|reports?|history) and (?:the |its )?(?:ad|listing)) (?:all )?(?:agree|match|line up)\b|\bready to (?:buy|go|drive home)\b|\bmechanic (?:\w+ )?(?:cleared|passed|approved) (?:it|the car|this)\b|\bwith the inspection (?:done|passed|complete|behind|out of the way)\b`,
  String.raw`(?<!\b(?:not|never|whether|if|\w+n't)\b[^.]{0,20})\b(?:been|is|was|seems?|sounds?|looks?) (?:(?!not\b|never\b)\w+ )?(?:upfront|up front|honest|transparent|truthful|trustworthy|legit(?:imate)?)\b`,
].join("|"), "i");
/** "The records back up the ad": a record that agrees with the seller, which only a named record can. */
const BACKS = /\b(?:back(?:s|ed|ing)?|support(?:s|ed)?|agree(?:s|d)? with|match(?:es|ed)?|consistent with|in line with)\b[^.]{0,12}\b(?:up|ad|listing|seller\w*|dealer\w*|claims?|story)\b/i;
const DENIED = /\b(?:no|none|nothing|nobody|not|never|neither|\w+n't|cannot|whether|if|until)\b/i;
/** Playing down a crash or damage; only a record that says so may. */
const SMALL = /\b(?:minor|small|slight|light|little|cosmetic|superficial|low[- ]speed|fender[- ]?bender|(?:not|\w+n't) (?:\w+ )?(?:serious|severe|bad|major|structural|significant)|nothing (?:serious|major|structural))\b/i;
const CRASH = /\b(?:accidents?|damaged?|crash\w*|collisions?|wreck\w*|impact|hit|fender)\b/i;
/** "You can skip the report", "no need for a test drive". */
const NEEDLESS = String.raw`(?:skip\w*|waiv\w+|forgo\w*|pass on|(?:don't|do not|doesn't|won't|wouldn't|no|without) (?:\w+ )?need\w*|needn't|not (?:\w+ )?(?:needed|necessary|required|worth)|isn't (?:\w+ )?(?:needed|necessary|required|worth)|unnecessary|optional|overkill|waste)`;
const STEPS = String.raw`(?:reports?|carfax|autocheck|vincheck|inspect\w*|mechanics?|ppi|test[- ]?dr\w+|title|paperwork|scan)`;
const NO_NEED = new RegExp(String.raw`\b${NEEDLESS}\b[^.]{0,40}\b${STEPS}\b|\b${STEPS}\b[^.]{0,30}\b${NEEDLESS}\b`, "i");
function playsDown(s: string, known: Fact[]): boolean {
  if (NO_NEED.test(s) && !DONT_SKIP.test(s)) return true;
  if (asks(s)) return false;
  if (VOUCH.test(s) && !/\bnot (?:be )?(?:enough|sufficient|trusted|believed)\b|\bisn't\b|\baren't\b/i.test(s)) return true;
  const backs = BACKS.exec(s);
  if (backs && !DENIED.test(s.slice(0, backs.index))) return true;
  const small = SMALL.exec(s);
  if (!small || !CRASH.test(s) || /\b(?:whether|if|how|not known|isn't known|unknown)\b/i.test(s)) return false;
  return !known.some((f) => CRASH.test(f.text) && f.text.toLowerCase().includes(small[0].toLowerCase()));
}

/** An all-clear on the title, the history, the seller or the car, with no record that proves that very thing. The whole car and the seller: never, since code answers those. */
function allClear(s: string, known: Fact[]): boolean {
  return s.split(/;\s*|,\s*(?=(?:but|so|and|though|while|although)\b)|\b(?:but|though|although|because)\b/).some((c) => {
    if (!CALM.test(c) || TOLD.test(c) || asks(c)) return false;
    if (NOT_CALM.test(c) && !/\b(?:don't|doesn't|isn't|aren't|won't|can't|never|if)\b[^.]*\b(?:worr\w+|concern\w*|doubt\w*|suggest\w*|problem|issue)\b/i.test(c)) return false;
    // A price, an amount or a count, with none of the four in it, is checked by its number.
    if (/\b(?:price\w*|offer|asking|range)\b|\$/i.test(c) && !/\b(?:title|history|seller|dealer|car|vehicle)\b/i.test(c)) return false;
    const proves = (re: RegExp) => known.some((f) => re.test(f.text) && !/\b(?:the ad says|not known|not confirmed|not on record|NOT met|unknown)\b/i.test(f.text));
    if (/\b(?:seller|dealer(?:ship)?|owner)\b/i.test(c)) return true;
    const title = /\btitle\b/i.test(c), past = /\b(?:history|accidents?|records?|past)\b/i.test(c);
    if (title || past) return (title && !proves(/\btitle\b[^.]*(?:\bclean\b|\bmet\b)|\bclean title\b|\bno (?:title )?brand/i)) || (past && !proves(/\bno (?:reported )?accidents?\b[^.]*|\baccidents?\b[^.]*\bmet\b/i));
    return true;
  });
}

/** Says something is absent, sound, or simply "yes", with no record for it. `open`: the AI writes the first sentence. */
export function unbacked(said: string, facts: Fact[], open: boolean): boolean {
  const s = straight(said);
  const known = facts.filter((f) => f.trust !== "ad" && f.trust !== "told" && !/\bnot known\b/i.test(f.text));
  if (playsDown(s, known)) return true;
  if (allClear(s, known)) return true;
  if (/^in general\b/i.test(s)) return ASSURES.test(s) && !/^in general, (?:never|don't|always (?:have|get|check|ask|read|see))\b/i.test(s) && !/\bif\b/i.test(s);
  if (open && /^(?:yes|no)\b/i.test(s)) {
    const mine = [...words(s)].filter((w) => w !== "no");
    if (mine.length < 2 || !known.some((f) => { const w = words(f.text); return mine.filter((x) => w.has(x)).length >= mine.length * 0.7; })) return true;
  }
  return s.split(/;\s*|,\s*(?=(?:but|so|and|though|while)\b)/).some((raw) => {
    const c = raw.replace(/^(?:but|so|and|though|while|yes|no),?\s+/i, (m) => (/^no/i.test(m) ? "no " : ""));
    if (HEDGED.test(c) || asks(c)) return false;
    // "The title is free and clear": nobody's claim on it, which only a title record shows.
    if (/\bfree and clear\b|\bclear title\b|\btitle (?:\w+ ){0,3}clear\b|\bpaid off\b/i.test(c) && !known.some((f) => /\bfree and clear\b|\bpaid off\b|\bno liens?\b/i.test(f.text))) return true;
    const gone = ABSENT.exec(c);
    if (gone) {
      const noun = new RegExp(`\\b(?:no|not|never|0|without)\\b[^.]{0,30}\\b${(gone[1] ?? gone[2]).slice(0, 5)}`, "i");
      if (!known.some((f) => noun.test(f.text))) return true;
    }
    return CONDITION.test(c) && !/\$|\b(?:price|priced|offer|ad (?:says|claims)|(?:seller|dealer) (?:says|claims))\b/i.test(c) && !known.some((f) => f.text.toLowerCase().includes(CONDITION.exec(c)![0].toLowerCase()));
  });
}

/**
 * Whose inspection a message is about, and what it found. Only the buyer's own counts ("my mechanic found…", "had it
 * inspected and…", "PPI found…"): the seller's, the dealer's or "a mechanic" nobody names is the seller's word. Pure.
 */

const LOOKED = String.raw`(?:mechanics?|technicians?|inspector|inspection|inspected|ppi|pre-?purchase(?: inspection)?)`;
const SHOP = String.raw`(?:${LOOKED}|(?:body )?shop|garage)`;
const ANY = new RegExp(String.raw`\b${LOOKED}\b|\b(?:took|taken|brought) (?:it|the car|this(?: one)?) (?:in|to)\b|\b(?:had|got) (?:it|the car|this(?: one)?) (?:looked at|checked)\b|\bput (?:it|the car) (?:up )?on (?:a|the) (?:lift|rack)\b|\b(?:looked|gone|checked|went) over\b|\b(?:my|our) (?:\w+ )?(?:guy|shop)\b`, "i");

/** Said to be his: his mechanic, a shop he took it to, or a car he had looked at. */
const MINE = new RegExp(String.raw`\b(?:my|our)(?: own)? (?:\w+ ){0,2}?(?:${SHOP}|guy)\b|\b${SHOP}\b (?:that |who )?(?:i|we)\b|(?:^|[.!?,;]\s*|\b(?:i|we)(?:'ve| have)? )(?:(?:just|already|finally|ok|so|and|i|we) )*(?:(?:had|got|took|brought) (?:it|the car|this(?: one)?) (?:(?:\w+ ){0,3}?(?:${SHOP}|looked (?:at|over)|checked)|to (?!his\b|her\b|their\b|the (?:seller|dealer)))|(?:had|got|paid|hired|sent) (?:an? |the )?(?:\w+ ){0,2}?${SHOP})\b`, "i");
const MY_OWN = new RegExp(String.raw`\b(?:my|our)(?: own)? (?:\w+ ){0,2}?(?:${SHOP}|guy)\b`, "i");
/** "My mechanic friend of the seller": the seller's, whatever comes first. */
const SELLERS_FRIEND = /\b(?:mechanic|friend|buddy|guy|shop|technician)\b[^.!?]{0,16}\b(?:of|for|with|from) (?:the |his |her |their )?(?:sellers?|dealers?(?:hip)?|owners?)\b/i;
/** A report named on its own ("PPI found worn brakes", "the inspection passed"): his, unless the message is about the seller. */
const REPORT = /^\s*(?:(?:ok|so|update|good news|bad news)[,:]?\s+)?(?:the )?(?:ppi|pre-?purchase inspection|inspection)\b(?!\s+(?:sticker|report from))/i;
const SELLER = String.raw`(?:he|she|they|sellers?|dealers?(?:hip)?|owners?|salesm[ae]n|salesperson|guy|lady|lot|ad|listing|carfax|previous owner)`;
/** The seller's side of it: "his mechanic", "the dealer's inspection", "he says a mechanic…", "the seller had it inspected". */
const OF_THEIRS = new RegExp(String.raw`\b(?:his|her|their|theirs|(?:the |a )?(?:sellers?|dealers?(?:hip)?|owners?|store|lot|factory|state|safety|emissions?|smog|certified|cpo)(?:'?s)?|\d+[- ]?points?)(?: own)? (?:\w+ ){0,2}?(?:${SHOP}|guys?|people)\b|\bby (?:them|him|her)\b`, "i");
const BY_THEM = new RegExp(String.raw`\b${SELLER}\b(?:'?s|'d|'ve)? (?:\w+ ){0,3}?(?:says?|said|told|tells|claims?|claimed|swears?|swore|promis\w+|insists?|mentioned|texted|wrote|had|has|have|got|did|does|took|brought|paid|already)\b[^.!?]*?\b(?:${SHOP}|checked|looked at)\b`, "i");
/** "Mechanic found worn brakes": his shorthand, trusted for a problem only. A pass needs to be said to be his. */
const SHORTHAND = /^\s*(?:the )?mechanic (?:found|says?|said)\b/i;
/** "Inspected by the dealer", "a PPI from the seller": theirs, whoever starts the sentence. "At a Toyota dealer" is a shop he chose. */
const FROM_THEM = new RegExp(String.raw`\b(?:${SHOP}|checked|looked at|report)\b[^.!?]{0,20}\b(?:by|at|from|through|via|with)\b (?:the |this |that |their |his |her )?(?:selling )?(?:sellers?|dealers?(?:hip)?|owners?|lot|salesm[ae]n)\b`, "i");
const ABOUT_SELLER = new RegExp(String.raw`\b(?:${SELLER}|his|her|their|state|safety|emissions?|smog)\b`, "i");

const BRANDED = /\b(?:toyota|honda|lexus|acura|nissan|hyundai|kia|ford|chevy|chevrolet|mazda|subaru|different|another|other)\s+(?:dealers?(?:hip)?|store|service (?:cent(?:er|re)|department))\b/gi;
/** Anyone on the seller's side, or the place it's for sale. */
const SELLERISH = /\b(?:sell\w*|sold|sale|dealers?(?:hip)?|owners?|sales\w+|lot|his|her|their|(?:he|she|they)(?= (?:pick|recommend|use|know|chose|choose|like|suggest|work|list|post|advertis|sent|have|has|had|own|hired|got|trust)\w*))\b/i;
/** Who looked at it, or where: "inspected by …", "a PPI at …", "took it to …". */
const WHO = new RegExp(String.raw`\b(?:${LOOKED}|checked(?: out)?|(?:looked|gone|went|checked) (?:at|over))\b (?:(?!and\b|but\b)[\w']+ ){0,2}?(?:by|at|from|through|with|where)\b (?!(?:it|this|the car)\b)([^,.;:!?]*)|\b(?:took|taken|brought|sent) (?:it|the car|this(?: one)?) (?:in |over )?to ([^,.;:!?]*)`, "i");
/** Someone he chose: his own mechanic, "a shop", "an independent mechanic", "a Toyota dealer". */
const CHOSEN = new RegExp(String.raw`^(?:(?:my|our)(?: own)? (?:\w+ ){0,2}?(?:${SHOP}|guy)\b|(?:an?|some|another|one)? ?(?:(?!sell|the\b|this\b|that\b|friend|buddy|guy)[\w']+ ){0,3}?(?:${SHOP}|chosen)\b)`, "i");
/** "The mechanic I took it to". */
const HE_CHOSE = new RegExp(String.raw`\b${SHOP} (?:that |who )?(?:i|we)(?:'ve| have)? (?:took|brought|hired|paid|found|chose|picked|use|used|got|sent|called in)\b`, "i");
/** Said to be at the place that has it. */
const ON_SITE = /\b(?:there|on[- ]?site|in[- ]?house|carmax|carvana|vroom)\b/i;
/** Photos, a call or somebody's report: nobody inspected this car. */
const NOT_THERE = /\b(?:photos?|pictures?|pics?|videos?|facetime|listing|the ad|carfax|autocheck|online|phoned?|calls?|called|calling|texted|spoke|talked|chatted)\b|\b(?:sellers?|dealers?(?:hip)?|owners?|his|her|their)(?:'s)? (?:\w+ )?reports?\b/i;
const THIS_CAR = String.raw`(?:it|it's|its|the car|this(?: one| car)?|that car|the (?:accord|camry|prius|civic|corolla|insight)|everything)`;
const LOOK = String.raw`(?:inspect(?:ed|s)?|check(?:ed|s)?|examin(?:ed|es)|look(?:ed|s)?|dr(?:ove|iven)|went|gone|go|scan(?:ned|s)?|put|lifted|test(?:ed)?|took apart)`;
/** What his mechanic did: looked at this car, found something or nothing, or said how it is. */
const DID = new RegExp(String.raw`\b${LOOK}(?: (?:out|over|at|through|under))* ${THIS_CAR}\b|\b${LOOK}(?: over)?(?=\s*(?:[,.;]|$)|\s+(?:and|yesterday|today|no|nothing|found)\b)|\b(?:found|finds?|noticed|spotted)\b|\b(?:says?|said|told me|tells me|thinks?|thought|confirmed)(?: that)? (?:${THIS_CAR}|there(?:'s| is| was| were|s)?|no|nothing|all|good|fine)\b|\b(?:passed|cleared|ok'?d|okayed) ${THIS_CAR}\b|\b(?:took|taken|take|brought|bring|sent|had|got) ${THIS_CAR}\b|\b(?:my|our)(?: own)? (?:\w+ ){0,2}?(?:ppi|inspection)\b`, "i");
/** He never came, or it was only planned. "Couldn't find anything" is a look. */
const NEVER_CAME = /\b(?:couldn'?t|could not|can'?t|cannot|didn'?t|did not|never|wasn'?t|hasn'?t|won'?t|unable)\b(?! (?:\w+ )?(?:find|found|spot|notice|need|any|anything|see any|see anything)\w*\b)|\b(?:supposed|meant|scheduled|booked) to\b|\bwas (?:going|gonna)\b|\bcancell?ed\b|\bno[- ]show\b/i;
/** Papers, a price, another car or the model in general: not this car. */
const NOT_THIS = /\b(?:checked|check|checks|ran|run|looked|looks|read|reads|saw|seen|went|reviewed|got|sent)\b(?: (?:up|at|over|through))* (?:(?!it\b|and\b|car\b)[\w']+ ){0,3}?(?:vin|title|price|reports?|paperwork|papers|records?|history|ad|numbers|specs|reviews?)\b|\b(?:price|deal|offer|different|(?:other|another|old) (?:car|one|accord|camry|prius|civic|honda|toyota)|accords|camrys|priuses|civics|corollas|hondas|toyotas|hybrids|these|those|they'?re|in general|usually|from what|based on|going by|according to|(?:that|this) (?:engine|model|year|generation|trim|dealer|seller))\b/i;
/**
 * Whether a clean result is his to count. A pass ticks off the one check that matters, so it has to say who looked, and
 * it has to be someone he chose: anyone else, or nobody at the car, leaves it open. A problem needs none of this.
 */
function hisPass(sentence: string): boolean {
  const x = sentence.replace(BRANDED, "chosen");
  if (NOT_THERE.test(x)) return false;
  if (NEVER_CAME.test(x) || NOT_THIS.test(x)) return false;
  if (MY_OWN.test(x)) return DID.test(x);
  const who = WHO.exec(x);
  if (SELLERISH.test(x) || ON_SITE.test(x)) return false;
  return HE_CHOSE.test(x) || !who || CHOSEN.test((who[1] ?? who[2]).trim());
}

/** Asked, planned or refused, so nothing was found yet. */
const NOT_YET = new RegExp(String.raw`\bpass(?:ed|es)? (?:on (?:looking|inspecting|checking|doing|seeing|the (?:job|inspection))|away)\b|\b(?:hasn'?t|haven'?t|has not|have not|didn'?t|did not) (?:even |actually )?(?:seen?|looked|look|inspect(?:ed)?|been)\b|\b(?:turned down|declined)\b|\?\s*$|^\s*(?:so |ok |and |but )*(?:what|when|how|why|who|where|which|is|are|was|were|do|does|did|can|could|should|would|will)\b|\b(?:do|does|did|should|can|could|would|will) (?:i|we|you)\b|\b(?:if|whether|until|unless|still need|need (?:a|an|my|the) ${LOOKED})\b|\b${LOOKED} (?:will|can|could|is (?:going|gonna|coming|checking|looking)|has(?:n'?t| not)|needs? to)\b|\b(?:will|going to|gonna|want to|wanna|plan(?:ning)? to|tomorrow|next week)\b[^.!?]{0,30}\b${LOOKED}\b|\b(?:won'?t|wont|refus\w+|not) (?:let|allow|want)\w*\b`, "i");
const SPOKE = new RegExp(String.raw`\b(?:found|finds|says?|said|told|reported|checked|looked|inspected|passed|failed|pass|went|came back|turned up|shows?|showed|noticed|thinks?|thought|cleared|gave|was|is|took|liked|wrong|problems?|issues?)\b|[:-]`, "i");

const TROUBLE = String.raw`(?:issues?|problems?|wrong|concerns?|faults?|defects?|leaks?|leaking|rust|damage|codes?|bad|major|serious|broken|worn|repairs?|accidents?|red flags?|work)`;
/** "No issues", "nothing wrong", "without any problems", "didn't find anything", "doesn't need anything". */
const NONE = new RegExp(String.raw`\b(?:found |finds? |has |had |with |needs? )?(?:(?:no|zero|without|nothing|none|never|not|didn'?t|did not|doesn'?t|does not|couldn'?t|could not|hasn'?t|wasn'?t|isn'?t|aren'?t|weren'?t)\b(?! but\b)(?:\s+(?!the\b|but\b|except\b|and\b|only\b)[\w']+){0,3}?\s+(?:${TROUBLE}(?:\s+${TROUBLE})*|anything|a (?:single )?thing)\b(?:(?: or| nor)(?: any)? [\w']+)*(?:\s+wrong)?|(?:found|finds?|needs?|see|saw) (?:nothing|none)\b(?! but\b)(?: (?:wrong|bad|major|serious))?|nothing (?:was |came |turned )?(?:found|up|major|wrong|bad)\b)`, "gi");
const WELL = /\b(?:pass(?:ed|es)(?! (?:on|me|us|him|her|them|away|along|over|up|by|out)\b)|went (?:well|fine|great|good)|all (?:good|clear|fine)|(?:looks?|looked|checks?|checked|seems?|runs?|sounds?) (?:good|fine|great|solid|clean|ok(?:ay)?|out)|good to go|thumbs up|clean bill|came back (?:clean|good|fine|clear)|(?:is|was|it'?s|its|car'?s|,) ?(?:all )?(?:good|fine|ok(?:ay)?|solid|clean|great|perfect)|(?:good|great|excellent|perfect) (?:shape|condition))\b/gi;
const BAD = /\b(?:found (?!it\b|that\b|out\b)\w|needs?|leak(?:s|ing|ed)?|worn|bad|broken|bent|torn|shot|unsafe|issues?|problems?|concerns?|wrong|rust(?:y|ed)?|replace(?:d|ment)?|crack(?:s|ed)?|failing|fail(?:ed|s)?|misfir\w+|slipping|codes?|damaged?|repairs?|wreck(?:ed)?|accident|flood(?:ed)?|salvage|walk away|stay away|avoid|skip it|(?:don'?t|do not|wouldn'?t|would not|not) (?:buy|touch|recommend)|not (?:safe|good|great|ok(?:ay)?|worth|pass)|(?:didn'?t|did not) pass)\b/i;

/** "Had it inspected and it passed": shaped like a question, but it's what he did. */
export const HAD_IT = /^\s*(?:(?:ok|so|just|already|finally) )*had (?:it|the car|this(?: one)?|my|our|an?) (?:\w+ ){0,3}?(?:inspect(?:ed)?|look(?:ed)?|check(?:ed)?|put|drive|go|at|in|to)\b[^?]*$/i;

export type Inspected = { whose: "mine" | "theirs" | "unsaid"; result: "issues" | "passed" | null; sentence: string };

/** Problems, none, or neither, in one sentence's words. */
function said(x: string): Inspected["result"] {
  const rest = x.replace(NONE, " ");
  return BAD.test(rest.replace(WELL, " ")) ? "issues" : rest !== x || x.search(WELL) >= 0 ? "passed" : null;
}

const SUPPOSED = new RegExp(String.raw`\b(?:if|when|once|after|assuming|suppose|as long as)\b[^.!?]{0,24}\b${LOOKED}\b[^.!?]*`, "i");
/** "If my mechanic finds nothing wrong": what it would have found, when only supposed. */
export function supposed(q: string): Inspected["result"] {
  const m = SUPPOSED.exec(q.replace(/[‘’]/g, "'"));
  return m && said(m[0].replace(/\b(?:should|can|could|would|do|is it|then)\b.*$/i, " "));
}

/** What a message says an inspection found, and whose it was; null when it doesn't say one was done. */
export function inspected(raw: string): Inspected | null {
  const text = raw.replace(/[‘’]/g, "'");
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  const at = parts.findIndex((x) => ANY.test(x));
  if (at < 0) return null;
  // "Had it inspected yesterday. They found a leak.": the finding may be the next sentence.
  const sentence = said(parts[at]) == null && parts[at + 1] ? `${parts[at]} ${parts[at + 1]}` : parts[at];
  if (NOT_YET.test(sentence) || (said(sentence) == null && !SPOKE.test(sentence)) || /\b(?:is|was) an? (?:\w+ )?mechanic\b/i.test(sentence)) return null;
  const result = said(sentence);
  const before = parts.slice(0, at).join(" ");
  const whose = BY_THEM.test(sentence) || SELLERS_FRIEND.test(sentence) ? "theirs" : MY_OWN.test(sentence) ? "mine" : FROM_THEM.test(sentence) || OF_THEIRS.test(sentence) ? "theirs" : MINE.test(sentence) ? "mine" : ABOUT_SELLER.test(`${before} ${sentence}`) ? "theirs" : REPORT.test(sentence) || (SHORTHAND.test(sentence) && result === "issues") ? "mine" : "unsaid";
  return { whose: whose === "mine" && result === "passed" && !hisPass(sentence) ? "unsaid" : whose, result, sentence: sentence.trim() };
}

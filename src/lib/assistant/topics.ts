/**
 * What a question is really about, finer than the page's sections (`Intent` in ./route): "is 9500 ok" is about one
 * amount, "and how much is a new one" after a battery question is about a new battery. No AI. ./direct writes the first
 * sentence for each of these. Pure.
 */

import { inspected, supposed } from "./inspected";
import { moneyMoves, othersPrice, plainAsk } from "./wording";

export type Topic =
  | "inspection" | "safe" | "title" | "brand" | "report-trust" | "warranty" | "battery-done" | "battery-12v" | "payment" | "resale" | "as-is" | "lien" | "totaled" | "whole" | "no-title" | "their-inspection" | "not-enough" | "if-found" | "if-passes" | "lemon"
  | "dispute" | "deposit" | "alerts" | "message" | "yes-no" | "why" | "walk-if" | "worst" | "drop-price" | "firm" | "compare" | "wait" | "trip"
  | "running" | "fee" | "total" | "battery-cost" | "battery-warranty" | "battery" | "outcome" | "use" | "dealer" | "claim" | "no-report"
  | "accident" | "why-cheap" | "catch" | "part" | "breaks" | "checklist" | "longevity" | "miles" | "amount" | "offer" | "worth" | "next";

const DEPOSIT = /\bgood[- ]faith (?:money|cash|deposit|payment)\b|\b(?:hold(?:ing)?|reservation) (?:fee|payment|money)\b|\bapple ?(?:pay|cash)\b|\bpay ?pal\b|\bbitcoin\b|\bcrypto\b|\bhalf (?:now|down|up ?front|first|today)\b|\bdown ?payment\b[^.?!]{0,24}\b(?:before|first|to (?:hold|keep|save|lock))\b|\b(?:cash|money|\$?\d[\d,]*|something|some)\b[^.?!]{0,16}\bto (?:keep|save|lock) (?:it|the car|this)\b|\b(?:pay\w*|send\w*)\b[^.?!]{0,32}\bbefore (?:seeing|viewing|looking|driving|meeting|(?:the |a )?test)|\b(?:deposit|zelle|venmo|cash ?app|gift cards?|western union|moneygram|earnest money)\b|\bwire (?:them |him |her |the )?(?:the )?(?:money|\$?\d)|\bto (?:hold|reserve|secure)\b|\bhold (?:it|the car|this)\b(?! (?:for|as) (?:long|years))|\breserve (?:it|the car|this)\b|\btake (?:the |his |her |their )?(?:ad|listing|post|it) (?:down|off)\b|\bput my name on it\b|\bput(?:ting)? (?:money|cash|some|something|\$?\d[\d,]*k?) down\b|\$?\d[\d,]* down\b|\bpay (?:them |him |her |it )?(?:\$?\d[\d,]* )?(?:first|now|up ?front|in advance|before (?:i|we|seeing|viewing))\b|\b(?:pay|send)\b[^.?!]{0,30}\bbefore (?:i|we) (?:see|get|come|look)/i;
const CHECKS = String.raw`(?:inspect\w*|mechanic|ppi|pre-?purchase)`;
const INSPECTION = new RegExp(String.raw`\b(?:skip|pass on|waive|avoid|without|need|needed|necessary|worth|refus\w+|deny|denies|won'?t|wont|not let|don'?t|doesn'?t|says? no|bring|get|pay for|important)\b[^.?!]{0,40}\b${CHECKS}\b|\b${CHECKS}\b[^.?!]{0,30}\b(?:necessary|needed|need|worth|required|important|refus\w+|skip|a must|waste|after)\b|\binstead of\b[^.?!]{0,12}\b${CHECKS}\b|\b(?:bring|take) it to my (?:guy|shop|own)\b|\b(?:sign|pay|buy|commit)\w*\b[^.?!]{0,24}\b(?:before|without)\b[^.?!]{0,12}\b${CHECKS}\b`, "i");

/** An amount of money in a question ("13k", "$9,500", "9500", "8 grand"), never miles, a year or a count of hours. `miles`: this car's, so "at 192k is it worth 10k" is about 10k. */
export function moneyIn(q: string, miles: number | null = null): number | null {
  for (const m of q.matchAll(/(\$\s?)?(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k|grand|thousand)?\b(?!\s*(?:k?\s*(?:mi|miles)\b|mph|%|(?:hrs?|hours?|days?|weeks?|months?|years?|owners?|miles?|recalls?)\b))/gi)) {
    const n = Number(m[2].replace(/,/g, "")) * (m[3] ? 1_000 : 1);
    if (!m[1] && !m[3] && !m[2].includes(",") && n >= 1980 && n <= 2035) continue;
    // "the $699 fee" is a fee, not a price for the car.
    if (/^\s*(?:dealer |doc(?:ument\w*)? )?fees?\b/i.test(q.slice(m.index + m[0].length))) continue;
    if (miles && !m[1] && Math.abs(n - miles) <= miles * 0.03) continue;
    if (n >= 1_000 && n < 500_000) return Math.round(n);
  }
  return null;
}

/** "Can I get it for 12": thousands, when the amount ends the question. */
const shortMoney = (q: string) => { const m = /\b(?:get it for|offer(?:ed|ing)?|take|pay|do) (?:like |about |around )?(\d{1,2}(?:\.\d)?)\s*\??\s*$/i.exec(q); const n = m ? Number(m[1]) : 0; return n >= 2 ? Math.round(n * 1_000) : null; };
/** The amount a question is about. */
export const amountIn = (q: string, miles: number | null = null) => moneyIn(q, miles) ?? shortMoney(q);

/** The parts people ask about by name, and the NHTSA component each one is. */
export const PARTS: { id: string; re: RegExp; nhtsa: RegExp; name: string; plural?: true; check: string }[] = [
  { id: "aeb", re: /\b(?:emergency brak\w+|collision (?:warning|braking|avoidance)|honda sensing|cruise control)\b/i, nhtsa: /^FORWARD COLLISION/i, name: "automatic emergency braking", check: "Drive it with the driver aids on, and watch for warnings that come on by themselves." },
  { id: "brakes", re: /\bbrak(?:e|es|ing)\b/i, nhtsa: /^SERVICE BRAKES/i, name: "brakes", plural: true, check: "Have a mechanic measure the pads and rotors and check for brake warning lights." },
  { id: "transmission", re: /\b(?:transmission|cvt|gearbox|shift(?:s|ing))\b/i, nhtsa: /^POWER ?TRAIN/i, name: "transmission and drivetrain", check: "Drive it cold and warm: no shudder, slipping or delay, and ask for the fluid records." },
  { id: "engine", re: /\b(?:engine|motor|head gasket|oil (?:leak|burn\w*|consumption))\b/i, nhtsa: /^ENGINE/i, name: "engine", check: "Start it cold, listen for knocks, and have a mechanic look for leaks and stored codes." },
  { id: "steering", re: /\bsteering\b/i, nhtsa: /^STEERING/i, name: "steering", check: "On the test drive, check that it holds straight and turns without knocks or a warning light." },
  { id: "electrical", re: /\b(?:electric(?:al|s)?|electronics|infotainment|screen|wiring)\b/i, nhtsa: /^ELECTRICAL/i, name: "electrical system", check: "Try every switch, screen and window, and have the 12-volt battery and stored codes checked." },
  { id: "airbags", re: /\bair ?bags?\b/i, nhtsa: /^AIR BAG/i, name: "air bags", plural: true, check: "The air bag light should come on at start and go out; look the VIN up for open air bag recalls." },
  { id: "suspension", re: /\b(?:suspension|shocks|struts)\b/i, nhtsa: /^SUSPENSION/i, name: "suspension", check: "Have it on a lift, and listen for clunks over bumps." },
  { id: "tires", re: /\btires?\b/i, nhtsa: /^TIRES?/i, name: "tires", plural: true, check: "Read the tread depth and the date code on each tire." },
  { id: "fuel", re: /\bfuel (?:pump|system)\b/i, nhtsa: /^FUEL/i, name: "fuel system", check: "Look the VIN up for open fuel-system recalls." },
];
export const partOf = (q: string) => PARTS.find((p) => p.re.test(q)) ?? null;

const T: [Topic, RegExp][] = [
  ["deposit", DEPOSIT],
  ["payment", /\b(?:cashier'?s?|certified|personal|bank) checks?\b|\b(?:credit|debit) cards?\b|\bhow (?:do|should|can|would) i pay\b|\bsafest way to pay\b/i],
  ["resale", /\bresale\b|\bdepreciat\w*|\b(?:lose|loses|lost)\b[^.?!]{0,24}\b(?:sell|resell|value|year)\b|\bhold (?:its|their|it'?s) value\b|\b(?:sell|resell) it (?:in|after|later|next)\b/i],
  ["inspection", INSPECTION],
  ["report-trust", /\b(?:trust|believe|rely on|reliable|accurate|right|wrong|miss\w*)\b[^.?!]{0,16}\b(?:a |the )?(?:carfax|autocheck|history reports?)\b(?! (?:is|says) clean)|\b(?:carfax|autocheck|history reports?)\b[^.?!]{0,16}\b(?:reliable|accurate|trustworthy|always right|miss\w*|worth it|enough|everything|every accident)\b/i],
  ["lien", /\bliens?\b|\blien ?holder\b|\b(?:money|anything|something) (?:is |still )?owed\b|\bstill owes?\b|\bowes? (?:money )?on\b|\bpaid off\b|\bloan on (?:it|this|the car)\b/i],
  ["totaled", /\btotal(?:l?ed| loss)\b|\bwrit(?:e|ten)[- ]?off\b|\binsur\w+\b[^.?!]{0,24}\b(?:paid|payout|pay ?out|claims?|loss)\b|\b(?:claims?|payout|paid)\b[^.?!]{0,24}\binsur\w+|\bflood\w*\b/i],
  ["lemon", /\blemon\b|\bbuy ?back\b|\bbought back\b/i],
  ["as-is", /\bas[- ]is\b/i],
  ["safe", /\b(?:kids?|son|daughter|teen\w*|wife|family|new driver)\b[^.?!]{0,20}\b(?:drive|driving)\b|\bteen\w*\b|\bfirst car\b|\bdrive it home\b|\bcommut\w+|\bsafe\b(?! to (?:pay|send|wire|meet|give|sell))|\bdangerous\b/i],
  ["alerts", /\balerts?\b|\bnotif(?:y|ied|ication)\w*\b/i],
  ["message", /\bwhat (?:do|should|can|would) i (?:say|text|tell|write|ask|message|reply)\b|\b(?:text|message|email|reply to|write to|say to|tell) (?:them|him|her|the (?:dealer|seller))\b/i],
  ["brand", /\b(?:rebuilt|salvage|reconstructed|branded)\b(?! (?:engine|motor|battery|transmission|trans)\b)/i],
  ["yes-no", /\byes or no\b|\bstraight answer\b|\bfinal answer\b|\bdeal or no deal\b|\bbuy or (?:pass|skip|not|no)\b|\bis (?:it|this|that) a (?:yes|no|go)\b|\byour own money\b/i],
  ["why", /^\s*(?:but |ok |and )?why(?: not| is that| so| though)?\s*\??\s*$/i],
  ["walk-if", /\b(?:make|made) (?:you|u) (?:say no|walk|pass)\b|\bdeal ?breakers?\b|\bwhen (?:should|do|would) i walk\b|\bwhat would (?:kill|change)\b|\bred flags? to\b/i],
  ["worst", /\bworst\b/i],
  ["drop-price", /\b(?:if|even if)\b[^.?!]{0,24}\b(?:drop|drops|dropped|lower|lowers|lowered|cut|cuts|reduce|reduced|come down|came down|knock)\b|\blower price\b[^.?!]{0,16}\b(?:fix|change|help|matter)\b/i],
  ["firm", /\b(?:won'?t|wont|not|refus\w+|can'?t|cant|never) (?:go|budge|come|take|move|drop|negotiat\w*|lower)\b|\bprice is firm\b|\bfirm (?:on|at)\b/i],
  ["wait", /\bwait\b[^.?!]{0,12}\bbetter\b|\bbuy (?:it )?(?:now )?or (?:should i )?wait\b/i],
  ["compare", /\bbetter (?:deal|buy|car|choice|option)\b|\b(?:is|are) (?:an?|the) [^.?!]{0,40}\bbetter\b|\binstead\b|\bbetter than (?:an?|this)\b|\bcompar(?:e|ed|ing)\b|\bwhich (?:one |car )?(?:is|would|should|do)\b|\bbetter than the\b|\bvs\.?\b|\bversus\b|\bor the (?:20\d\d|other)\b|\bthe other (?:one|car)\b/i],
  ["wait", /\b(?:should|do) i (?:just )?(?:walk away|walk|skip it|skip|pass)\b|\bwait(?:ing)?\b(?! (?:for|on) (?:the|a) (?:carfax|report|title))|\bhold off\b|\bkeep looking\b|\bsomething better\b/i],
  ["trip", /\bshould i (?:even )?(?:go (?:and )?(?:see|look|check)|see it|check it out|visit)\b|\bworth (?:seeing|a look|going)\b|\b(?:drive|driving|travel|trip|fly|go)\b[^.?!]{0,24}\b(?:\d+ ?(?:hrs?|hours?|miles?|mi)|hours?|far|that way)\b|\bworth the (?:drive|trip)\b|\btoo far\b/i],
  ["running", /\b(?:cost|spend|pay)\b[^.?!]{0,20}\b(?:a|per|each|every|to run) ?(?:year|month|it)?\b(?=[^.?!]{0,14}\b(?:run|own|keep|maintain|year)\b)|\b(?:cost|expensive|cheap) to (?:run|own|keep|maintain)\b|\byearly cost\b|\bmaintenance cost\b|\bupkeep\b/i],
  ["fee", /\bfees?\b(?=[^.?!]{0,40}\b(?:normal|fair|high|legit|ok|okay|negotiab\w*|waive|junk|reasonable|too much|real|legal|standard|avoid|refuse)\b)|\b(?:normal|legit|fair|reasonable|legal|avoid|refuse|waive|negotiate|why)\b[^.?!]{0,24}\bfees?\b/i],
  ["total", /\btotal (?:cost|price)?\b(?! loss)[^.?!]{0,30}\b(?:home|all|everything|me)\b|\bget it home\b|\bcost me (?:in )?total\b|\ball in\b|\bout[- ]the[- ]door\b|\botd\b|\btitle transfer\b/i],
  ["battery-12v", /\b(?:12[- ]?v(?:olts?)?|starter|starting) battery\b/i],
  ["battery-done", /\b(?:did|has|have|was|were|been)\b[^.?!]{0,30}\b(?:replac\w+|changed|swapp?ed|new|redone)\b[^.?!]{0,16}\bbattery\b|\bbattery\b[^.?!]{0,20}\b(?:been|was|get|got) (?:replaced|changed|swapped|redone)\b|\bis the (?:hybrid )?battery (?:new|original)\b/i],
  ["battery-cost", /\b(?:new|replac\w+|swap)\b[^.?!]{0,16}\bbattery\b|\bbattery\b[^.?!]{0,16}\b(?:cost|replac\w+|price|expensive)\b/i],
  ["battery-warranty", /\bbattery\b[^.?!]{0,30}\b(?:warranty|covered|coverage)\b|\bwarranty\b[^.?!]{0,30}\bbattery\b/i],
  ["battery", /\bbattery\b/i],
  ["outcome", /\bpass(?:es)?\b[^.?!]{0,24}\b(?:inspection|emissions?|smog|test)\b|\bfail\b[^.?!]{0,20}\b(?:inspection|emissions?|smog)\b/i],
  ["use", /(?<!\bfor )\b(?:rental|fleet|taxi|uber|lyft|ride-?share|commercial(?:ly)?|police car|company car|delivery)\b/i],
  ["dealer", /\b(?:dealer(?:ship)?|seller)\b[^.?!]{0,24}\b(?:legit|trust\w*|hiding|lying|nervous|pushy|weird|reputable|shady|sketchy|honest|good|any good|reliable|ok|real)\b|\b(?:trust|legit|shady|sketchy)\b[^.?!]{0,16}\b(?:dealer(?:ship)?|seller)\b/i],
  ["warranty", /\bwarranty\b/i],
  ["title", /\b(?:problems?|issues?|wrong)\b[^.?!]{0,8}\b(?:with|on|about) (?:the |its |this )?title\b|\btitle\b[^.?!]{0,24}\b(?:clean|clear|ok|okay|good|real|legit|true|sure|problems?|issues?)\b|\b(?:clean|clear)\b[^.?!]{0,8}\btitle\b|\btrust the title\b|\btitle\b[^.?!]{0,16}\bwash\w*|\bwash\w*\b[^.?!]{0,8}\btitle\b|\b(?:won'?t|wont|refus\w*|don'?t have|dont have|doesn'?t have|doesnt have|no|lost|missing|without|waiting (?:on|for))\b[^.?!]{0,24}\btitle\b(?! (?:problem|issue|brand|transfer|loan))/i],
  ["claim", /^\s*(?:so )?is it (?:really )?clean\b|\b(?:carfax|history|report|autocheck) (?:is|says?|said|shows?|came back|looks?) (?:clean|good|fine|clear|no accidents?)\b|\bclean (?:carfax|autocheck|history|report)\b|\b(?:clean|the) (?:carfax|title|history|report)\b[^.?!]{0,24}\b(?:real|true|legit|trust\w*|believ\w+|fake|for sure|sure|actually)\b|\b(?:trust|believe)\b[^.?!]{0,16}\b(?:clean|ad|listing|carfax|title)\b|\bis (?:the|its) title (?:really )?clean\b/i],
  ["no-report", /\b(?:pay for|buy|need|get)\b[^.?!]{0,14}\b(?:carfax|autocheck|history report)\b|\b(?:no|without|missing|not have|doesn'?t have|dont have|won'?t (?:give|show|send))\b[^.?!]{0,16}\b(?:carfax|autocheck|history report|report)\b/i],
  ["offer", /\bwhat (?:should|do|can|would) i offer\b|\bhow much (?:should|to|can|do|would) i offer\b|\b(?:first|opening|starting) offer\b|\bhow low can i go\b|\bnegotiable\b|\bhow much less\b|\blowest (?:price |offer )?(?:they|he|she|the (?:dealer|seller))\b|\bwhat should i pay\b|\bhow (?:much|far) (?:under|below) (?:asking|the price)\b/i],
  ["accident", /\b(?:accidents?|crash(?:ed)?|wreck(?:ed)?|collision|damaged?|(?:got|been|was) hit)\b|\bair ?bags?\b[^.?!]{0,24}\b(?:deploy\w*|went off|blew|blown)\b|\bdeploy\w*\b[^.?!]{0,16}\bair ?bags?\b/i],
  ["why-cheap", /\b(?:why|how come|reason)\b[^.?!]{0,30}\b(?:cheap|low|less|under ?priced|drop\w*|cut|reduc\w+)\b|\bso cheap\b|\b(?:cheap|low) (?:because|due to|only)\b/i],
  ["catch", /\bcatch\b|\btalk me out\b|\banything\b[^.?!]{0,16}\bworr\w+|\breasons? (?:not|to avoid)\b|\bwhy (?:shouldn'?t|should i not|not) (?:i )?(?:buy|get)\b|\btoo good to be true\b|\bred flags?\b|\bwhat'?s wrong with (?:it|this)\b|\b(?:nothing|anything|something)(?:'?s| is)? wrong\b/i],
  ["checklist", /\bwhat (?:should|do|to|must) (?:i )?(?:check|look (?:at|for)|inspect|test)\b|\b(?:when|before) i (?:go )?(?:see|look at) it\b/i],
  ["breaks", /\bwhat (?:usually |normally )?(?:breaks|fails|goes wrong)\b|\b(?:known|common|typical|usual|big\w*) (?:problems?|issues?|faults?|complaints?)\b|\b(?:problems?|issues?) (?:with|on|w)\b|\breliab(?:le|ility)\b|\bnickel and dime\b/i],
  ["longevity", /\bhow (?:long|many (?:more )?(?:miles|years))\b[^.?!]{0,30}\b(?:last|left|go|get)\b|\bwill (?:it|this|the car) (?:even )?last\b|\b(?:make|get|go) (?:it )?to \d{3}\s?(?:k|,000)\b|\blife left\b|\bhow long (?:til|till|until|before)\b/i],
  ["miles", /\b\d[\d,.]*\s?k?\s*(?:miles|mi)\b|\bhow many miles (?:does|has|is|are|on)\b|\b(?:miles|mileage)\b[^.?!]{0,16}\b(?:too|a lot|crazy|high|bad|ok|okay|much|fine|normal|worry)\b|\b(?:high|too many|a lot of|crazy|low|good|normal) (?:miles|mileage)\b|\b\d{2,3}k?(?:,\d{3})? too many\b/i],
  ["next", /\bnow what\b|\bwhat(?:'?s| is)? (?:now|next)\b|\bnext steps?\b|\bwhat (?:should|do) i do\b|\bwhere (?:do|should) i start\b/i],
  ["worth", /\bworth\b|\bshould i (?:buy|get|go for|do it)\b|\bwould (?:you|u) (?:still )?buy\b|\bis (?:it|this|that) (?:a )?(?:good|fair|great|decent|bad) (?:deal|price|buy|one)\b|\bgood deal\b|\brip ?-?off\b|\bbad (?:deal|buy|idea)\b|\bavoid (?:it|this)\b|\bmistake to buy\b|\bregret\b|\bmoney pit\b|\bfull price\b|\bgo for it\b|\b(?:is|this|it|the) (?:a )?(?:this |the )?(?:car |one )?(?:a )?(?:trash|junk|gas|fire|good car|bad car|solid)\b|\bnot buy\b|\bsafe bet\b|\ba (?:steal|bargain)\b|\bgood buy\b|\bgood for me\b|\bam i (?:crazy|dumb|stupid|nuts)\b|\bis the (?:asking )?price (?:fair|good|ok|right)\b|\bover ?priced\b|\boverpay\w*|\b(?:steep|pricey)\b/i],
];

/** Short follow-ups by one word: "and the miles?", "what about the title?", or just "battery?". */
const NOUN: [Topic, RegExp][] = [
  ["battery", /\bbattery\b/i], ["claim", /\b(?:title|carfax|history)\b/i], ["miles", /\bmil(?:es|eage)\b/i], ["accident", /\baccidents?\b/i],
  ["fee", /\bfees?\b/i], ["dealer", /\b(?:dealer|seller)\b/i], ["worth", /\bprice\b/i], ["battery-warranty", /\bwarranty\b/i],
];
const FOLLOW = /^\s*(?:ok |okay |so )?(?:and|what about|how about|wh?at abt|also)\b/i;
const short = (q: string) => q.trim().split(/\s+/).length <= 7;

/** Things nothing on the page is about (paying for it, keys, equipment, moving it): "should I get an extended warranty" isn't "should I get it". */
const OFF_PAGE = /\b(?:financ\w*|(?:car |auto )?loans?|credit (?:union|score)|down ?payment|pay cash|(?:spare|second|extra|how many|both) keys?|key ?fobs?|extended warrant\w+|service contracts?|gap insurance|car ?play|android auto|bluetooth|sun ?roof|heated seats?|tow(?:ing)? (?:capacity|a trailer)|(?:can|could|should|do) i (?:ship|transport)|(?:cost|much) to (?:ship|transport)|(?:check[- ]?engine|warning) light|how much (?:is|are|do|does|for) (?:a |an |the |new |set of )*(?:tires?|brakes?|rotors?|pads|struts|shocks|tune ?up|oil change|headlights?|bumper|windshield|repairs?)|worth (?:fixing|repairing))\b/i;
export const offPage = (q: string) => OFF_PAGE.test(q);

/** An offer, a trip or a message that mentions the accident is still about the offer, the trip or the message. */
const DISPLACED = /\b(?:offer|drive|text|message|say to)\b/i;

/** The paper title missing, lost, late, held by somebody or in another name; or having it taken as proof that all is well. */
const TITLE = String.raw`(?:title|pink ?slip)`;
const NO_TITLE = new RegExp([
  String.raw`\b(?:no|without|w\/o|lost|losing|lose|missing|misplaced|not|never|(?:\w+n'?t)|waiting (?:on|for)|replacement|duplicate|new|copy of|need|ex|wife|husband|mom|mother|dad|father|brother|sister|friend|uncle|cousin|somebody|someone)\b[^.?!]{0,24}\b${TITLE}s?\b(?! (?:problems?|issues?|brands?|transfer|loan|wash\w*))`,
  String.raw`\b${TITLE}\b[^.?!]{0,30}\b(?:lost|missing|gone|misplaced|later|after|mail\w*|coming|on (?:its|the) way|in \d|bank|lender|lien ?holder|loan company|dmv|elsewhere|name|nobody|unsigned|not signed|already signed|open|(?:isn'?t|not|doesn'?t|hasn'?t) (?:here|there|come|arrived|ready|yet|with))\b`,
  String.raw`\bname\b[^.?!]{0,16}\b(?:on|in) (?:the |his |her |their )?${TITLE}\b`,
  String.raw`\b${TITLE} in hand\b|\b(?:has|have|got|with) (?:the |a |his |her |their )?(?:paper )?${TITLE}\b[^.?!]{0,30}\b(?:ok|okay|fine|good|right|safe|enough|means)\b`,
  String.raw`\bbill of sale\b[^.?!]{0,24}\b(?:only|enough|instead|no|without|ok|okay|fine)\b|\b(?:only|just|no|with|on) (?:a |the )?bill of sale\b`,
].join("|"), "i");
/** Which name goes on it, what it costs, or whether it's clean: other questions about the title. */
const TITLE_ELSE = /\b(?:clean|clear|brand\w*|salvage|rebuilt|wash\w*|cost|fees?|how much)\b|\b(?:my|our) (?:\w+'?s? )?(?:name|title)\b/i;
const CANT_SHOW = /\b(?:no|without|lost|missing|\w+n'?t|refus\w*|waiting)\b[^.?!]{0,24}\btitle\b(?! (?:problems?|issues?|brands?))/i;
export const noTitle = (q: string) => NO_TITLE.test(q) && (!TITLE_ELSE.test(q) || (CANT_SHOW.test(q) && !/\bclean\b|\bclear\b|\bbrand\w*|\bsalvage\b|\brebuilt\b|\bwash\w*/i.test(q)));

/** A look that isn't an inspection, asked whether it will do: a code reader, a test drive, photos. */
const NOT_ENOUGH = /\b(?:obd\w*|code reader|scan(?:ner| tool)?|test ?drive|photos?|pictures?|pics|video|facetime|walk ?around)\b[^.?!]{0,24}\b(?:enough|instead|replace|as good|do it|suffic\w*|okay|ok|good enough)\b|\b(?:enough|just|only) (?:to )?(?:do |use |plug in |run |get )?(?:an? |the )?(?:obd\w*|code reader|scan(?:ner)?|test ?drive|photos?|video)\b/i;
/** "What if my mechanic finds rust". */
const IF_FOUND = /\b(?:if|when|once|suppose|say)\b[^.?!]{0,20}\b(?:mechanic|inspection|inspector|ppi|shop|they|he)\b[^.?!]{0,12}\b(?:finds?|found|turns? up|shows?|fails?|discovers?|spots?)\b/i;

/** Words that name nothing in particular: a question made only of these is about the car as a whole. */
const VAGUE = new Set(("keeper keepers winner loser gem dud worried worry worrying concerned concern concerns nervous scared paperwork papers documents docs dont didnt doesnt cant wont shouldnt wouldnt isnt aint arent im ive id youd youre theres heres pass smash hit special secret surprise surprises catch honestly trust trusted believe legit happy regret mistake smart dumb crazy stupid wild wrong off weird fishy sketchy bother bothered hassle excited steal bargain choice pick car's order check checked checks out straight a about after again all alright am an and any anything are as at be been before buy but by can car cars check come could deal decent did do does doing done else ever everything feel feeling feelings fine first for from general get give go going gonna good got great guys gut has have hear here hey hi honda honest honestly hot how hows i idea if impression impressions in into is it its just kind know lemme let like lol look looking looks love make man maybe me mean mind miss missing more my need nice no not now of off ok okay on one opinion opinions or other our out overall please pls quick rate rating read real really reckon recommend review right say score see seem seems should show so solid some something sound sounds still summary sum sure take talk tell than thanks that thats the there these they thing things think thinking this thot thots though thought thoughts to toyota truck u up ur us vehicle verdict vibe vibes view want was we well were what whats whatcha which why will wise with wondering word words worry would wdyt ya yay yeah yes you your yours accord camry prius corolla civic hybrid bro dude bad any1 whatd wat").split(" "));
const OPINION = /\b(?:keepers?|winner|loser|gem|dud|worried|worrying|concern(?:s|ed)?|nervous|scared|trust(?:ed)?|believe|legit|regret|mistake|wrong|weird|fishy|sketchy|surprises?|secret|reckon|thoughts?|thots?|think|opinions?|take|verdict|overall|vibes?|view|impressions?|wdyt|feelings?|summary|sum|rate|rating|review|recommend|score|else|anything|everything|something|more|know|deal|like|missing|miss)\b/i;
const JUDGE = /\b(?:good|ok|okay|fine|great|decent|solid|bad|alright|nice|right|real|looks?|looking|sounds?|seems?|go|wise|hot|sure|worry)\b/i;
const ASKS = /\?|^\s*(?:(?:so|ok|okay|and|but|well|hey|hi|yo) )*(?:is|are|was|does|do|did|would|should|could|can|will|what|whats|how|hows|any|anything|good to go|car|this (?:car|one)|give|tell|your|ur)\b/i;
export function openQuestion(q: string): boolean {
  const said = q.toLowerCase().replace(/[‘’']/g, "").match(/[a-z]+|\d+/g) ?? [];
  if (!said.length || said.length > 16 || said.some((w) => !VAGUE.has(w) && !/^(?:19|20)\d\d$/.test(w))) return false;
  // "Looks good" on its own is a claim about the whole car too; "ok, thanks" isn't.
  return OPINION.test(q) || (JUDGE.test(q) && (ASKS.test(q) || (said.length >= 2 && !/^(?:ok|okay|thanks?|cool|nice|great|good|sure|yes|yeah|no|sounds)\b|\bthanks?\b/i.test(q.trim()))));
}

/** `before`: his earlier questions, oldest first: a short follow-up continues the last one. */
export function topicOf(asked: string, before: readonly string[] = []): Topic | null {
  const q = plainAsk(asked);
  const last = before.length ? topicOf(before[before.length - 1], before.slice(0, -1)) : null;
  // "And how much is a new one?" after the battery.
  if (last?.startsWith("battery") && /\b(?:new one|another one|replace(?:ment)?|a new|to fix|cost)\b/i.test(q) && !partOf(q)) return "battery-cost";
  // A yes or no asked on its own is about the car; with its own question in it, that question is answered.
  // "Is it salvage or rebuilt?" asks for its status; "seller says rebuilt but fixed, ok?" asks whether that's all right.
  const statusAsked = /^\s*(?:so |and )?(?:is|was|does|has|did|any)\b/i.test(q) && !/\b(?:ok|okay|bad|fine|worth|safe|buy|fixed)\b/i.test(q);
  if (DEPOSIT.test(q) || moneyMoves(q)) return "deposit";
  if (noTitle(q)) return "no-title";
  // "If my mechanic finds nothing wrong should I buy it" is about a pass, not about a problem.
  const would = supposed(q);
  if (would === "passed") return "if-passes";
  if (would || IF_FOUND.test(q)) return "if-found";
  // Somebody else's inspection, or nobody says whose: their word, never a result.
  const look = inspected(q);
  if (look && look.whose !== "mine") return "their-inspection";
  if (NOT_ENOUGH.test(q)) return "not-enough";
  if (offPage(q)) return null;
  // "Not worried about the accident, should I buy" is the buying question.
  const buying = /\bshould i (?:still |just )?(?:buy|get)\b|\bgood deal\b|\bworth\b/i.test(q);
  const priced = moneyIn(q) != null && /\b(?:pay|fair|ok|okay|reasonable)\b/i.test(q);
  if ((buying || priced) && /\b(?:accidents?|damage|wreck)\b/i.test(q) && !DISPLACED.test(q)) return moneyIn(q) != null && !othersPrice(q) ? "amount" : "worth";
  const hit = T.find(([, re]) => re.test(q))?.[0] ?? null;
  if (hit === "accident" && /\b(?:car|life) accident\b|\bmy accident\b/i.test(q)) return null;
  if (hit === "brand" && statusAsked) return "title";
  // "Is the dealer giving me a good price": the price.
  if (hit === "dealer" && /\b(?:price|deal)\b/i.test(q)) return moneyIn(q) != null ? "amount" : "worth";
  // "A good deal for 13k with 130k miles": the price is what's asked, the miles are part of it.
  if (hit === "miles" && moneyIn(q) != null && !othersPrice(q) && /\b(?:deal|worth|price|fair|buy|pay|offer)\b/i.test(q)) return "amount";
  if (hit) return hit === "worth" && moneyIn(q) != null && !othersPrice(q) ? "amount" : hit;
  if (partOf(q) && (FOLLOW.test(q) || /\b(?:go(?:es)? out|die|dies|break|breaks|ok|okay|good|bad|problems?|issues?|worry|worried|last|fail|wrong|condition)\b/i.test(q) || q.trim().split(/\s+/).length <= 2)) return "part";
  if (moneyIn(q) != null && othersPrice(q)) return "compare";
  if (amountIn(q) != null && /\b(?:get it for|low ?ball|insult\w*|steep|overpay\w*|pricey|expensive|take|accept|steal|ok|okay|fair|good|enough|too (?:much|low|high)|reasonable|offer|pay|deal|high|low|right)\b/i.test(q)) return "amount";
  if (short(q) && (FOLLOW.test(q) || q.trim().split(/\s+/).length <= 2)) return NOUN.find(([, re]) => re.test(q))?.[0] ?? (openQuestion(q) ? "whole" : null);
  // "Thoughts on this one?", "good to go?": the whole car, which only code answers.
  return openQuestion(q) ? "whole" : null;
}

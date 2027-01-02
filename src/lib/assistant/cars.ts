/**
 * "Ask about your cars" on Auto search (2026-12-31): a question about every car found, answered by code from the
 * board's own decisions. A question becomes a small query (`readCarsQuestion`; ./cars-ai when its words don't say
 * enough), and the query picks from the cars that were found, so an answer can't name a car, a price or a clean title
 * nobody read. What the question was taken to mean is always said (`meaning`), so a misreading shows. Nothing here judges
 * a car: its part of the board, its reason and its next step are lib/searches/place's and the decision's own. Pure.
 */
import { usd } from "@/lib/format";
import { aboutMiles } from "@/lib/geo/distance";
import { STATES } from "@/lib/geo/zip";
import { GROUP_NAME } from "@/lib/searches/look";
import { HIGH_MILES, type Group, type Section } from "@/lib/searches/place";

export type AskedCar = {
  key: string;
  vin: string | null;
  name: string;
  year: number | null;
  model: string;
  trim: string | null;
  color: string | null;
  city: string | null;
  state: string | null;
  /** Every city and state any of its ads gives: the one shown may be another ad's. */
  cities: string[];
  states: string[];
  away: number | null;
  price: number;
  /** What it costs with the charges known to come on top: the one compared and sorted by. */
  cost: number;
  money: string;
  miles: number | null;
  facts: string[];
  /** The share under a typical price (0.24), or null when it can't be compared. */
  under: number | null;
  section: Section;
  /** The small group it's shown in under "Have a look", whether it's one to check first, and its place in the board's order. */
  group: Group | null;
  first: boolean;
  rank: number;
  /** 200,000 miles or more, or miles nobody stated. */
  high: boolean;
  /** Everything that keeps it out of Best so far, the first one first. */
  holds: string[];
  /** Its title: on record, only said by the seller, bad, or not known. */
  title: "record" | "said" | "bad" | "unknown";
  accidents: "none" | "reported" | "unknown";
  /** One owner on record. */
  oneOwner: boolean;
  /** Not seen in the last day: it may have sold. */
  stale: boolean;
  /** Driven more than the average allows for (lib/deal/insights `HEAVY_USE_PER_YEAR`). */
  heavy: boolean;
  private: boolean;
  found: string;
  /** The one thing that would move it on, and the free report its dealer links, when there is one. */
  next: string;
  free: { url: string; label: string } | null;
  url: string;
  site: string;
  report: string;
};

export const SORTS = ["closest", "price", "miles", "near", "saving", "newest"] as const;
export type Sort = (typeof SORTS)[number];
export type CarsQuery = {
  /** `why`: one car's own story. `there`: whether it's still for sale. `title`: what's known of its title. `count`: how many. `empty`: why nothing passed. `wait`: buy now or not. `list`: cars, in an order. */
  kind: "list" | "why" | "there" | "title" | "count" | "empty" | "wait";
  models: string[];
  minYear: number | null;
  maxYear: number | null;
  maxPrice: number | null;
  minPrice: number | null;
  maxMiles: number | null;
  /** Miles from home. */
  within: number | null;
  states: string[];
  cities: string[];
  colors: string[];
  trims: string[];
  /** What it must not be: "color:black", "model:Camry Hybrid", "state:TX", "city:miami", "trim:Touring", "year:2015". */
  not: string[];
  title: "record" | "open" | null;
  /** Its title is the only thing that keeps it out. */
  onlyTitle: boolean;
  noAccidents: boolean;
  /** Cars whose history nobody has confirmed: with the others ("too"), or alone. They keep that status in every answer. */
  unconfirmed: "too" | "only" | null;
  /** "Lower-mileage" with no figure: under 200,000. */
  lowMiles: boolean;
  oneOwner: boolean;
  seller: "private" | "dealer" | null;
  /** Found in the last so many days. */
  days: number | null;
  /** A price or a VIN (or its end) that names one car. */
  price: number | null;
  vin: string | null;
  sort: Sort;
};
export const NO_QUERY: CarsQuery = {
  kind: "list", models: [], minYear: null, maxYear: null, maxPrice: null, minPrice: null, maxMiles: null, within: null, states: [], cities: [], colors: [], trims: [], not: [],
  title: null, onlyTitle: false, noAccidents: false, unconfirmed: null, lowMiles: false, oneOwner: false, seller: null, days: null, price: null, vin: null, sort: "closest",
};

export type CarsRow = Pick<AskedCar, "key" | "name" | "money" | "facts" | "url" | "site" | "report" | "free"> & { status: string; why: string; next: string | null };
export type CarsAnswer = { text: string; meaning: string | null; rows: CarsRow[]; more: number; points: string[] };

export const CARS_QUESTION = 200;
/** Rows an answer shows: enough to choose from, few enough to read on a phone. */
export const SHOWN = 5;

const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (q: string, word: string) => new RegExp(`(?<![a-z0-9])${esc(word.toLowerCase())}(?![a-z0-9])`).test(q);
const n = (x: number) => x.toLocaleString("en-US");
const carsOf = (k: number) => `${n(k)} car${k === 1 ? "" : "s"}`;
const money = (t: string) => { const m = /^([\d,]+(?:\.\d+)?)\s*(k)?$/i.exec(t.trim()); return m ? Math.round(Number(m[1].replace(/,/g, "")) * (m[2] ? 1000 : 1)) : null; };
/** Words a question is made of that ask for nothing by themselves, and the ones `readCarsQuestion` reads. */
const PLAIN = new Set(`a about above after ago all also am an and any anything are around as ask asking at available away be been before being below best better between biggest but buy by call can car cars check checked checks cheap cheaper cheapest clean close closer closest come compare confirmed cost costs could count day days deal deals did do documented does don't down each empty ever every everything far fewest find finds first for found from get give go going good got great greatest had happened has have having he hello help her here hey hi him holding home how hybrid hybrids i i'd i'm i've if in is isn't it it's its just keep know largest last latest least left less let like list listed listing listings local long look looking looks lot low lower lowest made make many market max maximum maybe me mi mile mileage miles missing money month more morning most my near nearby nearest need needs never new newer newest next night no none nor not nothing now of off ok okay old older on one ones only open option options or other out over overnight own owner owners pass passed passing past pick picked picks please pretty price priced prices private proven ready reason recent recommend recommended record records right sale save saving savings say see seen sell seller sellers selling send shall she should show since so sold some something soon start status steal still stopping stuff tell than thank thanks that that's the their them then there there's these they thing things think this those through time title titles to today tonight top total turn two typical under underpriced unconfirmed unknown until up us use used very vin visit vs versus wait waiting want was wasn't way we week weeks were what what's when where which while who why will with within without won't working worth would wrong year years yesterday yet you you're your zero accident accidents damage crash free dealer dealers dealership dealerships drive driving bargain bargains example k three four five ten same reported unreported except excluding besides sub grand thousand tops fewer less then posted added came show showed showing taken compared rather instead gone available near back ruled taken fits`.split(" ").flatMap((t) => [t, t.replace(/'/g, "")]));


const COLORS = ["black", "white", "silver", "gray", "blue", "red", "green", "brown", "beige", "gold", "tan"];
/** A whole number or "12k", never a part of a longer one: "100,000" is not "10". */
const NUM = String.raw`\$?\s?((?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?k?)(?![\d,]*\d|[a-z])`;
const CAP = String.raw`(?:under|below|less than|fewer than|cheaper than|lower than|at most|up to|max(?:imum)?(?: of)?|no more than|(?:not|nothing) (?:over|above|more than)|(?:excluding|except|without|no)(?: the| any)?(?: ones| cars| anything)? (?:over|above|with (?:over|more than))|sub|<)`;
const FLOOR = String.raw`(?:(?:not|no|nothing) (?:under|below|less than)|over|above|more than|pricier than|at least|min(?:imum)?(?: of)?|starting at|>)`;
/** A figure of time, people or a share is no price. */
const UNIT = String.raw`(?!\s*(?:days?|weeks?|months?|years?|yrs?|hours?|hrs?|minutes?|mins?|%|percent|owners?|mpg)\b)(?!\s*%)`;
const LESS = String.raw`(?:or (?:less|under|below|cheaper|fewer)|and (?:under|below)|max|tops)\b`;
const MILES = String.raw`\s*(?:mi|miles)\b`;
/** Codes that are also ordinary words: read in capitals, or in "in MA", "from PA". */
const WORDY = new Set(["IN", "OR", "ME", "OK", "HI", "OH", "ID", "LA", "PA", "MA", "AL", "DE", "CO", "MO", "MI", "MS", "NE", "VA", "WA"]);
/** Still a word after "in": "in me", and "in la" is Los Angeles as often as Louisiana. */
const NEVER_LOWER = new Set(["ME", "LA"]);

/** The models found, by the words people use for them ("camry", "yaris ia"), or every one of a make that's named alone. */
const modelsIn = (q: string, pool: AskedCar[]) => {
  const names = [...new Set(pool.map((c) => c.model).filter(Boolean))].sort((a, b) => b.length - a.length);
  // "Camrys", "Accord": by the first word of a longer name.
  const said = names.filter((m) => { const w = m.split(/\s+/)[0]; return has(q, m) || (w.length > 3 && (has(q, w) || has(q, `${w}s`))); });
  if (said.length) return said.filter((m) => !said.some((o) => o !== m && o.toLowerCase().includes(m.toLowerCase()) && has(q, o)));
  return names.filter((m) => pool.some((c) => c.model === m && (has(q, makeOf(c)) || has(q, `${makeOf(c)}s`))));
};
const makeOf = (c: AskedCar) => /^\d{4} (\S+)/.exec(c.name)?.[1] ?? "-";

/** Money before a visit, whatever the car: said first, above any answer. */
const PAY_FIRST = /\b(?:deposits?|\d+ down|money down|half down|(?:credit |debit )?card (?:number|details|info)|bank (?:account|details)|social security|down ?payment|prepay|earnest|holding fee|to hold|hold it|wire|zelle|venmo|chime|cash ?app|pay ?pal|apple pay|gift cards?|money orders?|(?:send|mail|transfer|pay) (?:him|her|them|it|the seller|the dealer|money|cash|first|up ?front|now|half|a check|\$?\d+))\b/i;
export const PAY_WARNING = "Don't pay anything before you've seen the car, its paper title and an inspection.";
export const paysFirst = (question: string) => PAY_FIRST.test(question);

/** Words that rule out what comes after them, with the little words between. "Isn't the Camry better?" rules out nothing. */
const NEG = String.raw`(?:\b(?:not|non|no|never|neither|minus|exclude|leav(?:e|ing) out|ignor(?:e|ing)|remove|hide|avoid(?:ing)?|skip(?:ping)?|hate|without|except(?:ing)?(?: for)?|excluding|other than|besides|outside(?: of)?|instead of|rather than|(?:anything|everything|anywhere|everywhere|any(?: \w+)?|all|every \w+) but|(?:do|does|did)(?:n't|nt| not) (?:want|like|need|show(?: me)?|include))|(?<=\w )(?:isn't|aren't|isnt|arent))(?:[ -]+(?:in|from|at|near|an?|the|any|by|of|for|being|sold|to|be))*[ -]+`;
const SELLERS = ["private sellers", "private seller", "private", "dealerships", "dealership", "dealers", "dealer"];
const codes = Object.keys(STATES);

/** "Not before 2017" is 2017 or newer, "no Camry over 9k" is up to 9k: a limit said the other way round, put straight before anything reads it. */
const TURNED: Record<string, string> = { over: "up to", above: "up to", "more than": "up to", after: "up to", "newer than": "up to", under: "at least", below: "at least", "less than": "at least", "fewer than": "at least", before: "at least", "older than": "at least" };
const straight = (q: string, names: string[]) => q
  .replace(new RegExp(`\\b(?:not|nothing|never|none|no)(?: (?:be|go|goes|is|are|with))?( (?:${[...names, "car", "one"].map((t) => esc(t.toLowerCase())).join("|")})s?)?(?: (?:with|at|that's|that is))? (${Object.keys(TURNED).join("|")})\\b`, "g"), (_m, name: string | undefined, way: string) => `${name?.trim() ?? ""} ${TURNED[way]}`.trim())
  .replace(/\b([a-z-]+)s? (?:is |are )?excluded\b/g, "excluding $1");

/** "Not black", "anything but a Camry", "outside of Texas": the names ruled out, and the question without them, so none is ever read as asked for. */
export function barredIn(q: string, names: { models: string[]; trims: string[]; cities: string[] }): { wanted: string; names: string[] } {
  const out: string[] = [];
  // "Why isn't the Miami Accord a pick?" is about that Accord.
  if (/\bwhy\b|\bhow come\b/.test(q)) return { wanted: q, names: out };
  const low = (xs: string[]) => new Set(xs.map((t) => t.toLowerCase()).filter((t) => t.length > 1));
  const trims = low(names.trims), models = low(names.models);
  const known = [...new Set([...models, ...trims, ...low(names.cities), ...COLORS, ...SELLERS, ...low(Object.values(STATES)), ...low(codes.filter((c) => !WORDY.has(c) && !NEVER_LOWER.has(c)))])].sort((x, y) => y.length - x.length).map(esc).join("|");
  const one = String.raw`(?:(?:${known})s?|20[0-3]\ds?|(?<=\b(?:in|from|of|or) )(?:${codes.join("|").toLowerCase()}))(?![a-z0-9]|-[a-z0-9]|'?s? fees?\b)`;
  const sort = (t: string) => (COLORS.includes(t.replace(/s$/, "")) || COLORS.includes(t) ? "color" : SELLERS.includes(t) ? "seller" : /^\d/.test(t) ? "year" : trims.has(t) ? "trim" : models.has(t) || models.has(t.replace(/s$/, "")) ? "model" : "place");
  const between = /(\s*(?:,\s*(?:or|nor|and)?|\/|\b(?:or|nor|and)\b)\s*(?:(?:in|from|an?|the)\s+)*)/;
  const wanted = q.replace(new RegExp(`${NEG}(${one}(?:${between.source.replace("(\\s*(?:", "(?:\\s*(?:")}${one})*)`, "g"), (_m, list: string) => {
    // A list of one kind: in "no dealers, Accord under 11k" the Accord is asked for.
    const parts = list.split(between);
    let k = 0;
    while (k < parts.length && sort(parts[k]) === sort(parts[0]) && (k === 0 || !/^\s*,\s*$/.test(parts[k - 1]) || /place|color/.test(sort(parts[0])))) k += 2;
    out.push(...parts.slice(0, k).filter((_t, i) => i % 2 === 0));
    return ` ${parts.slice(k).join("")}`;
  });
  return { wanted, names: out };
}

/**
 * The question as a query, and what's left of it: every part nothing here looks a car up by, in his own words, so it's
 * said and never quietly dropped. `query` is null when nothing was read (then a free AI may read it). `was`: the
 * question before it, for "and in Texas?".
 */
export function readCars(question: string, pool: AskedCar[], was: CarsQuery | null = null): { query: CarsQuery | null; left: string[] } {
  const raw = question.slice(0, CARS_QUESTION).replace(/[’]/g, "'").replace(/\s+/g, " ").replace(/\bwashington,?\s+d\.?\s?c\b\.?/gi, "DC").trim();
  const q = straight(raw.toLowerCase().replace(/\bthen\b(?=\s*\$?\d)/g, "than").replace(/(\d)\s*(?:grand|thousand)\b/g, "$1k").replace(/\bgrey\b/g, "gray").replace(/\bex[- ]?l\b/g, "ex-l"), pool.map((c) => c.model.split(/\s+/)[0]).filter((t, k, xs) => t && xs.indexOf(t) === k));
  // "And in Texas?", "cheapest?": about the same cars as before.
  const more = !!was && (/\b(?:too|as well)\W*$/.test(q) || /^(?:and|or|but|what about|how about|only|just|now|same|also)\b/.test(q) || (/^(?:any|ones|some) (?:with|in|under|that)\b/.test(q) && q.split(" ").length <= 6 && !modelsIn(q, pool).length) || (q.split(" ").length <= 3 && !/^(?:any(?:thing| cars?)|all|show me)\b/.test(q) && !modelsIn(q, pool).length && !/\bvin\b|\d{4}/.test(q)));
  const o: CarsQuery = more ? { ...was! } : { ...NO_QUERY };
  let read = 0;
  // Each part read replaces that part of the question before it; everything else of it stays.
  const set = (x: Partial<CarsQuery>) => { Object.assign(o, x); read++; };
  // What a figure was read from is taken out, so what's left of the numbers is what nothing used.
  const trims = [...new Set(pool.map((c) => c.trim?.replace(/\bhybrid\b/i, "").trim()).filter((t): t is string => !!t && t.length > 1))].sort((a, b) => b.length - a.length);
  const places = [...new Set(pool.flatMap((c) => c.cities).filter((c) => c.length > 3).map((c) => c.toLowerCase()))];
  const { wanted, names: barred } = barredIn(q, { models: pool.flatMap((c) => [c.model, c.model.split(/\s+/)[0], makeOf(c)]), trims, cities: places });
  let rest = wanted;
  const take = (re: RegExp) => { const m = re.exec(rest); if (m) rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`; return m; };
  const re = (...parts: string[]) => new RegExp(parts.join(String.raw`\s*`));

  const vin = take(/\b(?=[a-z0-9]*\d)([a-hj-npr-z0-9]{17})\b/) ?? take(/\bvin\b[^a-z0-9]*(?:ends?(?:ing)?(?: in| with)? |is )?((?=[a-z0-9]*\d)[a-hj-npr-z0-9]{6,17})\b/);
  if (vin) set({ vin: vin[1].toUpperCase(), kind: "why" });

  // "Not black", "outside Texas": what's ruled out is left out, and never read as asked for.
  const not = barred.flatMap((t) => {
    const w = t.replace(/s$/, "");
    if (/^\d{4}s?$/.test(t)) return [`year:${t.slice(0, 4)}`];
    if (SELLERS.includes(t)) { set({ seller: t.startsWith("private") ? "dealer" : "private" }); return []; }
    const color = COLORS.find((c) => c === t || c === w), trim = trims.find((x) => x.toLowerCase() === t);
    const state = Object.entries(STATES).find(([code, name]) => name.toLowerCase() === t || code.toLowerCase() === t)?.[0];
    return color ? [`color:${color}`] : trim ? [`trim:${trim}`] : places.includes(t) && !state ? [`city:${t}`] : state ? [`state:${state}`] : modelsIn(t, pool).map((m) => `model:${m}`);
  });
  if (not.length) set({ not: [...new Set([...o.not, ...not])] });
  const models = modelsIn(wanted, pool);
  if (models.length) set({ models });

  const since = take(/\b(?:last|past) (\d{1,2}) days?\b/);
  if (/\btop \d+\b/.test(rest)) take(/\btop \d+\b/);
  // "15 accord", "'16 camry": a year before a model.
  const words = [...new Set(pool.map((c) => c.model.split(/\s+/)[0].toLowerCase()).concat(pool.map((c) => makeOf(c).toLowerCase())))].filter((w) => w.length > 1).map(esc).join("|");
  if (words) rest = rest.replace(new RegExp(`(?<![\\d$,.])'?([012]\\d)(?= (?:${words})s?\\b)`), "20$1").replace(/(?<![\d$,.])'?([012]\d)(?= ?(?:or|and|to|-) ?20[012]\d\b)/, "20$1");
  const Y = String.raw`\b(20[0-3]\d)\b(?!,\d)`;
  const span = take(re(Y, String.raw`(?:-|–|to|through|and)`, Y));
  // New years replace the ones the question before left out.
  if (more && /\b20[0-3]\d\b/.test(rest)) o.not = o.not.filter((t) => !t.startsWith("year:") || not.includes(t));
  const newer = span ? null : take(re(Y, String.raw`(?:\+|(?:or|and) (?:newer|later|up|above)\b)`)) ?? take(re(String.raw`\b(?:(?:no|not|nothing) older than|(?<!\b(?:no|not|nothing) )(?:after|since|from|newer than|at least(?: a)?|min(?:imum)?))`, Y));
  const older = span || newer ? null : take(re(Y, String.raw`(?:or|and) older\b`)) ?? take(re(String.raw`\b(?:(?:no|not|nothing) newer than|before|older than|up to)`, Y));
  if (span) set({ minYear: Math.min(+span[1], +span[2]), maxYear: Math.max(+span[1], +span[2]) });
  else if (newer) set({ minYear: +newer[1] + (/after|newer than/.test(newer[0]) ? 1 : 0), maxYear: null });
  else if (older) set({ maxYear: +older[1] - (/before|older than/.test(older[0]) ? 1 : 0), minYear: null });
  else {
    const one = take(new RegExp(Y));
    // "2015 or 2018" is both years, without the ones between.
    const two = one && new RegExp(String.raw`^\s*${o.models.length === 1 ? "(?:[a-z-]+ ){0,2}" : ""}(?:or|and)\s*${Y}`).exec(rest.slice(one.index));
    const next = two && Math.abs(+two[1] - +one[1]) <= 10 ? take(new RegExp(Y)) : null;
    if (one) {
      const [from, to] = [+one[1], +(next?.[1] ?? one[1])].sort((x, y) => x - y);
      set({ minYear: from, maxYear: to, not: [...o.not, ...Array.from({ length: Math.max(0, to - from - 1) }, (_x, k) => `year:${from + 1 + k}`)] });
    }
  }

  const away = take(re(NUM, String.raw`(?:mi|miles)\s*(?:away|(?:of|from) (?:me|home|here))\b`)) ?? take(re(String.raw`\bwithin`, NUM, String.raw`(?:mi|miles)\b(?: (?:of|from) (?:me|home|here))?`));
  if (away) set({ within: money(away[1]) });
  const miles = take(new RegExp(String.raw`(?<![a-z])(?<!\b(?:not|no) )${CAP}\s*${NUM}${MILES}`)) ?? take(new RegExp(String.raw`${NUM}${MILES}\s*${LESS}`));
  if (miles) set({ maxMiles: money(miles[1]) });
  // Any other miles ("over 200k miles", "with 80k miles") are no limit this can use, and never a price.
  const other: string[] = [];
  const odd = take(new RegExp(String.raw`(?:(?<![a-z])${FLOOR}\s*)?${NUM}${MILES}`));
  if (odd) other.push(odd[0].trim());

  const range = take(re(String.raw`\b(?:between|from)`, NUM, String.raw`(?:and|to|-)`, NUM)) ?? take(new RegExp(String.raw`${NUM}\s*(?:-|–|to)\s*(?=\$|\d[\d,]*(?:k|,?\d{3}\b))${NUM}${UNIT}`));
  const cap = range ? null : take(new RegExp(String.raw`(?<![a-z])(?<!\b(?:not|no) )${CAP}\s*${NUM}${UNIT}`)) ?? take(new RegExp(String.raw`${NUM}\s*${LESS}`));
  // "Under 2016" with no "$" is a year, never a price.
  const yearly = (m: RegExpExecArray) => /^20[0-3]\d$/.test(m[1].trim()) && !m[0].includes("$");
  const dollars = (t: string) => { const v = money(t) ?? 0; return v >= 3 && v < 40 ? v * 1000 : v; };
  if (range) set({ minPrice: dollars(range[1]), maxPrice: dollars(range[2]) });
  else if (cap) {
    // "Sub 100k" with no unit: more than any car here costs, so it's miles. "Under 10" is $10,000.
    const v = dollars(cap[1]);
    if (v >= 40_000 && !cap[0].includes("$")) set({ maxMiles: v });
    else if (v >= 1000 && !yearly(cap)) set({ maxPrice: v });
    else other.push(cap[0].trim());
  }
  const floor = range ? null : take(new RegExp(String.raw`(?<![a-z])${FLOOR}\s*${NUM}${UNIT}`));
  if (floor) {
    const v = dollars(floor[1]);
    if (v >= 1000 && v < 40_000 && !yearly(floor)) set({ minPrice: v, maxPrice: cap ? o.maxPrice : null });
    else other.push(floor[0].trim());
  }
  const exact = take(/\$\s?((?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?k?)(?![\d,]*\d)/) ?? take(/\bthe ((?:\d{1,2},\d{3}|\d{4,5}|\d{1,2}(?:\.\d+)?k))(?= (?:one|car|[a-z]+)\b)/);
  if (exact) { if ((money(exact[1]) ?? 0) >= 1000) set({ price: money(exact[1]) }); else other.push(exact[0].trim()); }

  const inPlace = (code: string) => new RegExp(`\\b(?:in|from|near) ${code.toLowerCase()}(?=\\s*(?:$|[?,.!]|(?:or|and|under|with|for|below|but|not|over|less|that)\\b))|\\b(?:in|from|near) [a-z]{2} (?:or|and) ${code.toLowerCase()}(?![a-z0-9])`).test(wanted);
  const states = Object.entries(STATES).filter(([code, name]) => (has(wanted, name) && !(name === "Virginia" && has(wanted, "west virginia")) && !(name === "Kansas" && has(wanted, "kansas city")))
    || (has(wanted, code) && (WORDY.has(code) ? new RegExp(`\\b${code}\\b`).test(raw) && raw !== raw.toUpperCase() || (!NEVER_LOWER.has(code) && inPlace(code)) : true))).map(([code]) => code);
  const cities = places.filter((c) => has(wanted, c));
  // "Kansas City" isn't the state, and "Miami, Florida" is one place.
  if (cities.length) set({ cities, states: [] });
  else if (states.length) set({ states, cities: [] });
  if (!cities.length && !states.length && /\b(?:near(?:by|est)?|close(?:st)? to (?:me|home)|nearest|drive to|local)\b/.test(q)) set({ sort: "near" });

  const colors = COLORS.filter((c) => has(wanted, c));
  if (colors.length) set({ colors });
  // "LE" and "SE" in small letters only right after the car's name: "camry se".
  const named = trims.filter((t) => new RegExp(`(?<![a-z0-9-])${esc(t.toLowerCase())}(?![a-z0-9]|-[a-z0-9])`).test(wanted) && (t.length > 2 || new RegExp(`\\b${esc(t)}\\b`).test(raw) || new RegExp(`(?:${words || "-"}|hybrid|or|and)s? ${esc(t.toLowerCase())}(?![a-z0-9])`).test(wanted)));
  // "EX-L" isn't also "EX", but "LE or XLE" is both.
  const asked = named.filter((t) => !named.some((x) => x !== t && x.toLowerCase().split(/\s+/).includes(t.toLowerCase()) && !new RegExp(`\\b(?:or|and) ${esc(t.toLowerCase())}(?![a-z0-9])|(?<![a-z0-9-])${esc(t.toLowerCase())} (?:or|and)\\b`).test(wanted)));
  if (asked.length) set({ trims: asked });
  const byOwner = /\bprivate(?: seller| sale)?s?\b|\bby owner\b/.test(wanted), byDealer = /\bdealers?(?:hips?)?\b/.test(wanted) && !/dealer'?s? fee/.test(wanted);
  if (byOwner !== byDealer) set({ seller: byOwner ? "private" : "dealer" });

  if (/\b(?:clean title|title (?:on record|documented|confirmed|proven)|documented (?:clean )?title)\b/.test(q) && !/\b(?:no|without|missing|isn't|not|only|just) (?:a |the |need \w+ )?(?:clean )?title/.test(q)) set({ title: "record" });
  const spotless = /\bno title (?:issues?|problems?)\b/.test(q);
  if (spotless) set({ title: "record" });
  if (/\btitle\b/.test(q) && /\b(?:need|missing|waiting|unknown|unconfirmed|open|isn't|not|without|check)/.test(q)) set({ title: "open", onlyTitle: /\b(?:only|just|nothing (?:else|but))\b/.test(q) });
  if (take(/\b(?:one|1|single)[- ]owners?\b/)) set({ oneOwner: true });
  else { const owners = take(/\b(?:\d|two|three|four)[- ]owners?\b/); if (owners) other.push(owners[0]); }
  if (take(/\b(?:no|zero|without|0) (?:reported )?(?:accidents?|damage|crash)|accident[- ]free|never (?:been )?(?:in an? )?(?:accident|crash)/)) set({ noAccidents: true, unconfirmed: null });

  if (!/\btitles?\b/.test(q) && (take(/\b(?:accident history|history|reports?) (?:is |are )?(?:un|not )confirmed\b/) || take(/\b(?:un|not )confirmed (?:(?:accident )?histor(?:y|ies)|leads?|cars?|ones?)\b/) || /^(?:show |and |include |the )*unconfirmed\b/.test(q))) {
    const too = /\b(?:too|also|as well|include|including|with|plus|add)\b/.test(q);
    set({ unconfirmed: too ? "too" : "only", ...(too ? {} : { noAccidents: false }) });
  }

  // "Should I buy the cheapest one today?" isn't about when it was found.
  const lately = /\b(?:found|find|new|added|listed|posted|come|came|got|get|see|seen|since|show(?:ed|s)? up)\b/.test(q);
  if (since) set({ days: +since[1] });
  else if (/\b(?:overnight|last night|since yesterday)\b/.test(q) || (lately && /\b(?:today|tonight|this morning)\b/.test(q))) set({ days: 1 });
  else if (lately && /\b(?:this|past|last) week\b/.test(q)) set({ days: 7 });
  else if (/\b(?:what'?s new|anything new|newest|latest|new (?:cars?|ones?|finds?)|just found)\b/.test(q)) set(/newest|latest/.test(q) ? { sort: "newest" } : { days: 2 });

  if (/\bcheap(?:est|er)?\b|\blowest price|\bleast expensive/.test(q) && !/\bso cheap\b/.test(q)) set({ sort: "price" });
  else if (/\b(?:lowest|fewest|least|less|fewer) (?:miles|mileage)(?! than)\b/.test(q)) set({ sort: "miles" });
  // With no figure, "lower mileage" is the board's own line, in the board's own order.
  else if (/\blow(?:er)?[- ](?:miles?|mileage)(?! than)\b/.test(q)) set({ lowMiles: true });
  else if (/\b(?:best|biggest|great(?:est)?) (?:deals?|savings?|bargains?|price)\b|\bunder(?:priced)?(?: a)? (?:typical|market)|\bbargains?\b|\bsteals?\b/.test(q)) set({ sort: "saving" });
  else if (/\b(?:which|what) (?:\w+ ){0,3}(?:first|should i|would you|do you recommend)|\bwhere (?:do|should) i start|\b(?:closest|nearest) to (?:best|passing|ready|a pick)|\bbest (?:one|car|option|pick)|\btop (?:\d+|cars?|picks?)|\bworth (?:a look|seeing|calling|buying|it)|\bshould i (?:look at|call|see|buy|go)/.test(q)) set({ sort: "closest" });

  // What kind of answer it wants. "Why" about a named car is that car's story; about nothing in particular, the board's.
  const names = o.models.length > 0 || o.cities.length > 0 || o.states.length > 0 || o.price != null || o.vin != null || o.minYear != null || o.trims.length > 0 || (o.sort !== "closest" && /\bone\b|\bcar\b/.test(q));
  if (/\bhow many\b|\bcount\b/.test(q)) set({ kind: "count" });
  else if (names && /\btitles?\b/.test(q) && /^(?:so |and |but )?(?:is|does|do|has|what'?s|what is|what about|how'?s|how is)\b(?! there| any)/.test(q) && !/\b(?:which|any|cars|ones)\b/.test(q)) set({ kind: "title", title: null, onlyTitle: false });
  else if (/\b(?:which|what|did|has|have|any|anything)\b.*\bpass(?:ed)?\b/.test(q) && !/\bwhy\b/.test(q)) set({ kind: "empty", days: null });
  else if (/\b(?:or|just|keep|should i|better to) wait(?:ing)?\b|\bbuy (?:one )?now\b|\bgood time to buy\b/.test(q)) set({ kind: "wait" });
  else if (names && /\b(?:did|has|is|was)\b.*\b(?:sell|sold|gone|taken down)\b|\bstill (?:there|for sale|available|listed|up)\b/.test(q)) set({ kind: "there" });
  else if (/\bwhy\b|\bwhat happened\b|\bwhat about\b|\bwhat'?s (?:wrong|holding|stopping|missing|left|up)\b|\bstatus\b|\btell me about\b|\bwaiting (?:for|on)\b/.test(q)) {
    if (/\bwhy\b.*\b(?:no(?:thing|ne)?|empty|zero|any)\b/.test(q) || (!names && /\bwhy\b|holding|stopping|waiting/.test(q))) set({ kind: "empty" });
    else if (names) set({ kind: more ? o.kind : "why" });
  }

  // What's asked for now is no longer ruled out by the question before, and the other way round.
  const kinds = { color: "colors", model: "models", trim: "trims", state: "states", city: "cities" } as const;
  for (const [kind, field] of Object.entries(kinds) as [keyof typeof kinds, (typeof kinds)[keyof typeof kinds]][]) {
    o[field] = o[field].filter((x) => !not.includes(`${kind}:${x}`));
    o.not = o.not.filter((t) => not.includes(t) || !o[field].some((x) => t === `${kind}:${x}`));
  }

  const used = new Set([...o.models, ...pool.filter((c) => o.models.includes(c.model)).map(makeOf), ...o.cities, ...o.states.flatMap((s) => [s, STATES[s as keyof typeof STATES] ?? ""]), ...o.colors, ...o.trims, ...o.trims.map((t) => t.replace(/-/g, "")), ...barred].flatMap((t) => t.toLowerCase().split(/[^a-z0-9]+/)));
  if (o.unconfirmed) for (const w of ["history", "histories", "lead", "leads", "include", "including", "too", "also", "well", "plus", "add", "accident", "report", "reports"]) used.add(w);
  if (spotless) for (const w of ["issue", "issues", "problem", "problems"]) used.add(w);
  if (barred.length) for (const w of ["excluded", "exclude", "leave", "leaving", "ignore", "ignoring", "remove", "hide", "non", "neither", "nor", "minus", "anywhere", "everywhere", "aren't", "isn't", "arent", "isnt", "outside", "avoid", "avoiding", "skip", "skipping", "hate", "include", "excepting", "sold", "painted", "being"]) used.add(w);
  // Figures nothing used, then words: ones side by side are said together ("San Diego").
  other.push(...(rest.match(/(?:\$\s?)?\d[\d,.]*\d?(?:\s?k)?\b(?: (?:owners?|miles|mi|mpg|seats?|doors?|hours?|hrs?|minutes?|days?|weeks?|months?|years?|yrs?))?/g) ?? []).map((t) => t.trim()).filter((t) => !other.some((x) => x.includes(t))));
  const found = raw.replace(/\S*\d\S*/g, " ").match(/[A-Za-z][A-Za-z'-]*/g) ?? [];
  const lost: string[] = [];
  let at = -2;
  found.forEach((w, k) => {
    const t = w.toLowerCase().replace(/'s$/, "").replace(/^grey$/, "gray");
    if (t.length < 2 || PLAIN.has(w.toLowerCase()) || PLAIN.has(t) || used.has(t) || used.has(t.replace(/s$/, "")) || t.split("-").every((x) => used.has(x) || PLAIN.has(x)) || other.some((x) => has(x, t))) return;
    if (at === k - 1 && lost.length) lost[lost.length - 1] += ` ${w}`;
    else lost.push(w);
    at = k;
  });
  return { query: read ? o : null, left: [...other, ...lost].slice(0, 5) };
}
export const readCarsQuestion = (question: string, pool: AskedCar[], was: CarsQuery | null = null) => readCars(question, pool, was).query;

/** "2015 Accord vs 2017 Camry", "which is better, A or B", "compare A with B": the two halves, or null. "Accord or Camry under 10k" alone asks for both, in one list. */
export function halves(question: string): [string, string] | null {
  const t = question.trim().replace(/[?.!]+$/, "");
  const m = /^(?:.*?\bcompare\b\s*)?(.+?)\s+(?:vs\.?|versus)\s+(.+)$/i.exec(t) ?? /^.*?\bcompare\b\s+(.+?)\s+(?:and|with|to|or)\s+(.+)$/i.exec(t)
    ?? /^.*?\b(?:which(?: (?:one|car))?(?: is|'s)?|what'?s|is it|should i (?:get|buy|pick|see))\b.*?\b(?:better|best|first|cheaper|get|buy|pick|see)\b[\s,:]*(.+?)\s+or\s+(.+)$/i.exec(t);
  return m ? [m[1], m[2]] : null;
}
const titled = (t: string) => t.replace(/\b[a-z]/g, (x) => x.toUpperCase());
/** "state:TX" as Texas. */
const barredWord = (t: string) => { const [k, ...v] = t.split(":"), w = v.join(":"); return k === "state" ? STATES[w as keyof typeof STATES] ?? w : k === "city" ? titled(w) : w; };
/** How a query reads back: what the answer was looked up by. */
export function meaningOf(q: CarsQuery): string | null {
  const years = q.minYear && q.maxYear ? (q.minYear === q.maxYear ? `${q.minYear}` : `${q.minYear} to ${q.maxYear}`) : q.minYear ? `${q.minYear} or newer` : q.maxYear ? `${q.maxYear} or older` : null;
  const sort: Record<Sort, string | null> = { closest: null, price: "cheapest first", miles: "fewest miles first", near: "nearest first", saving: "biggest saving first", newest: "newest first" };
  const parts = [
    q.vin ? `VIN ${q.vin}` : null, years, q.models.join(" or ") || null, q.trims.join(" or ") || null, q.colors.join(" or ") || null, q.cities.map(titled).join(" or ") || null, q.states.map((s) => STATES[s as keyof typeof STATES]).join(" or ") || null,
    q.minPrice ? (q.maxPrice ? `${usd(q.minPrice)} to ${usd(q.maxPrice)}` : `${usd(q.minPrice)} or more`) : q.maxPrice ? `up to ${usd(q.maxPrice)}` : null, q.price ? usd(q.price) : null, q.maxMiles ? `up to ${n(q.maxMiles)} miles` : null, q.within ? `within ${n(q.within)} miles of home` : null,
    q.title === "record" ? "clean title on record" : q.onlyTitle ? "held only by its title" : q.title === "open" ? "title not confirmed" : null, q.noAccidents && q.unconfirmed !== "only" ? "no accidents reported" : null, q.unconfirmed ? `${q.unconfirmed === "too" ? "and " : ""}history unconfirmed` : null, q.lowMiles ? `under ${n(HIGH_MILES)} miles` : null, q.oneOwner ? "one owner on record" : null, q.seller === "private" ? "private sellers" : q.seller === "dealer" ? "dealers" : null, q.not.length ? `not ${q.not.map(barredWord).join(" or ")}` : null,
    q.days ? `found in the last ${q.days === 1 ? "day" : `${q.days} days`}` : null, q.kind === "list" || q.kind === "why" || q.kind === "there" || q.kind === "title" ? sort[q.sort] : null,
  ].filter((t): t is string => !!t);
  return parts.length ? parts.join(", ") : null;
}

const DAY = 86_400_000;
const near = (a: number, b: number, by = 100) => Math.abs(a - b) <= by;
/** Gray and grey, "Midnight Black Metallic": the word anywhere in the color as listed. */
const colored = (c: AskedCar, want: string) => !!c.color && has(c.color.toLowerCase().replace(/\bgrey\b/g, "gray"), want);

/** "LE" isn't "XLE", and "EX" isn't "EX-L". */
const trimmed = (c: AskedCar, want: string) => { const t = (c.trim ?? "").toLowerCase(), w = want.toLowerCase(); return w.includes(" ") ? has(t, w) : t.split(/\s+/).includes(w); };

const isBarred = (c: AskedCar, t: string) => { const [k, ...v] = t.split(":"), w = v.join(":"); return k === "color" ? colored(c, w) : k === "model" ? c.model === w : k === "trim" ? trimmed(c, w) : k === "state" ? c.states.includes(w) : k === "city" ? c.cities.some((x) => x.toLowerCase() === w) : k === "year" && c.year === Number(w); };

function fits(c: AskedCar, q: CarsQuery, now: Date): boolean {
  return (!q.vin || (!!c.vin && (c.vin === q.vin || (q.vin.length < 17 && c.vin.endsWith(q.vin)))))
    && (!q.models.length || q.models.includes(c.model))
    && (q.minYear == null || (c.year != null && c.year >= q.minYear)) && (q.maxYear == null || (c.year != null && c.year <= q.maxYear))
    && (q.maxPrice == null || c.cost <= q.maxPrice) && (q.minPrice == null || c.cost >= q.minPrice)
    && (q.price == null || near(c.price, q.price) || near(c.cost, q.price))
    && (q.maxMiles == null || (c.miles != null && c.miles <= q.maxMiles)) && (q.within == null || (c.away != null && c.away <= q.within))
    && (!q.states.length || q.states.some((s) => c.states.includes(s))) && (!q.cities.length || c.cities.some((x) => q.cities.includes(x.toLowerCase())))
    && (!q.colors.length || q.colors.some((x) => colored(c, x))) && (!q.trims.length || q.trims.some((t) => trimmed(c, t))) && !q.not.some((t) => isBarred(c, t))
    && (q.title == null || (q.title === "record" ? c.title === "record" : c.title === "said" || c.title === "unknown"))
    && (!q.onlyTitle || (c.section !== "excluded" && c.holds.every((h) => TITLE_ONLY.has(holdKind(h)))))
    && (q.unconfirmed === "only" ? c.group === "unconfirmed" : !q.noAccidents || c.accidents === "none" || (q.unconfirmed === "too" && c.group === "unconfirmed")) && (!q.lowMiles || !c.high) && (!q.oneOwner || c.oneOwner)
    && (q.seller == null || (q.seller === "private") === c.private)
    && (q.days == null || now.getTime() - Date.parse(c.found) <= q.days * DAY);
}

/** What a title question comes with: its deep check is what looks for the record. */
const TITLE_ONLY = new Set(["Title not confirmed", "Waiting for its deep check"]);
const RANK: Record<Section, number> = { best: 0, look: 1, waiting: 2, investigating: 3, excluded: 4 };
const STATUS: Record<Section, string> = { best: "On Best so far", look: "Have a look", waiting: "Waiting for a better price", investigating: "Still being checked", excluded: "Ruled out" };
const last = (x: number | null) => x ?? Infinity;
/** In one of the lists the board shows, in the order it shows them (lib/searches/look-rank). */
const onBoard = (c: AskedCar) => c.section === "best" || c.section === "look" || c.section === "waiting" || c.group !== null;
/** Closest to passing first: the board's own order for the cars it lists; for the others ordinary use, a title on record, how little is left, and the saving. */
const closest = (a: AskedCar, b: AskedCar) =>
  Number(b.section === "best") - Number(a.section === "best") ||
  (onBoard(a) && onBoard(b) ? a.rank - b.rank : 0) || (a.section !== "excluded" && b.section !== "excluded" ? Number(onBoard(b)) - Number(onBoard(a)) : 0) ||
  RANK[a.section] - RANK[b.section] || Number(a.heavy) - Number(b.heavy) || Number(b.title === "record") - Number(a.title === "record") || Number(a.accidents === "reported") - Number(b.accidents === "reported")
  || a.holds.length - b.holds.length || (b.under ?? -1) - (a.under ?? -1) || a.cost - b.cost || (a.key < b.key ? -1 : 1);
const BY: Record<Sort, (a: AskedCar, b: AskedCar) => number> = {
  closest, price: (a, b) => a.cost - b.cost || closest(a, b), miles: (a, b) => (last(a.miles) === last(b.miles) ? closest(a, b) : last(a.miles) - last(b.miles)),
  near: (a, b) => (last(a.away) === last(b.away) ? closest(a, b) : last(a.away) - last(b.away)), saving: (a, b) => (b.under ?? -Infinity) === (a.under ?? -Infinity) ? closest(a, b) : (b.under ?? -Infinity) - (a.under ?? -Infinity),
  newest: (a, b) => Date.parse(b.found) - Date.parse(a.found) || closest(a, b),
};

/** In that order, with what was seen in the last day first (but never a car the board doesn't list above one it does): a car last seen a week ago may be gone, whatever it cost. */
const inOrder = (xs: AskedCar[], sort: Sort) => [...xs].sort((a, b) => (sort === "closest" && (onBoard(a) || onBoard(b)) ? closest(a, b) : 0) || (a.section === "best" || b.section === "best" ? 0 : Number(a.stale) - Number(b.stale)) || BY[sort](a, b));

const stop = (t: string) => `${t.replace(/[.\s]+$/, "")}.`;
/** "A clean title isn't on record" after a colon. A name or a code keeps its capital. */
const inside = (t: string) => (/^(?:[A-Z][a-z]|A )/.test(t) && !/^(?:NHTSA|Carfax|AutoCheck|VinVerdict|Craigslist|Facebook|Cars\.com)/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
/** A price so far under the others is a question, not a deal, until its title is known. */
const LOW = 0.15;
const tooLow = (c: AskedCar) => c.section !== "best" && c.title !== "record" && c.under != null && c.under >= LOW;
/** One reason of a kind: "price is low and its title isn't on record" and "title not confirmed" are the same news. */
const distinct = (xs: string[]) => xs.filter((t, k) => xs.findIndex((o) => holdKind(o) === holdKind(t)) === k);
/** The reason itself, without the advice some carry after it: the row has its own next step. */
const short = (t: string) => t.replace(/(?:: |\. (?=[A-Z]))[\s\S]*$/, "");
const rowOf = (c: AskedCar): CarsRow => ({
  key: c.key, name: c.name, money: c.money, facts: c.facts, url: c.url, site: c.site, report: c.report, free: c.section === "excluded" ? null : c.free,
  status: c.group ? GROUP_NAME[c.group] : STATUS[c.section], why: c.section === "best" ? "It passed every check." : distinct(c.holds).slice(0, 2).map((t) => stop(short(t))).join(" "), next: c.section === "excluded" || c.section === "best" ? null : stop(c.next),
});

/** What's true of the cars listed, before any of them is named: how many passed, or that none has. */
function standing(xs: AskedCar[]): string {
  const best = xs.filter((c) => c.section === "best").length;
  if (best) return best === xs.length ? "All of them passed every check." : `${best === 1 ? "One has" : `${n(best)} have`} passed every check.`;
  return xs.length === 1 ? "It hasn't passed every check yet." : "None of them has passed every check yet.";
}

/** Two cars side by side, in the only words the figures allow. */
function versus([a, b]: AskedCar[]): string {
  const [low, high] = a.cost <= b.cost ? [a, b] : [b, a];
  const same = a.name === b.name;
  const call = (c: AskedCar) => (same ? `the one at ${c.money}` : `the ${c.name}`);
  const parts = [a.cost === b.cost ? "They cost the same" : `${call(low).replace(/^t/, "T")} costs ${usd(high.cost - low.cost)} less`];
  if (a.miles != null && b.miles != null && a.miles !== b.miles) {
    const [few, many] = a.miles < b.miles ? [a, b] : [b, a];
    parts.push(`${few === low ? "it also has" : `${call(few)} has`} ${n(many.miles! - few.miles!)} fewer miles`);
  }
  return `${parts.join(few2(parts))}.`;
}
const few2 = (parts: string[]) => (parts[1]?.startsWith("it also") ? ", and " : ", but ");

/** Which of two: each half's closest car, side by side. Null when either half finds nothing or says nothing. */
export function compareCars(question: string, pool: AskedCar[], now: Date): { answer: CarsAnswer; left: string[] } | null {
  const two = halves(question);
  const parts = two?.map((t) => readCars(t, pool));
  const read = parts?.map((p) => p.query);
  // Each half has to name a car by itself: "private or dealer" and "black or white" don't.
  const named = (q: CarsQuery | null) => !!q && (q.models.length > 0 || q.minYear != null || q.vin != null || q.price != null);
  if (!parts || !read || !named(read[0]) || !named(read[1])) return null;
  const left = [...new Set(parts.flatMap((p) => p.left))];
  // "2015 or 2016 Accord": the model is said once.
  const [a, b] = read as [CarsQuery, CarsQuery];
  if (!a.models.length) a.models = b.models;
  if (!b.models.length) b.models = a.models;
  const first = inOrder(pool.filter((c) => fits(c, a, now) && (c.section !== "excluded" || a.vin != null)), a.sort)[0];
  const second = inOrder(pool.filter((c) => fits(c, b, now) && c.key !== first?.key && (c.section !== "excluded" || b.vin != null)), b.sort)[0];
  if (!first || !second) return { left, answer: { text: `No car found so far that isn't ruled out matches "${two![first ? 1 : 0].trim()}", so there's nothing to compare it with.`, meaning: null, rows: [first ?? second].filter((c) => !!c).map(rowOf), more: 0, points: [] } };
  const said = (q: CarsQuery) => `${meaningOf({ ...q, kind: "list" })}${q.sort === "closest" ? ", closest to passing" : ""}`;
  return { left, answer: { text: `${versus([first, second])} ${standing([first, second])}`, meaning: `one car of each: ${said(a)}; and ${said(b)}`, rows: [first, second].map(rowOf), more: 0, points: [] } };
}

/** The answer: one or two sentences, then up to five cars, each with what holds it and what comes next. */
export function answerCars(q: CarsQuery, pool: AskedCar[], now: Date): CarsAnswer {
  const meaning = meaningOf(q);
  const loosely = pool.filter((c) => fits(c, q, now));
  // "The $9,689 one": that very price when a car has it, else the ones about there.
  const exactly = q.price == null ? [] : loosely.filter((c) => near(c.price, q.price!, 0) || near(c.cost, q.price!, 0));
  const all = exactly.length ? exactly : loosely;
  const live = all.filter((c) => c.section !== "excluded");
  // Many ads give no color: "not black" can't be known for those.
  const blank = q.not.some((t) => t.startsWith("color:")) ? live.filter((c) => !c.color).length : 0;
  const noColor = blank ? ` ${n(blank)} of them ${blank === 1 ? "doesn't" : "don't"} state a color.` : "";
  const out = all.length - live.length;
  const none = (text: string, points: string[] = []): CarsAnswer => ({ text, meaning, rows: [], more: 0, points });
  if (!pool.length) return none("No cars have been found yet. The next search fills this in.");

  if (q.kind === "count") {
    if (!all.length) return none("None of the cars found so far match that.");
    const by = (s: Section) => live.filter((c) => c.section === s).length;
    return none(`${carsOf(all.length)} found${meaning ? " that match" : " so far"}: ${n(live.length)} still in the running and ${n(out)} ruled out. ${by("best") ? `${n(by("best"))} passed every check.` : "None has passed every check yet."}${noColor}`, (["best", "look", "waiting", "investigating"] as const).filter((s) => by(s)).map((s) => `${STATUS[s]}: ${n(by(s))}`).concat((Object.keys(GROUP_NAME) as Group[]).map((g) => [g, live.filter((c) => c.group === g).length] as const).filter(([, k]) => k).map(([g, k]) => `${GROUP_NAME[g]}: ${n(k)} of those being checked`)));
  }
  if (q.kind === "empty" || q.kind === "wait") {
    const best = live.filter((c) => c.section === "best");
    const why = new Map<string, number>();
    for (const c of live) if (c.section !== "best" && c.holds[0]) { const k = holdKind(c.holds[0]); why.set(k, (why.get(k) ?? 0) + 1); }
    const top = [...why].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, k]) => `${t}: ${carsOf(k)}`);
    const first = inOrder(live, "closest").filter((c) => c.section !== "best");
    if (q.kind === "wait" && best.length) return { text: `Look at the ${best.length === 1 ? "one" : n(best.length)} on Best so far now: ${best.length === 1 ? "it" : "each"} passed every check, and a good price goes fast. See it and have it inspected before you pay.`, meaning, rows: inOrder(best, "closest").slice(0, 3).map(rowOf), more: 0, points: [] };
    return {
      text: `${q.kind === "wait" ? "Wait, for now. " : ""}${best.length ? `${carsOf(best.length)} passed every check.` : `Nothing has passed every check yet, out of ${carsOf(live.length)} still in the running.`}${top.length ? " This is what holds the others." : ""}${first.length ? ` The closest ${first.length === 1 ? "one is" : "ones are"} below.` : ""}`,
      meaning, rows: first.slice(0, 3).map(rowOf), more: 0, points: top,
    };
  }

  if (!all.length && q.noAccidents) {
    const open = pool.filter((c) => c.group === "unconfirmed" && fits(c, { ...q, noAccidents: false }, now)).length;
    const any = pool.some((c) => c.accidents === "none" && c.section !== "excluded");
    return none(`${any ? "No car that matches the rest has" : "No car found so far has"} a dated report that says no accidents were reported.${open ? ` ${carsOf(open)} at a fair price or with too few cars to compare ${open === 1 ? "has" : "have"} an unconfirmed history: ask "Show unconfirmed leads too" to see ${open === 1 ? "it" : "them"}.` : ""}`);
  }
  if (!all.length) {
    // Say which part of the question left nothing, so the next one can be better.
    const loose = (["cities", "states", "minYear", "maxPrice", "minPrice", "maxMiles", "within", "colors", "days", "trims", "not", "noAccidents", "oneOwner", "onlyTitle", "title", "seller"] as const).filter((k) => { const v = q[k]; return Array.isArray(v) ? v.length > 0 : !!v; }).map((k) => ({ k, left: pool.filter((c) => c.section !== "excluded" && fits(c, { ...q, [k]: NO_QUERY[k], ...(k === "minYear" ? { maxYear: null } : {}) }, now)).length })).sort((a, b) => b.left - a.left)[0];
    const word = { cities: "the place", states: "the place", minYear: "the year", maxPrice: "the price limit", minPrice: "the lowest price", maxMiles: "the miles limit", within: "the distance", colors: "the color", days: "when it was found", trims: "the version", not: "what it mustn't be", noAccidents: "asking for no accidents on record", oneOwner: "asking for one owner on record", onlyTitle: "asking for the title alone", title: "asking about the title", seller: "the kind of seller" };
    return none(`None of the ${carsOf(pool.length)} found so far match that.${loose?.left ? ` Without ${word[loose.k]} there ${loose.left === 1 ? "is one" : `are ${n(loose.left)}`} to look at.` : ""}`);
  }

  if (q.noAccidents && q.kind === "list" && q.unconfirmed === null && live.length) {
    // Verified and pending are told apart before any car is named.
    const verified = live.filter((c) => c.section === "best" || c.section === "look").length;
    const rest = live.length - verified;
    const xs = inOrder(live, q.sort);
    return {
      text: `${verified ? `${carsOf(verified)} with no accidents reported ${verified === 1 ? "is" : "are"} on Best so far or Have a look.` : "None is verified yet."}${rest ? ` ${verified ? `${n(rest)} more ${rest === 1 ? "has" : "have"}` : `${carsOf(rest)} ${rest === 1 ? "has" : "have"}`} a report with no accidents and still ${rest === 1 ? "needs" : "need"} something else: it's said on each.` : ""}${out ? ` ${n(out)} ${out === 1 ? "is" : "are"} ruled out for other reasons.` : ""}${noColor}`,
      meaning, rows: xs.slice(0, SHOWN).map(rowOf), more: Math.max(0, xs.length - SHOWN), points: [],
    };
  }

  if (q.kind === "why" || q.kind === "there" || q.kind === "title") {
    // "Why isn't the cheapest one a pick?" is about that one car.
    const xs = q.sort === "closest" ? inOrder(all, "closest") : inOrder(live.length ? live : all, q.sort).slice(0, 1);
    if (xs.length === 1) {
      const c = xs[0];
      const said = { record: "is clean on record", said: "is only called clean by the seller: no record shows it yet", bad: "is a problem", unknown: "isn't known yet: no record of it was found" }[c.title];
      const text = q.kind === "title" ? `The title of the ${c.name} ${said}.${c.section === "excluded" ? ` The car is ruled out: ${stop(inside(c.holds[0]))}` : c.title === "record" ? " See the paper title before you pay." : " NICB VINCheck is free, and ask for a photo of the title before you pay anything."}`
        : q.kind === "there" ? `${c.stale ? `The ${c.name} wasn't seen in the last day, so it may have sold. Open its listing to check.` : `The ${c.name} was still listed in the last day, at ${c.money}.`}${c.section === "excluded" ? ` It's ruled out: ${stop(inside(short(c.holds[0])))}` : ""}`
        : c.section === "best" ? `The ${c.name} is on Best so far: it passed every check.`
        : c.section === "excluded" ? `The ${c.name} is ruled out: ${stop(inside(c.holds[0]))}`
        : `The ${c.name} isn't on Best so far because of this: ${stop(inside(c.holds[0]))}${tooLow(c) ? ` It asks ${Math.round(c.under! * 100)}% under a typical price, so check its title before anything else.` : ""}`;
      return { text, meaning, rows: [rowOf(c)], more: 0, points: distinct(c.holds).slice(1, 5).map(stop) };
    }
    const gone = xs.filter((c) => c.stale).length;
    const clean = xs.filter((c) => c.title === "record").length;
    return { text: `${carsOf(xs.length)} match, ${q.kind === "title" ? `and ${clean ? n(clean) : "none"} of them ${clean === 1 ? "has" : clean ? "have" : "has"} a clean title on record. Here is what holds each one.` : "so here is what holds each one."}${q.kind === "there" && gone ? ` ${gone === xs.length ? "None of them was" : gone === 1 ? "One wasn't" : `${n(gone)} weren't`} seen in the last day, so ${gone === 1 ? "it" : "they"} may have sold.` : ""} Add the price, the city or the VIN to ask about one.`, meaning, rows: xs.slice(0, SHOWN).map(rowOf), more: Math.max(0, xs.length - SHOWN), points: [] };
  }

  if (!live.length) return { text: `${all.length === 1 ? "The only match is" : `All ${n(all.length)} matches are`} ruled out.`, meaning, rows: inOrder(all, q.sort).slice(0, SHOWN).map(rowOf), more: Math.max(0, all.length - SHOWN), points: [] };
  const xs = inOrder(live, q.sort);
  const old = xs.filter((x) => x.stale && x.section !== "best").length;
  const c = xs[0];
  const some = old > 0 && old < xs.length;
  // A nearer or cheaper one may be among those: never called the nearest or cheapest of all.
  const the = (t: string) => (some ? `Of the ones seen in the last day, the ${t}` : `The ${t}`);
  const what: Record<Sort, string> = {
    closest: c.section === "best" ? `Start with the ${c.name} at ${c.money}: it passed every check.`
      : c.section === "look" ? `Start with the ${c.name} at ${c.money}: no accidents reported and a clean title on record.`
      : c.group === "unconfirmed" ? `The first to check is the ${c.name} at ${c.money}. Its history is unconfirmed, so that comes before anything else.` : `The closest to passing is the ${c.name} at ${c.money}.`,
    price: `${the("cheapest")} is the ${c.name} at ${c.money}.`,
    miles: c.miles == null ? "None of them states its miles." : `${the("one with the fewest miles")} is the ${c.name}: ${n(c.miles)} miles, at ${c.money}.`,
    near: c.away == null ? "How far they are from home isn't known." : `${the("nearest")} is the ${c.name} at ${c.money}, ${aboutMiles(c.away)} away.`,
    saving: c.under == null || c.under <= 0 ? "None of them asks less than a typical price." : `${the("furthest under a typical price")} is the ${c.name} at ${c.money}, ${Math.round(c.under * 100)}% under.`,
    newest: `The newest find is the ${c.name} at ${c.money}.`,
  };
  const care = tooLow(c) ? " A price that low can mean a salvage title, so check the title first." : !c.vin ? " Its listing gives no VIN, so nothing about it can be checked yet: ask for that first." : "";
  return {
    text: `${meaningOf({ ...q, sort: "closest" }) == null ? `${carsOf(xs.length)} ${xs.length === 1 ? "is" : "are"} still in the running.` : xs.length === 1 ? "One car matches." : `${carsOf(xs.length)} match${out ? `, and ${n(out)} more ${out === 1 ? "is" : "are"} ruled out` : ""}.`} ${what[q.sort]}${care} ${c.section === "best" ? "" : standing(xs)}${some ? ` The ${old === 1 ? "one" : n(old)} not seen in the last day ${old === 1 ? "comes" : "come"} last.` : ""}${noColor}`.replace(/\s+/g, " ").trim(),
    meaning, rows: xs.slice(0, SHOWN).map(rowOf), more: Math.max(0, xs.length - SHOWN), points: [],
  };
}

/** One reason in the words of a count: figures and names in it would make every car its own reason. */
export function holdKind(t: string): string {
  if (/not confirmed since|last read|not this price/i.test(t)) return "Not seen again lately";
  if (/title/i.test(t) && !/^a dealer lists/i.test(t)) return "Title not confirmed";
  if (/deep[- ]check/i.test(t)) return "Waiting for its deep check";
  if (/\bfee/i.test(t)) return "The dealer's fee isn't stated";
  if (/\bVIN\b/.test(t)) return "Its VIN isn't confirmed";
  if (/accident/i.test(t)) return "Accident history not confirmed";
  if (/more than|overpriced|asks|price/i.test(t)) return "Its price";
  if (/miles/i.test(t)) return "Its miles";
  return "Something in its records needs a look";
}

/** Questions to start from: only ones the cars found can answer. */
export function carsStarters(pool: Pick<AskedCar, "section" | "model" | "state">[]): string[] {
  const live = pool.filter((c) => c.section !== "excluded");
  if (!live.length) return [];
  const count = new Map<string, number>();
  for (const c of live) count.set(c.model, (count.get(c.model) ?? 0) + 1);
  const model = [...count].sort((a, b) => b[1] - a[1])[0][0];
  return [
    "Which car should I look at first?",
    live.some((c) => c.section === "best") ? null : "Why has nothing passed yet?",
    "Which lower-mileage cars have no reported accidents?",
    model ? `Cheapest ${model}` : null,
  ].filter((t): t is string => !!t);
}

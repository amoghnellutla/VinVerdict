import { MAKE_ALIASES, MODEL_NEEDS_MAKE, MODELS } from "./parse";
import { isVinFormat, vinCheckDigit, vinModelYears } from "@/lib/vin";

/**
 * Which car a pasted page is about, when it names several (Marion Subaru, 2026-12-26). A Subaru dealer's menu lists
 * "2026 Crosstrek … 2026 Outback" above its used 2013 Toyota Camry Hybrid. Reading the first car named made the Camry a
 * "2026 Subaru Outback", and VinVerdict then warned that its (right) VIN belonged to another car.
 *
 * Every "year + model" on the page is a candidate, and each is judged by what belongs to it, not by which comes first:
 * the VIN right after it, the odometer right after it, the page's own address, the price, being named again. The menu's
 * cars are left out only when one car clearly wins. Otherwise nothing is left out, and the reader says "not sure".
 *
 * What the VIN decodes to is never used here: an ad whose own heading disagrees with its VIN must still show as a
 * mismatch. The one thing taken from it is its model-year letter, and only to say "not sure": when the car named before
 * the VIN isn't of that year and another car on the page is, neither is picked.
 *
 * Widened on 2026-12-26 after 14 page layouts written before it was read (lib/audit/hard-pages): facts in a table, the year
 * after the name, another car's card with its own price and miles above this one ("Compare with", a trade-in example),
 * two cars each with a VIN. Pure.
 */

export type Named = { year: number; make: string | null; model: string | null };
type Mention = Named & { at: number; end: number };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const esc = (s: string) => s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[- ]/g, "[- ]?");
export const sameCar = (a: Named, b: Named) => a.year === b.year && (a.model && b.model ? squash(a.model) === squash(b.model) : a.make === b.make);

/**
 * Makes with no model list here. Named after a year they're still a car for sale ("2014 MINI Cooper S" under a Subaru
 * dealer's "2026 Outback"): without them the menu's car was the only one the page seemed to name.
 */
const UNLISTED = ["Mini", "Ram", "Scion", "Pontiac", "Saturn", "Mercury", "Oldsmobile", "Saab", "Suzuki", "Isuzu", "Hummer", "Smart", "Polestar", "Lucid", "Bentley", "Aston Martin", "Ferrari", "Lamborghini", "Lotus", "McLaren", "Rolls-Royce", "VinFast", "Plymouth"];
export const unlistedMake = (c: Named | null | undefined) => !!c?.make && UNLISTED.includes(c.make);

let re: { any: RegExp; after: RegExp; table: RegExp; makeOf: Map<string, string>; modelOf: Map<string, { make: string; model: string }> } | null = null;
/** Built once, on first use (parse.ts and this file import each other). */
function patterns() {
  if (re) return re;
  const makeOf = new Map<string, string>([...Object.keys(MODELS).map((m) => [squash(m), m] as const), ...Object.entries(MAKE_ALIASES).map(([a, m]) => [squash(a), m] as const), ...UNLISTED.map((m) => [squash(m), m] as const)]);
  const modelOf = new Map<string, { make: string; model: string }>();
  // A model on its own ("2026 Outback") only for names that can't be an ordinary word, as in the reader.
  for (const [make, models] of Object.entries(MODELS)) if (!MODEL_NEEDS_MAKE.has(make)) for (const model of models) if (model.length >= 3 && !modelOf.has(squash(model))) modelOf.set(squash(model), { make, model });
  const byLength = (x: string[]) => x.sort((a, b) => b.length - a.length).map(esc).join("|");
  const makes = byLength([...Object.keys(MODELS), ...Object.keys(MAKE_ALIASES), ...UNLISTED]);
  const alone = byLength([...modelOf.values()].map((x) => x.model));
  re = { any: new RegExp(String.raw`(?<![\d$,.])\b(19[89]\d|20[0-4]\d)\s+(?:(?:used|new|certified|cpo|pre-owned|all-new)\s+)?(?:(${makes})\b(?:\s+([a-z0-9][^\n]{0,30}))?|(${alone})\b)`, "gi"),
    // "Toyota Prius 2015": the year after the name, when it isn't the next car's.
    after: new RegExp(String.raw`\b(${makes})\s+([a-z0-9][^\n\d$|:]{0,24}?[a-z0-9]?)\s+(19[89]\d|20[0-4]\d)\b(?!\s+(?:${makes}|${alone})\b)`, "gi"),
    // A facts table: "Year 2018 / Make Mazda / Model CX-5", "Year: 2018 Make: Toyota Model: Camry".
    table: new RegExp(String.raw`\byear\b[\s:|]*(19[89]\d|20[0-4]\d)[\s,|]+make\b[\s:|]*(${makes})[\s,|]+model\b[\s:|]*([a-z0-9][^\n]{0,30})`, "gi"),
    makeOf, modelOf };
  return re;
}

/** Every "2013 Toyota Camry" or "2026 Outback" in the text, in order. */
export function carsNamed(text: string): Mention[] {
  const { any, after, table, makeOf, modelOf } = patterns();
  const modelIn = (make: string | null, words: string) => (make ? [...(MODELS[make] ?? [])].sort((a, b) => b.length - a.length).find((x) => squash(words).startsWith(squash(x))) ?? null : null);
  const max = new Date().getFullYear() + 1;
  const out: Mention[] = [];
  any.lastIndex = 0;
  for (let m = any.exec(text); m; m = any.exec(text)) {
    const year = Number(m[1]);
    let make: string | null = null;
    let model: string | null = null;
    let end = m.index + m[0].length;
    if (m[2]) {
      make = makeOf.get(squash(m[2])) ?? null;
      const rest = m[3] ?? "";
      model = modelIn(make, rest);
      // The words after the model may name the next car: go on reading right after this one.
      const used = model ? new RegExp(`^${esc(model)}`, "i").exec(rest)?.[0].length ?? 0 : 0;
      end -= rest.length - used;
    } else if (m[4]) {
      const x = modelOf.get(squash(m[4]));
      make = x?.make ?? null;
      model = x?.model ?? null;
    }
    any.lastIndex = Math.max(end, m.index + 4);
    if (year <= max && make) out.push({ year, make, model, at: m.index, end });
  }
  const add = (year: number, make: string | null, words: string, at: number, end: number) => {
    const model = modelIn(make, words);
    if (make && model && year <= max && !out.some((o) => o.at < end && o.end > at)) out.push({ year, make, model, at, end });
  };
  for (const m of text.matchAll(table)) add(Number(m[1]), makeOf.get(squash(m[2])) ?? null, m[3], m.index, m.index + m[0].length);
  for (const m of text.matchAll(after)) add(Number(m[3]), makeOf.get(squash(m[1])) ?? null, m[2], m.index, m.index + m[0].length);
  return out.sort((a, b) => a.at - b.at);
}

const ODOMETER = /\b\d{1,3}(?:,\d{3})+\s*(?:mi\b|miles\b)|\b\d{4,6}\s*(?:mi\b|miles\b)|\b(?:odometer|mileage|miles)\s*:?\s*\d{1,3},?\d{3}\b/gi;
/** Not a lease or finance offer ("$299/mo", "from $34,995"): those belong to the new cars a menu advertises. */
const PRICE = /(?<!\b(?:msrp|from|starting at|low as|lease|save|off)\s*:?\s*)\$\s?\d{1,3}(?:,\d{3})+(?!\s*(?:\/\s*mo|per month|a month|off\b))/gi;
/** What a menu's car may carry after its name, so it goes with it. */
const PROMO = /^[^\n$]{0,40}\b(?:msrp|from|starting at|low as|lease)\b[^\n$]{0,15}\$\s?[\d,]+(?:\s*\/\s*mo\w*)?/i;
const VIN = /\b[A-HJ-NPR-Z0-9]{17}\b/gi;
const isUrlPart = (text: string, at: number) => /https?:\/\/\S*$/i.test(text.slice(Math.max(0, at - 300), at));
const places = (r: RegExp, text: string) => [...text.matchAll(r)].filter((m) => !isUrlPart(text, m.index)).map((m) => ({ at: m.index, said: m[0].toUpperCase() }));

const bare = ({ year, make, model }: Named): Named => ({ year, make, model });
const okVin = (v: string) => vinCheckDigit(v) === v[8];

/** Words right before an example or a trade: "What's your trade worth? Example: 2014 Honda Civic, 85,000 miles". Not "for sale or trade". */
const TRADE = /(?:\bexamples?|\be\.g\.|\btrade(?:-in)? (?:worth|value)|\btrad(?:e|ed|ing)(?:-in)? (?:in )?(?:for|my|your|in)(?: an?)?)[\s:,.?]*$/i;
/** What a site prints right before other cars: a compare block, a strip of cars seen or for sale too. */
const ASIDE = /(?:\brecently viewed(?: vehicles| cars)?|\bcompare(?: with| to| the)?(?: similar)?|\bsimilar (?:vehicles|cars|listings)|\bmore from this (?:seller|dealer)|\byou (?:may|might) also like)[\s:,.?]*$/i;
const lead = (text: string, m: Mention) => text.slice(Math.max(0, m.at - 60), m.at);

/** The page without its trade-in examples ("Example: 2014 Honda Civic, 85,000 miles"): their miles are nobody's odometer. */
function withoutExamples(text: string): string {
  let out = "";
  let at = 0;
  for (const m of carsNamed(text)) {
    if (!TRADE.test(lead(text, m))) continue;
    const miles = /^[^\n$]{0,30}?\b\d{1,3},?\d{3}\s*(?:mi\b|miles\b)/i.exec(text.slice(m.end))?.[0].length ?? 0;
    out += text.slice(at, Math.max(at, m.at));
    at = Math.max(at, m.end + miles);
  }
  return out + text.slice(at);
}

export type Subject = {
  /** The car the page is about, when one clearly is. */
  car: Named | null;
  /** The only car the page names. */
  only: Named | null;
  /** The page with the other cars named above it left out (the same page when none clearly is). */
  text: string;
  /** Other cars the page names, each once: only when it isn't clear which one is for sale. */
  unclear: Named[];
  /** Two or more of those cars have a VIN of their own: no VIN is "the" VIN. */
  vinUnclear?: true;
  /** The VIN's model years, when they're another named car's than the one printed before it. */
  yearUnclear?: number[];
  /** Every car named is a menu's, all newer than the VIN: the page never says which car it is. */
  menuOnly?: true;
};

/** Without a menu's offers ("2026 Honda Accord from $29,390"): never the asking price, whichever car is for sale. */
function withoutOffers(text: string, named: Mention[]): string {
  let out = "";
  let at = 0;
  for (const m of named) {
    const offer = PROMO.exec(text.slice(m.end, m.end + 90))?.[0].length ?? 0;
    if (!offer) continue;
    out += text.slice(at, Math.max(at, m.end));
    at = m.end + offer;
  }
  return out + text.slice(at);
}

export function pageSubject(page: string): Subject {
  const text = withoutExamples(page);
  const named = carsNamed(text);
  const cars: Mention[] = [];
  for (const m of named) if (!cars.some((c) => sameCar(c, m))) cars.push(m);
  if (cars.length < 2) return { car: null, only: cars[0] ? bare(cars[0]) : null, text, unclear: [] };

  const score = new Map(cars.map((c) => [c, 0]));
  const add = (m: Named | undefined, n: number) => {
    const c = m && cars.find((x) => sameCar(x, m));
    if (c) score.set(c, score.get(c)! + n);
  };
  const before = (at: number) => (at < 0 ? undefined : named.filter((m) => m.at < at).at(-1));
  const vins = places(VIN, text).filter((v) => /\d/.test(v.said) && /[A-Z]/.test(v.said) && isVinFormat(v.said));
  const odometers = places(ODOMETER, text);
  const prices = places(PRICE, text);
  // The same VIN the reader takes: the first that passes its check digit, else the first.
  const vin = vins.find((v) => okVin(v.said))?.said ?? vins[0]?.said;
  // Where a VIN is first printed after a car's name (a page can open with its bare VIN).
  const placeOf = (said: string | undefined) => vins.find((v) => v.said === said && before(v.at))?.at ?? -1;
  const ownerOf = (said: string | undefined) => before(placeOf(said));
  const good = [...new Set(vins.filter((v) => okVin(v.said)).map((v) => v.said))];
  const owners = good.map(ownerOf).filter((m): m is Mention => !!m);
  // Two cars, each with its own VIN: the VIN printed first says nothing about which one is for sale.
  // Unless the first has a page's worth of words of its own and each other one is just a card (a car's page whose "other
  // cars" heading was lost). The last on the page never counts as long: the site's footer follows it.
  /** What's printed between a car's name and the next car's: its own price, miles and VIN. */
  const until = (m: Mention) => named.find((x) => x.at > m.at)?.at ?? text.length;
  const room = (m: Mention) => until(m) - m.at;
  const others = owners.filter((m) => !sameCar(m, owners[0]));
  const several = others.length > 0 && !(owners[0].at < others[0].at && room(owners[0]) >= 500 && others.every((m) => room(m) <= 250));
  const byVin = several ? undefined : ownerOf(vin);
  const has = (at: { at: number }[], m: Mention) => at.some((x) => x.at > m.at && x.at < until(m));
  // Its odometer: the first on the page, unless the VIN's own car has one (a card above can print another car's). One
  // printed only after the VIN, under another car's name, is that car's.
  const firstOdo = odometers[0]?.at ?? -1;
  const byMiles = byVin && (has(odometers, byVin) || firstOdo > placeOf(vin)) ? byVin : before(firstOdo);
  // The VIN on the page is this car's: the car named last before it owns it. Then the odometer, then the price.
  add(byVin, 5);
  if (!several) {
    add(byMiles, 2);
    add(byVin && has(prices, byVin) ? byVin : before(prices[0]?.at ?? -1), 1);
  }
  // The page's own address ("…/2013-Toyota-Camry-Hybrid-marion-il-…").
  const url = /https?:\/\/[^\s<>"')]+/i.exec(text)?.[0];
  const slug = url ? url.replace(/^https?:\/\/[^/]+/i, "").replace(/[-_/+]|%20/g, " ") : "";
  add(carsNamed(slug)[0], 3);
  // Named again further on (the dealer's notes repeat the car; a menu names each once).
  for (const c of cars) if (named.filter((m) => sameCar(m, c)).length > 1) add(c, several ? 3 : 1);
  // Printed as an example or among other cars ("Compare with", "Recently viewed"), and every card right after one.
  const aside = new Set<Mention>();
  for (const [k, m] of named.entries()) {
    const prev = named[k - 1];
    const between = prev ? text.slice(prev.end, m.at).trimEnd() : "";
    const next = prev && aside.has(prev) && between.length <= 90 && /(?:\$\s?[\d,]+|\d(?:\s*(?:mi|miles)\b\.?)|\b[A-HJ-NPR-Z0-9]{17})$/i.test(between);
    if (ASIDE.test(lead(text, m)) || next) aside.add(m);
  }
  for (const c of cars) if (named.filter((m) => sameCar(m, c)).every((m) => aside.has(m))) add(c, -4);

  const [first, second] = [...cars].sort((a, b) => score.get(b)! - score.get(a)! || a.at - b.at);
  const [top, next] = [score.get(first)!, score.get(second)!];
  // The VIN after one car and the miles after another ("… 100,000 miles. I traded my 2010 Civic for it. VIN …"): not clear.
  const split = !!byVin && !!byMiles && !sameCar(byVin, byMiles);
  // The VIN's year letter is another named car's and not this one's (the VIN printed above the name, under a menu).
  const years = vin && okVin(vin) ? vinModelYears(vin) : [];
  const elsewhere = !!byVin && years.length > 0 && !years.includes(first.year) && cars.some((c) => c !== first && years.includes(c.year));
  // Only a menu's new cars, each named once with nothing of its own, and the VIN of an older one: the car isn't named.
  const newest = Math.max(...years.filter((y) => y <= Math.max(...cars.map((c) => c.year))));
  const menuOnly = years.length > 0 && named.length === cars.length && cars.every((c) => c.year > newest && cars[0].year - c.year <= 1 && c.year - cars[0].year <= 1) && named.slice(0, -1).every((m) => !has(odometers, m));
  // With no VIN to say which: another car with its own price and miles is as much for sale ("selling both my cars").
  const rival = !byVin && !carsNamed(slug)[0] && named.some((m) => !sameCar(m, first) && !aside.has(m) && has(odometers, m) && has(prices, m));
  if (rival || menuOnly || top < 3 || top - next < 2 || split || elsewhere) return { car: null, only: null, text: withoutOffers(text, named), unclear: cars.map(bare), ...(several ? { vinUnclear: true as const } : {}), ...(elsewhere || menuOnly ? { yearUnclear: years } : {}), ...(menuOnly ? { menuOnly: true as const } : {}) };

  // Leave out the other cars named above it (or between its title and its heading), one by one with their own offer.
  // One followed by a VIN or an odometer before this car's name comes again has facts of its own: it isn't a menu link.
  const facts = [...vins, ...odometers].map((x) => x.at);
  const menu = (m: Mention) => {
    const back = named.find((x) => x.at > m.at && sameCar(x, first))?.at;
    return back != null && !facts.some((f) => f > m.at && f < back);
  };
  // This car's own heading: the last time it's named before its VIN, or its first name with an odometer after it.
  const heading = byVin && sameCar(byVin, first) ? byVin : named.find((m) => sameCar(m, first) && has(odometers, m));
  const own = heading && has(odometers, heading) ? heading.at : -1;
  /** Another car's card above that heading: where its own price, miles and VIN end, or null when it isn't one. */
  const card = (m: Mention): number | null => {
    if (m.at > own) return null;
    const mine = [...vins, ...odometers, ...prices].filter((x) => x.at > m.at && x.at < Math.min(until(m), m.end + 160));
    const last = mine.sort((a, b) => b.at - a.at)[0];
    return last ? last.at + last.said.length : null;
  };
  let out = "";
  let at = 0;
  for (const m of named) {
    if (sameCar(m, first)) continue;
    const priced = menu(m) ? null : card(m);
    if (priced == null && !menu(m)) continue;
    // On its own line the whole line goes ("2026 Crosstrek Wilderness"); in joined text only its name does.
    const lineStart = text.lastIndexOf("\n", m.at) + 1;
    const lineEnd = text.indexOf("\n", m.end) < 0 ? text.length : text.indexOf("\n", m.end);
    const line = lineEnd - lineStart <= 80 && !named.some((x) => sameCar(x, first) && x.at >= lineStart && x.at < lineEnd);
    const from = line ? lineStart : m.at;
    const to = Math.max(line ? lineEnd : m.end, priced ?? 0);
    out += text.slice(at, Math.max(at, from));
    at = Math.max(at, to, m.end + (PROMO.exec(text.slice(m.end, m.end + 90))?.[0].length ?? 0));
  }
  return { car: bare(first), only: null, text: out + text.slice(at), unclear: [] };
}

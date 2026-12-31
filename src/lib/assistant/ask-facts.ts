/**
 * What a question is answered from: the verdict's evidence pack (lib/verdict/evidence) plus what the page shows and the
 * pack leaves out (the out-the-door total, the yearly cost, owner complaints by part, each recall, the inspection list,
 * who sells it), and a list of what nobody knows yet. Every fact keeps its trust. Pure.
 */

import { factsForQuestion, type PageContext } from "./answers";
import { areaName, milesView } from "./direct";
import { cutText } from "@/lib/text-cut";
import { fitCheck } from "@/lib/rules/rules";
import type { Fact } from "@/lib/verdict/evidence";

const $ = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const num = (n: number) => n.toLocaleString("en-US");
/** Said again below, in more detail, from the same source. */
const REPLACED = new Set(["miles", "breaks", "recalls"]);
const MAX = 60;

export function askFacts(c: PageContext, question: string): Fact[] {
  const out: Fact[] = [];
  const add = (id: string, trust: Fact["trust"], topic: Fact["topic"], source: string, text: string, weight: Fact["weight"] = "info") => out.push({ id, trust, topic, source, text: cutText(text, 430), weight, href: null });

  add("car", "ad", "car", "The ad", `${c.car}${c.mileage.age ? `, about ${c.mileage.age} year${c.mileage.age === 1 ? "" : "s"} old` : ""}${c.mileage.miles ? `, ${num(c.mileage.miles)} miles` : ""}.`);
  if (!c.facts?.some((f) => f.id === "miles:per-year")) {
    const m = milesView(c);
    if (m) add("miles:per-year", "computed", "car", "FHWA average", `About ${num(m.per)} miles a year (the US average is about 13,500).`);
  }
  if (c.otd) add("cost:out-the-door", "computed", "costs", "The costs section", `Out the door in ${c.otd.state}: about ${$(c.otd.total)}, with tax, title and registration${c.otd.inspection ? ` and ${$(c.otd.inspection)} for his own inspection` : ""}${c.dealerFee ? `, and the ${$(c.dealerFee)} dealer fee` : ". The ad names no dealer fee; one could be added"}.`);
  if (c.perYear?.running) add("cost:year", "computed", "costs", "The costs section", `Fuel and upkeep: about ${$(c.perYear.running)} a year at ${num(c.perYear.miles)} miles a year. With the value it loses, tax and fees: about ${$(c.perYear.total)} a year over ${c.perYear.years} years.`);
  else if (c.perYear) add("cost:year", "computed", "costs", "The costs section", `Value lost, tax and fees: about ${$(c.perYear.total)} a year over ${c.perYear.years} years. Fuel and upkeep aren't known.`);
  const p = c.problems;
  if (p.complaints && p.top.length) {
    add("complaints", "official", "car", "NHTSA", `${num(p.complaints)} owner complaints to NHTSA about the ${p.who ?? "same model year"}: ${p.top.slice(0, 6).map((t) => `${t.count} complaints about the ${areaName(t.area)}`).join(", ")}. A count of complaints, not a failure rate, and not about this car itself.`);
  }
  for (const k of p.known.slice(0, 3)) add(`known:${p.known.indexOf(k)}`, "official", "car", "VinVerdict's list of known issues", `Known for this model year: ${k}.`);
  if (c.recalls != null) add("recalls", "official", "car", "NHTSA", `${c.recalls} safety recall${c.recalls === 1 ? "" : "s"} on record for this model (NHTSA)${c.recalls ? "; check open ones for this VIN. Recall repairs are free at the maker's dealers" : ""}.`);
  for (const [i, r] of (c.recallList ?? []).slice(0, 4).entries()) add(`recall:${i + 1}`, "official", "car", "NHTSA", `A recall on this model: ${r.part}. Risk: ${cutText(r.risk, 130)} Fix: ${cutText(r.fix, 130)}`);
  if (c.inspect?.length) add("inspect", "computed", "car", "The inspection list", `To check at the inspection: ${[...new Set(c.inspect)].slice(0, 5).join(" ")}`);
  add("seller", "ad", "seller", "The ad", `Sold by ${c.seller.name ?? (c.seller.type === "dealer" ? "a dealer" : c.seller.type === "private" ? "a private seller" : "a seller")}${c.seller.type !== "unknown" && c.seller.name ? ` (${c.seller.type === "dealer" ? "dealer" : "private seller"})` : ""}${c.seller.place ? ` in ${c.seller.place}` : ""}.`);

  // What nobody knows yet: said as not known, so a guess has nothing to stand on.
  const unknown = (id: string, text: string) => add(`unknown:${id}`, "computed", "car", "Not checked", `Not known: ${text}`);
  const both = c.fitCar ? fitCheck({ maxAsking: null, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, c.fitCar).items : [];
  if (both.some((i) => i.id === "title" && i.status === "unknown") || !both.length) unknown("title", "whether the title is clean on record.");
  if (both.some((i) => i.id === "accidents" && i.status === "unknown") || !both.length) unknown("accidents", "whether it was ever in an accident.");
  if (c.fitCar?.accident.status === "reported" && !c.historyRead) unknown("damage", "how bad the reported accident was, and how it was repaired.");
  if (!c.historyRead) unknown("use", "how the car was used (personal, rental or fleet) and its service records.");
  if (!c.inspection) unknown("condition", "the car's real condition today, including the brakes, tires and hybrid battery: nobody has inspected it.");
  unknown("prices", `repair and part prices (a new battery included), and insurance${c.perYear?.running || c.fuel ? "" : ", and the yearly fuel cost"}.`);
  unknown("market", "any other car he's considering, and which cars will be for sale later.");
  if (c.seller.type !== "private") unknown("dealer", "the dealer's license, reviews and reputation.");
  if (c.dealerFee) unknown("fee", "what a usual dealer fee is.");

  const base = factsForQuestion(c, question).filter((f) => !REPLACED.has(f.id));
  // What breaks a rule or needs settling comes first; the page's own additions are never the ones cut.
  return [...base.slice(0, MAX - out.length), ...out];
}

/** The same for a seller of his own car: what buyers would pay, without the buyer's rules, offer and walk-away. */
export function sellFacts(c: PageContext, question: string): Fact[] {
  const s = c.sell;
  const mine: Fact[] = s?.private ? [{ id: "sell:value", trust: "computed", topic: "price", weight: "info", source: "VinVerdict's price check", href: null, text: `A private buyer would pay about ${$(s.private.low)}–${$(s.private.high)}, most likely ${$(s.private.fair)}; list it at about ${$(s.private.listAt)}.` }] : [];
  return [...mine, ...askFacts({ ...c, rules: null, fitCar: null }, question).filter((f) => !/^(?:rule|price|unknown:(?:title|accidents|market|dealer|fee|condition))/.test(f.id))];
}

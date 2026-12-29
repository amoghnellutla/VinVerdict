/**
 * The nightly audit's own answer to "should this car have been recommended?", from its observations alone (./evidence).
 * Written apart from lib/profile/gates and `decide()` on purpose: it shares no rule, date sum or helper with them, so a
 * mistake in one shows as a difference instead of being repeated. It never decides what's shown: a difference is looked
 * into, and a recommended car with bad news on file stops the profile (./guard). What the site itself concluded isn't
 * read, but for one thing: that a deep check was done. Pure.
 */
import type { Observation } from "./evidence";
import type { BuyerPolicy } from "./policy";

export type Finding = { field: string; text: string; ids: string[] };
export type Independent = {
  outcome: "gone" | "excluded" | "review" | "checking" | "best";
  /** On record and against the policy. */
  against: Finding[];
  /** Records that disagree, or a doubt a person has to settle. */
  split: Finding[];
  /** Asked for by the policy and on no record, or on one that's too old. */
  missing: Finding[];
};

const HIRED = ["rental", "fleet", "corporate_fleet", "rideshare", "government", "taxi"];
/** Whole days, counted here from the calendar: the date alone, in UTC. */
function daysOld(date: string | null, now: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? "");
  if (!m) return null;
  const day = Date.UTC(+m[1], +m[2] - 1, +m[3]), today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return day > today + 86_400_000 ? null : Math.max(0, (today - day) / 86_400_000);
}

export function independentCheck(all: Observation[], p: BuyerPolicy, o: { vin: string | null; now: Date }): Independent {
  const taken = new Set(all.filter((x) => x.replaces && x.scope === "vehicle" && x.words && x.retrieval === "ok" && x.value !== null && (!o.vin || x.vin === o.vin)).filter((x) => all.some((w) => w.hash === x.replaces && w.origin === x.origin && w.field === x.field && (x.effectiveAt ?? "") > (w.effectiveAt ?? ""))).map((x) => x.replaces));
  const read = all.filter((x) => x.retrieval === "ok" && x.value !== null && !x.extractor.startsWith("gates") && !taken.has(x.hash) && !(x.vin && o.vin && x.vin !== o.vin && x.scope !== "model"));
  const of = (field: string) => read.filter((x) => x.field === field);
  const record = (x: Observation) => x.scope === "vehicle" && !x.quotes;
  const recent = (x: Observation, days: number) => { const d = daysOld(x.effectiveAt, o.now); return d !== null && d < days; };
  const against: Finding[] = [], split: Finding[] = [], missing: Finding[] = [];
  const to = (where: Finding[], field: string, text: string, xs: Observation[] = []) => where.push({ field, text, ids: [...new Set(xs.map((x) => x.id))].sort() });

  // The offer.
  const gone = of("listed").filter((x) => x.adverse);
  const stated = [...of("offer"), ...of("listed").filter((x) => !x.adverse)];
  if (!stated.some((x) => { const h = (o.now.getTime() - Date.parse(x.observedAt)) / 3_600_000; return h > -1 && h < 24; })) to(missing, "offer", "The offer wasn't seen in the last 24 hours", stated);
  if (!of("miles").length) to(missing, "miles", "Its miles aren't known");
  const privately = of("offer").some((x) => x.seller?.startsWith("private:"));
  if (!of("fees").length && !privately) to(missing, "fees", "The seller's fees aren't known");

  // The car itself.
  const who = of("identity");
  if (who.some((x) => x.adverse)) to(split, "identity", "The VIN is another car's", who);
  else if (!who.some((x) => x.value === "matches the ad")) to(missing, "identity", "NHTSA hasn't matched its VIN cleanly", who);
  const years = of("year");
  const vinYear = years.find((x) => x.origin === "NHTSA");
  if (years.some((x) => vinYear && x.value !== vinYear.value)) to(split, "year", "The ad and the VIN give two model years", years);
  else if (!years.length) to(missing, "year", "Its model year isn't known");
  if (vinYear ? (vinYear.value as number) < p.modelYearMin : years.some((x) => (x.value as number) < p.modelYearMin)) to(against, "year", `Older than ${p.modelYearMin}`, years);
  const body = of("body");
  if (!body.length) to(missing, "body", "Its body style isn't known");
  else if (!body.every((x) => (p.bodyStyles as string[]).includes(String(x.value)))) to(against, "body", "Not a sedan", body);
  if (p.automaticRequired) {
    const boxes = of("transmission").flatMap((x) => String(x.value).split(", "));
    if (!boxes.length || (boxes.includes("manual") && boxes.some((b) => b !== "manual"))) to(missing, "transmission", "Its gearbox isn't known", of("transmission"));
    else if (boxes.includes("manual")) to(against, "transmission", "A manual gearbox", of("transmission"));
  }
  const mpg = of("mpg").flatMap((x) => String(x.value).split(" to ").map(Number)).filter((x) => !Number.isNaN(x));
  if (!mpg.length || (Math.min(...mpg) < p.epaCombinedMpgMin && Math.max(...mpg) >= p.epaCombinedMpgMin)) to(missing, "mpg", "Its EPA rating isn't settled", of("mpg"));
  else if (Math.max(...mpg) < p.epaCombinedMpgMin) to(against, "mpg", `Under ${p.epaCombinedMpgMin} MPG combined`, of("mpg"));

  // Its title and loans.
  const title = of("title");
  if (p.requireCleanTitle) {
    if (title.some((x) => x.adverse)) to(against, "title", "A title problem is on record", title.filter((x) => x.adverse));
    else if (!title.some((x) => record(x) && x.value === "clean" && recent(x, 90))) to(missing, "title", "No recent record shows a clean title", title);
    const loans = of("lien").filter(record).sort((a, b) => (a.effectiveAt ?? "") < (b.effectiveAt ?? "") ? 1 : -1);
    if (loans.length ? loans[0].value === "reported" : !of("report").some((x) => record(x) && recent(x, 90))) to(missing, "lien", "Whether a loan is owed isn't settled", loans);
    if (privately && !of("title-holder").length) to(missing, "title-holder", "Nothing shows the seller holds the title");
  }

  // Accidents and damage.
  const hurt = [...of("accidents"), ...of("damage")].filter((x) => x.adverse);
  const none = of("accidents").filter((x) => record(x) && x.value === 0);
  if (hurt.some(record) || (hurt.length && !none.length)) to(against, "accidents", "An accident or damage is on record", hurt);
  else if (hurt.length) to(split, "accidents", "The ad admits damage a report doesn't show", [...hurt, ...none]);
  else if (!none.some((x) => recent(x, 30)) || !of("damage").some((x) => record(x) && recent(x, 30))) to(missing, "accidents", "No recent record says no accidents and no damage", none);

  // Owners before today's.
  const previous = of("owners").filter((x) => x.unit === "previous owners"), total = of("owners").filter((x) => x.unit !== "previous owners");
  const many = [...previous.filter((x) => (x.value as number) > p.priorOwnersMax), ...total.filter((x) => (x.value as number) > p.priorOwnersMax + 1)];
  const few = [...previous, ...total].filter((x) => record(x) && recent(x, 90) && (x.value as number) <= p.priorOwnersMax);
  if (many.length) to(few.some((x) => x.unit === "previous owners") ? split : against, "owners", `More than ${p.priorOwnersMax} owners before today's`, [...many, ...few]);
  else if (!few.length) to(missing, "owners", "The number of previous owners isn't on a recent record", [...previous, ...total]);

  // How it was used, and auctions.
  const uses = of("use").flatMap((x) => String(x.value).split(", "));
  if (uses.some((u) => HIRED.includes(u))) to(against, "use", "Used as a rental, fleet, rideshare, taxi or government car", of("use"));
  else if (uses.some((u) => u === "commercial" || u === "non-personal")) to(uses.includes("personal") ? split : missing, "use", "Commercial use is on record, without saying what kind", of("use"));
  else if ((uses.includes("lease") && !uses.includes("personal lease")) || !of("use").some((x) => record(x) && recent(x, 90) && /\bpersonal\b/.test(String(x.value)))) to(missing, "use", "No recent record says who used it", of("use"));
  if (p.excludePriorWholesaleAuction) {
    const sales = of("auction").filter((x) => x.adverse), other = of("auction").filter((x) => !x.adverse && !/^no sale/.test(String(x.value)));
    if (sales.length) to(against, "auction", "Sold at auction before", sales);
    else if (other.length || !of("report").some((x) => record(x) && recent(x, 90))) to(missing, "auction", "Whether it was sold at auction isn't settled", other);
  }

  // Service, the hybrid battery, recalls, miles.
  if (p.completeServiceRecordsRequired) {
    if (of("service").some((x) => x.adverse)) to(against, "service", "Its service records are incomplete", of("service").filter((x) => x.adverse));
    else if (!of("service").some((x) => record(x) && (x.value as number) > 0)) to(missing, "service", "No service record names the work done");
  }
  const kind = of("powertrain")[0]?.value;
  if (p.hybridBatteryTest && kind !== "none") {
    const tests = of("battery").sort((a, b) => (a.effectiveAt ?? "") < (b.effectiveAt ?? "") ? 1 : -1);
    const weak = tests.find((x) => x.adverse), best = tests.find((x) => x.value === "excellent");
    if (weak) to(best && (best.effectiveAt ?? "") > (weak.effectiveAt ?? "") ? split : against, "battery", "A weak hybrid battery test is on record", tests);
    else if (!best || !recent(best, 90) || tests[0].value !== best.value) to(missing, "battery", kind == null ? "Whether it's a hybrid isn't known" : "No recent, proven, excellent hybrid battery test", tests);
  }
  const clear = of("recalls").filter((x) => record(x) && x.value === 0 && recent(x, 30)).map((x) => x.effectiveAt!).sort().at(-1);
  if (!clear || of("recalls").some((x) => x.adverse && (x.effectiveAt ?? "9") >= clear)) to(missing, "recalls", "No recent check shows its recalls closed", of("recalls"));
  const now = of("miles").map((x) => x.value as number), then = of("reading").map((x) => x.value as number);
  if (of("odometer").some((x) => x.adverse) || (now.length && then.length && Math.min(...now) < Math.max(...then) - 1_000)) to(split, "odometer", "Its miles don't add up", [...of("odometer"), ...of("reading"), ...of("miles")]);
  if (of("seller-doubt").length) to(split, "seller-doubt", "Something about this seller has to be settled first", of("seller-doubt"));
  const deep = read.filter((x) => x.field === "deep-check");
  if (deep.some((x) => x.adverse)) to(split, "deep-check", "Its deep check spoke against it", deep);
  else if (!deep.length) to(missing, "deep-check", "Its deep check isn't done");

  return { outcome: gone.length ? "gone" : against.length ? "excluded" : split.length ? "review" : missing.length ? "checking" : "best", against, split, missing };
}

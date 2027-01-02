/**
 * The buyer policy in plain sentences, for Settings and the marker search's own page. Every number and rule is read from
 * the policy (nationwide-sedan.v1.json), so a changed policy changes these words; nothing here restates one. Pure.
 */
import { searchedWords } from "./seeds";
import type { BuyerPolicy, ExcludedUse } from "./policy";

const USE: Record<ExcludedUse, string> = { rental: "rental", corporate_fleet: "company fleet", rideshare: "rideshare", government: "government" };
const and = (x: string[], word = "and") => (x.length > 1 ? `${x.slice(0, -1).join(", ")} ${word} ${x[x.length - 1]}` : x[0] ?? "");
const plural = (x: string) => (x.endsWith("s") ? x : `${x}s`);
const TZ = "America/New_York";
const hour = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", timeZone: TZ });

/** The policy's search times on New York's clock that day ("1 AM, 7 AM, 1 PM and 7 PM"): daylight saving moves them an hour. */
export function scheduleWords(p: Pick<BuyerPolicy, "scheduleHoursUTC">, now: Date): string {
  const at = p.scheduleHoursUTC.map((h) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h)));
  const order = (d: Date) => Number(d.toLocaleTimeString("en-US", { hour: "2-digit", hourCycle: "h23", timeZone: TZ }).slice(0, 2));
  return and([...at].sort((a, b) => order(a) - order(b)).map(hour));
}

/** The next time a search is due, strictly after `now`. */
export function nextSlot(p: Pick<BuyerPolicy, "scheduleHoursUTC">, now: Date): Date {
  const day = (add: number) => p.scheduleHoursUTC.map((h) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + add, h));
  return new Date(Math.min(...[...day(0), ...day(1)].filter((t) => t > now.getTime())));
}
/** The last time one was due, at or before `now`. */
export function lastSlot(p: Pick<BuyerPolicy, "scheduleHoursUTC">, now: Date): Date {
  const day = (add: number) => p.scheduleHoursUTC.map((h) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + add, h));
  return new Date(Math.max(...[...day(-1), ...day(0)].filter((t) => t <= now.getTime())));
}

/** What a car must be, one line each. */
export function policyRequires(p: BuyerPolicy): string[] {
  const none = [p.maxReportedAccidents === 0 ? "no reported accident" : `at most ${p.maxReportedAccidents} reported accidents`, p.maxReportedDamageEvents === 0 ? "no reported damage, even minor" : `at most ${p.maxReportedDamageEvents} reported damage events`];
  return [
    `${and(p.bodyStyles.map(plural)).replace(/^./, (c) => c.toUpperCase())} from ${p.modelYearMin} or newer, ${p.radiusMiles == null ? "anywhere in the 50 states and DC" : `within ${p.radiusMiles.toLocaleString("en-US")} miles`}`,
    `${p.epaCombinedMpgMin} MPG or more combined, by the EPA's figure for that exact version`,
    `Only these cars: ${searchedWords().join("; ")}`,
    p.automaticRequired ? "Automatic gearbox, confirmed" : "Any gearbox",
    `${p.requireCleanTitle ? "A clean title on record, " : ""}${none.join(" and ")}`.replace(/^./, (c) => c.toUpperCase()),
    `${p.priorOwnersMax} previous owners at most`,
    ...(p.excludeUses.length ? [`Never a ${and(p.excludeUses.map((u) => USE[u]), "or")} car`] : []),
    ...(p.excludePriorWholesaleAuction ? ["Never sold at a wholesale auction before"] : []),
    ...(p.completeServiceRecordsRequired ? ["Complete service records"] : []),
    ...(p.hybridBatteryTest ? ["For a hybrid, a documented battery test with an excellent result"] : []),
  ];
}

/** How the parts that can be read two ways are read. `zip`: the marker search's own. */
export function policyReadings(p: BuyerPolicy, zip: string | null): { term: string; text: string }[] {
  const only = and(p.bodyStyles.map(plural));
  return [
    { term: "Body", text: `Only ${only}. A hatchback, wagon or coupe sold under the same name is left out.` },
    { term: "Owners", text: `More than ${p.priorOwnersMax} previous owners fails. A report's total can include today's owner, so it's never read as the previous count.` },
    ...(p.automaticRequired ? [{ term: "Gearbox", text: "Automatic, CVT and eCVT all qualify. An ad that doesn't say stays in until the gearbox is confirmed." }] : []),
    { term: "Miles", text: p.odometerMax == null ? "No limit. High miles count in the comparison, not against the rules." : `${p.odometerMax.toLocaleString("en-US")} at most.` },
    { term: "Price", text: p.hardPriceCeilingUsd == null ? "No limit. Price bands are only a way to find cars; none is turned down for its band." : `$${p.hardPriceCeilingUsd.toLocaleString("en-US")} at most.` },
    { term: "Repairs", text: "Predictable work over $1,000 is allowed when the savings still cover it. An open safety or structural problem never is." },
    { term: "Your ZIP", text: zip ? `Costs at home are worked out for ${zip}.` : "None saved, so shipping and state fees are shown as ranges. Save your home ZIP at the top of this page, then turn this off and on." },
    { term: "Spending", text: "Nothing is bought by itself. A paid report is asked about each time, and messages to sellers are drafts you send yourself." },
  ];
}

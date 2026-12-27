/**
 * Which deep check answers for a car (Best so far needs a complete one, lib/searches/deep-complete). A car can be
 * listed on several sites, so an answer for any of its listings counts, the newest first; an address reused for another
 * car, or an answer that names another VIN, never does. One rule for the board, the run card, the phone and the reports. Pure.
 */
import { dateWords } from "@/lib/evidence/history-facts";
import type { DeepResult, DeepShown } from "./deep-result";
import type { Reviewed } from "./review";
import { listingKey } from "./run-view";

/** The deep check's answer for a car, when it has one (lib/searches/deep-result, his rules applied again). */
export type DeepOf = (r: Reviewed) => DeepShown | undefined;

/** Miles apart at which an answer is about another car (or another reading) than the listing shows now. */
const MILES_APART = 1_000;

export const vinOfCar = (r: Pick<Reviewed, "vin" | "car">) => (r.vin ?? r.car.vin ?? "").toUpperCase();
/** Every listing address of a car, as keys: its own first, then the same car on other sites. */
export const listingKeys = (r: Pick<Reviewed, "url" | "alsoOn">) => [...new Set([r.url, ...r.alsoOn.map((a) => a.url)].map(listingKey))];

/** Whether an answer found at one of the car's addresses is about this car: its VIN decides, else its year and miles. */
export function aboutCar(d: Pick<DeepResult, "vin" | "miles" | "fit">, r: Pick<Reviewed, "vin" | "car">): boolean {
  const vin = vinOfCar(r);
  if (d.vin && vin) return d.vin.toUpperCase() === vin;
  if (d.fit.year != null && r.car.year != null && d.fit.year !== r.car.year) return false;
  return d.miles == null || r.car.miles == null || Math.abs(d.miles - r.car.miles) < MILES_APART;
}

/** The answers for a car, newest first. */
export function answersFor<T extends DeepResult>(answers: Iterable<T>): (r: Pick<Reviewed, "url" | "alsoOn" | "vin" | "car">) => T[] {
  const byKey = new Map<string, T[]>();
  for (const d of answers) byKey.set(d.key, [...(byKey.get(d.key) ?? []), d]);
  return (r) => listingKeys(r).flatMap((k) => byKey.get(k) ?? []).filter((d) => aboutCar(d, r)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

const against = (d: DeepShown) => d.decision === "skip" || d.report?.call === "skip";
/** Reported about the car itself (its VIN), whoever sells it; anything else a Skip found is that listing's own. */
const aboutTheVin = (d: DeepShown) => d.fit.accident.status === "reported" || d.fit.title.status === "branded";
/** A Skip for the price alone, before the price came down: settled. */
const priceOnly = (d: DeepShown, price: number) => d.price > price && !aboutTheVin(d) && d.reasons.length > 0 && /rule "Asking /.test(d.reasons[0]);

/**
 * The newest answer, with the bad news an earlier one found: a newer check that didn't find it doesn't clear it (the
 * Deep checks page's own rule, lib/buyer-report/latest). An earlier check of this listing, or of this VIN at another
 * seller's when what it found is about the car.
 */
function withEarlier(newest: DeepShown, others: DeepShown[]): DeepShown {
  if (against(newest) || newest.earlier) return newest;
  const bad = others.filter((d) => d !== newest && d.at <= newest.at && !(d.at === newest.at && d.key === newest.key) && (against(d) || aboutTheVin(d)) && (d.key === newest.key || aboutTheVin(d)) && !priceOnly(d, newest.price)).sort((a, b) => b.at.localeCompare(a.at))[0];
  if (!bad) return newest;
  const why = bad.reasons[0] ?? (bad.fit.title.status === "branded" ? "a branded title" : "an accident reported");
  return { ...newest, earlier: { at: bad.at, text: `an earlier deep check (${dateWords(bad.at)}) found: ${why}`.slice(0, 300) } };
}

/** One check carried by several run reports: the copy with the AI's review, and its report kept if any such copy's was. */
function oneCopy(answers: Iterable<DeepShown>): DeepShown[] {
  const one = new Map<string, DeepShown>();
  for (const d of answers) {
    const k = `${d.key} ${d.at}`;
    const had = one.get(k);
    const best = had && !(d.by === "ai" && had.by !== "ai") ? had : d;
    const saved = !!best.report && [had, d].some((x) => x?.report?.saved && x.by === best.by);
    one.set(k, saved && !best.report!.saved ? { ...best, report: { ...best.report!, saved: true } } : best);
  }
  return [...one.values()];
}

export function deepLookup(answers: Iterable<DeepShown>): DeepOf {
  const list = oneCopy(answers);
  const all = answersFor(list);
  return (r) => {
    const mine = all(r);
    if (!mine.length) return undefined;
    const vin = vinOfCar(r);
    return withEarlier(mine[0], vin ? [...mine, ...list.filter((d) => d.vin?.toUpperCase() === vin)] : mine);
  };
}

/** Each listing's newest answer, with an earlier check's bad news on it: for a page that keeps one per listing. */
export function newestAnswers(answers: DeepShown[]): Map<string, DeepShown> {
  const out = new Map<string, DeepShown>();
  const sorted = oneCopy(answers).sort((a, b) => b.at.localeCompare(a.at));
  for (const d of sorted) if (!out.has(d.key)) out.set(d.key, withEarlier(d, sorted.filter((x) => (d.vin && x.vin ? x.vin === d.vin : x.key === d.key))));
  return out;
}

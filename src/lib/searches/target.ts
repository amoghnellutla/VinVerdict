import "server-only";

/**
 * The highest cash asking price at which a car would pass the price rule it's judged by now ("Waiting for a better
 * price", 2026-12-30). There is no formula here: the car's listing is given another price and the page's own review
 * (./review `reviewFound`, its price models learned again) or the cost at home (lib/profile/context) judges it, so a fee
 * that's a share of the price, the tax, and what its own price does to the cars it's compared with are all in the answer.
 * How far a price misses by only says which price to try next. A target is given when that price passes and a dollar more
 * doesn't, both really worked out; anything else is withheld, with the reason.
 *
 * Two rules exist. The older searches: a Fair or better price among the cars of its generation (`tier`). The nationwide
 * profile: the value gate, its highest cost at home under the lower quarter of cars like it. It settles the price alone:
 * never an offer to make, nor a promise that the car would be recommended. Server-side; reads and saves nothing.
 */
import { generationOf } from "@/lib/cars/generations";
import { feeFor } from "@/lib/deal/fees";
import type { MarketCar } from "@/lib/deal/market";
import { unpricedExtra } from "@/lib/deal/price-terms";
import { usd } from "@/lib/format";
import { configKey, MIN_COMPS, vinOf } from "@/lib/profile/comps";
import { moneyContext } from "@/lib/profile/context";
import { modelGroups } from "@/lib/profile/groups";
import { isProfileSearch } from "@/lib/profile/policy";
import { conditionOf } from "@/lib/profile/worth";
import type { PatientPrefs } from "@/lib/patient/prefs";
import type { DeepShown } from "./deep-result";
import { decide, type Decision } from "./eligibility";
import type { SearchInput } from "./match";
import { baseModel, trainPriceModels } from "./price-model";
import { BRANDED_COPY_FLAG, reviewFound, sameSeller, titleDoubt, type Reviewed } from "./review";
import { listingKey } from "./run-view";
import type { FoundListing } from "./store";

export type Target = { /** Whole dollars. */ price: number; /** How far its asking price is above that. */ drop: number; text: string };
export type WithheldCode = "passes" | "gone" | "disputed" | "missing" | "fees" | "thin" | "deep" | "blocked" | "none" | "unsteady" | "later" | "error";
/** `withheld` follows "No target price: " on the page (./look). */
export type Withheld = { withheld: string; code: WithheldCode };

/** How the real rule judges the car at one price. */
export type Verdict = {
  ok: boolean;
  /** Dollars of cost to spare under the line, negative over it; null when there's no line to measure from. */
  room: number | null;
  /** Something other than a price that's too high stops it at this price ("Priced like a rebuilt or salvage car"). */
  blocked?: string;
};
/** One car's rule: `at` works everything out again with this asking price. Null when `r` can't be judged again as it was. */
export type ValueRule = { for: (r: Reviewed) => { at: (price: number) => Verdict; /** Cars like it that set the line. */ n: number } | null };

/** The most prices tried for one car. */
export const MAX_RUNS = 16;
/** How far under the target the rule has to hold as well: a price that passes only just there isn't one to wait for. */
const BELOW = (price: number) => Math.max(25, Math.round(price * 0.01));

type Row = { price: number; url?: string; vin?: string | null; car: MarketCar };
/** The same rows with this seller's listings of the car (those at the same price) at another price; another seller's stays its own. A state's fee limit that is a share of the price moves with it. */
export function repriced(r: Reviewed, price: number): <T extends Row>(rows: T[]) => T[] {
  const mine = new Set([r, ...(r.merged ?? [])].filter((x) => x.price === r.price).map((x) => listingKey(x.url)));
  const vin = vinOf(r);
  const its = (x: Row) => x.price === r.price && (!!x.url && mine.has(listingKey(x.url)) || (!!vin && (x.vin ?? x.car.vin ?? "").toUpperCase() === vin && sameSeller(r, x))
    || (!x.url && !x.car.vin && r.car.miles != null && x.car.year === r.car.year && x.car.miles === r.car.miles));
  if (price === r.price) return (rows) => rows;
  return (rows) => rows.map((x) => (its(x) ? { ...x, price, car: x.car.fee?.source === "cap" ? { ...x.car, fee: feeFor({ seller: x.car.seller, price, feesIncluded: x.car.feesIncluded, state: x.car.state }) } : x.car } : x));
}

type Options = Parameters<typeof reviewFound>[2] & { now: Date };
type Input = {
  /** The very rows, search and options this search's cars were reviewed with (fees read from dealers' pages included). */
  found: FoundListing[];
  search: SearchInput;
  options: Options;
  /** What the options' price models were learned from: they're learned again at each price. Left out, they stay as they are. */
  training?: { car: MarketCar; price: number }[];
};
const carIn = (rows: Reviewed[], r: Reviewed) => {
  const key = listingKey(r.url);
  return rows.find((x) => x.url === r.url) ?? rows.find((x) => listingKey(x.url) === key || x.alsoOn.some((a) => listingKey(a.url) === key)) ?? null;
};
/** Only the sightings a review of these rows can use: the same answer, sooner. */
const seenOf = (found: FoundListing[], o: Options): Options => {
  const vins = new Set(found.map((f) => f.vin ?? f.car.vin).filter(Boolean));
  return { ...o, sightings: o.sightings.filter((s) => vins.has(s.vin)) };
};
/** At a new price an ad without a VIN can read as another ad's car: that ad's price then stands for both. */
const MIXED = "it couldn't be told apart from another listing";
const stopOf = (r: Reviewed) => r.flags.find((f) => f.level === "stop")?.text ?? (titleDoubt(r) === BRANDED_COPY_FLAG ? "another ad for what looks like this car says its title is branded" : r.titleRisk ? "it would be priced like a car with a branded title, with no clean title on record" : null);

const learnedAt = (i: Input, at: ReturnType<typeof repriced>) => (i.training ? trainPriceModels(at(i.training), i.options.now) : {});

/** The older searches' rule. */
export function searchRule(i: Input): ValueRule {
  const options = seenOf(i.found, i.options);
  const review = (at: ReturnType<typeof repriced>) => reviewFound(at(i.found), i.search, { ...options, ...learnedAt(i, at) });
  let base: Reviewed[] | null = null;
  const genOf = (r: Reviewed) => generationOf(r.car.make, r.car.model, r.car.year);
  return {
    for(r) {
      base ??= review((rows) => rows);
      const now = carIn(base, r);
      if (!now || now.price !== r.price || now.tier !== r.tier) return null;
      // Judged against the market table when its search has too few of its generation: the table's own minimum is five.
      const pool = base.filter((x) => !x.stop && !x.titleRisk && x.typical != null && genOf(x) === genOf(now)).length;
      const n = pool < MIN_COMPS && now.cuts ? options.gen?.(now.car)?.n ?? pool : pool;
      return {
        n,
        at(price) {
          const x = carIn(price === r.price ? base! : review(repriced(r, price)), r);
          const line = x?.cuts?.at(-1);
          if (x && x.price !== price) return { ok: false, room: null, blocked: MIXED };
          if (!x || x.tier == null) return { ok: false, room: null, blocked: (x && stopOf(x)) || "it couldn't be compared with other cars" };
          return { ok: x.tier !== "overpay", room: line == null ? null : line - x.cost };
        },
      };
    },
  };
}

/** The nationwide profile's rule. `reviewed`: every search's cars as the page has them, their money attached. */
export function profileRule(i: Input & { reviewed: Reviewed[]; prefs: PatientPrefs; zip: string | null; fuelPrice: number | null }): ValueRule {
  const { now } = i.options;
  // The marker search reviews each model by itself: only this car's model has to be reviewed again.
  const groups = isProfileSearch(i.search) ? modelGroups(i.found) : [{ rows: i.found }];
  const groupOf = new Map(groups.flatMap((g) => g.rows.map((f) => [f.url, g] as const)));
  const whole = { rows: i.found };
  const bases = new Map<object, Reviewed[]>();
  const nameOf = (r: Reviewed) => `${r.car.make ?? ""}|${baseModel(r.car.model ?? "")}`.toLowerCase();
  const about = i.reviewed.map((r) => ({ r, vin: vinOf(r), key: configKey(r), name: nameOf(r) }));

  const calculator = (r: Reviewed, part: { rows: FoundListing[] }) => {
    const options = seenOf(part.rows, i.options);
    const base = bases.get(part) ?? reviewFound(part.rows, i.search, options);
    bases.set(part, base);
    const again = new Set(part.rows.map((f) => f.url));
    // The comparison reads one version of one model, and all that's known of its VINs: the other cars can't change it.
    const [key, name] = [configKey(r), nameOf(r)];
    const alike = (x: { key: string | null; name: string }) => (key != null && x.key === key) || x.name === name;
    const vins = new Set(about.filter(alike).map((x) => x.vin).filter(Boolean));
    const others = about.filter((x) => (alike(x) || vins.has(x.vin)) && !(x.r.searchId === r.searchId && again.has(x.r.url))).map((x) => x.r);
    return (price: number): { x: Reviewed; money: NonNullable<Reviewed["buyer"]>["money"] | null } | null => {
      const at = repriced(r, price);
      const rows = price === r.price ? base : reviewFound(at(part.rows), i.search, { ...options, ...learnedAt(i, at) });
      const x = carIn(rows, r);
      if (!x?.buyer) return null;
      const near = rows.filter((y) => alike({ key: configKey(y), name: nameOf(y) }) || vins.has(vinOf(y)));
      const { money, trusted } = moneyContext({ rows: [...near, ...at(others)], prefs: i.prefs, zip: i.zip, fuelPrice: i.fuelPrice, now }).of(x, { mpg: x.buyer.spec.mpg?.low ?? null, ...conditionOf(x) });
      return { x, money: trusted ? money : null };
    };
  };
  return {
    for(r) {
      const said = r.buyer?.money?.comps;
      if (!said) return null;
      // It has to give the page's own figures at today's price first. A dealer's pattern can run across models: then all of them are reviewed.
      const same = (c: ReturnType<typeof calculator>) => { const m = c(r.price)?.money; return !!m && m.comps.n === said.n && m.comps.q1 === said.q1 && m.comps.strong === said.strong && m.delivered.high === r.buyer!.money!.delivered.high; };
      const part = groupOf.get(r.url) ?? whole;
      const run = [part, whole].filter((p, k) => k === 0 || p !== part).map((p) => calculator(r, p)).find(same);
      if (!run) return null;
      return {
        n: said.n,
        at(price) {
          const y = run(price);
          if (y && y.x.price !== price) return { ok: false, room: null, blocked: MIXED };
          if (!y?.money) return { ok: false, room: null, blocked: "its cost at home couldn't be worked out the same way twice" };
          const m = y.money;
          const row = { ...y.x, buyer: { ...y.x.buyer!, money: m } };
          const ok = decide(row, { now }).gates?.find((g) => g.id === "value")?.state === "pass";
          const under = (m.comps as { under?: number | null }).under ?? null;
          return { ok, room: under, ...(!ok && (under == null || under > 0) ? { blocked: stopOf(y.x) ?? "the cars like it can't support a saving" } : {}) };
        },
      };
    },
  };
}

const lower = (s: string) => (/^[A-Z][a-z' ]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s).replace(/[.\s]+$/, "");
const no = (code: WithheldCode, withheld: string): Withheld => ({ code, withheld });

/** Why no price is worked out, from what the page already knows of the car; null when one can be. */
function unready({ r, decision: d, deep }: Car): Withheld | null {
  if (r.gone) return no("gone", "its listing was taken down");
  if (!(r.price > 0) || !(r.car.miles! > 0) || !r.car.year) return no("missing", `its ${!(r.price > 0) ? "price" : !r.car.year ? "model year" : "miles"} ${r.price > 0 && r.car.year ? "aren't" : "isn't"} known`);
  if (d.price.doubt || d.price.unsettled || d.price.twoSellers) return no("disputed", "its real price isn't settled yet");
  if (deep?.report?.call === "not-as-listed" && deep.report.because === "price") return no("deep", "its deep check found it asks too much, and only a new one can say at what price it wouldn't");
  const m = r.buyer?.money;
  if (d.checks.find((c) => c.id === "fees")?.status !== "ok" || (m && m.cash.high == null) || (!r.car.feesIncluded && unpricedExtra(r.car.adText))) return no("fees", "the seller's required fees aren't all known");
  if (!r.buyer) return r.typical == null || r.tier == null ? no("thin", "too few similar cars to compare it with") : null;
  if (!m) return no("missing", "its cost at home isn't worked out");
  if (m.comps.n < MIN_COMPS) return no("thin", "too few similar cars to compare it with");
  return m.delivered.high == null ? no("missing", "part of what it costs to get it home isn't known") : null;
}

type Car = { r: Reviewed; decision: Decision; deep?: DeepShown };

const LATER = "only the few cars nearest to passing are worked out each time the page opens";

/** `late`: true once the page's time for this is used up; the search then stops where it is and gives no price. */
export function priceTarget(car: Car, rule: ValueRule, late: () => boolean = () => false): Target | Withheld {
  const { r } = car;
  const early = unready(car);
  if (early) return early;
  const calc = rule.for(r);
  if (!calc) return no("unsteady", "its price couldn't be judged the same way twice");
  if (calc.n < MIN_COMPS) return no("thin", "too few similar cars to compare it with");

  const seen = new Map<number, Verdict>();
  const at = (p: number) => { const v = seen.get(p) ?? calc.at(p); seen.set(p, v); return v; };
  const today = at(r.price);
  if (today.ok) return no("passes", "its price already passes");
  if (today.blocked) return no("blocked", lower(today.blocked));

  // `pass` and `fail` close in on the line; `floor` is the highest price at which something else already stops it.
  let [pass, floor, fail] = [0, 0, Math.ceil(r.price)];
  let last = { p: r.price, room: today.room };
  let [slope, step, ok] = [1, 1, false];
  const bottom = () => Math.max(pass, floor);
  while (fail - bottom() > 1) {
    if (seen.size > MAX_RUNS) return no("unsteady", "the comparison doesn't settle on one");
    if (late()) return no("later", LATER);
    // Where the last answer says the line is; from the ninth price on, halfway, so it always ends.
    const guess = seen.size > 8 || last.room == null ? Math.floor((bottom() + fail) / 2) : Math.floor(last.p + last.room / slope);
    // Off by a rounding, it's next door: a dollar further, then four, then sixteen.
    const p = guess >= fail ? Math.max(bottom() + 1, fail - step) : guess <= bottom() ? Math.min(fail - 1, bottom() + step) : guess;
    const v = at(p);
    // The same side again: further. The other side: the line is right there.
    step = v.ok === ok && (guess >= fail || guess <= bottom()) ? step * 4 : 1;
    ok = v.ok;
    if (v.ok) pass = p;
    else if (v.blocked) floor = p;
    else fail = p;
    if (v.room != null && last.room != null && Math.abs(p - last.p) >= 50) {
      const s = (last.room - v.room) / (p - last.p);
      if (s > 0.5 && s < 2) slope = s;
    }
    last = { p, room: v.room };
  }
  if (!pass || floor > pass) return floor ? no("blocked", `at a price low enough to pass, ${lower([...seen].find(([p]) => p === floor)![1].blocked!)}`) : no("none", "no price would pass against the cars like it");
  // The highest price that passes, and it holds a little further down: a rule that turns back there gives no target.
  const between = Math.floor((pass + 1 + r.price) / 2);
  if (between > pass + 1 && ![...seen.keys()].some((p) => p > pass + 1 && p < r.price)) at(between);
  const under = pass - BELOW(pass);
  if (under > 0 && ![...seen.keys()].some((p) => p < pass && p >= under)) at(under);
  if ([...seen].some(([p, v]) => (p > pass && v.ok) || (p < pass && p >= under && !v.ok))) return no("unsteady", "a lower price doesn't always pass where a higher one does");

  const drop = Math.round((r.price - pass) * 100) / 100;
  return { price: pass, drop, text: `Its asking price would need to fall by ${usd(drop)}, to ${usd(pass)}, and that would settle only its price, not its other checks.` };
}

/** What one page spends on targets: this many cars worked out, and about this long. */
export const PAGE_CARS = 8;
export const PAGE_MS = 1_500;

/**
 * The targets of one page. Ask for the nearest car first: once the page's cars or time are used up, the rest get that as
 * the reason. A car whose price can't be worked out from what's known costs nothing. Each car is worked out once.
 * `ruleOf`: its own search's rule, made only when a car needs it; null when there is none, and then nothing is said.
 */
export function boardTargets<C extends Car>(ruleOf: (x: C) => ValueRule | null, clock: () => number = () => performance.now()): (x: C) => Target | Withheld | null {
  const said = new Map<string, Target | Withheld | null>();
  let [cars, spent] = [0, 0];
  const work = (x: C): Target | Withheld | null => {
    const early = unready(x);
    if (early) return early;
    if (cars >= PAGE_CARS || spent >= PAGE_MS) return no("later", LATER);
    const from = clock();
    try {
      const rule = ruleOf(x);
      if (!rule) return null;
      cars++;
      return priceTarget(x, rule, () => spent + clock() - from >= PAGE_MS);
    } catch (e) {
      // The rest of the page doesn't need it.
      console.error("price target:", e instanceof Error ? e.message : e);
      return no("error", "it couldn't be worked out just now");
    } finally {
      spent += clock() - from;
    }
  };
  return (x) => {
    const key = `${x.r.searchId}|${x.r.url}`;
    if (!said.has(key)) said.set(key, work(x));
    return said.get(key)!;
  };
}

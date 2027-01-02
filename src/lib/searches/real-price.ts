/**
 * Whether a listing's number can be what the car costs (Amogh, 2027-01-02: a 2022 Corolla at "$895" was a "Fair price",
 * because so many of the Corollas found were down payments too that they had become the typical price). It never reads
 * the ad's words: sellers find new ones every day, and many ads have none. It asks one question instead: could a car of
 * this model, age and miles cost that? So a down payment, a monthly payment, "$1", "$1,234" and a typed-wrong price all
 * fail it, whatever they're called.
 *
 * What a car should ask at the least is worked out from the other listings of its model, each first put on one scale (its
 * price over what a plain car of its age and miles asks), so a 2014 and a 2024 can speak for each other. It's made for
 * lists where most numbers are wrong: everything no car of that age costs goes first, then what's left is measured near
 * its top, not its middle (false prices are low ones), again until nothing more falls out.
 *
 * It must run before any other price is worked out: a number that isn't a price teaches nothing and is compared with nothing.
 * A real bargain always passes (the line is about a third of the usual price): whether it's too good to be true is for the
 * review's own warnings. Pure.
 */
import type { MarketCar } from "@/lib/deal/market";
import { usd } from "@/lib/format";
import { baseModel } from "./price-model";

export type Asked = { price: number; car: Partial<Pick<MarketCar, "make" | "model" | "year" | "miles" | "hybrid">> };
/** `about`: what cars like it ask, rounded; null when only its age says so. `high`: far over them, not under. */
export type NotPrice = { asked: number; about: number | null; high: boolean };

/** Under this share of what cars like it ask, a number isn't a price; over this many times, neither. */
export const LEAST = 0.35;
export const MOST = 4;
/** Fewest listings that may speak for a model. */
const ENOUGH = 5;
const A_YEAR = 12_000;

/**
 * What a plain car asks at its age and miles: a yardstick to put different years on one scale, set low on purpose (an
 * ordinary sedan from $22,000 new, 13% less each year; less again for miles past 12,000 a year). Never shown to him.
 */
export function plainAsk(car: Asked["car"], now: Date): number | null {
  if (!car.year || car.year < 1990) return null;
  const age = Math.max(0, now.getFullYear() - car.year);
  // Miles nobody stated may be many.
  const extra = car.miles == null ? 40_000 : Math.max(0, car.miles - A_YEAR * (age + 1));
  return 22_000 * 0.87 ** age * Math.max(0.4, Math.exp((-0.05 * extra) / 10_000));
}

const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const keyOf = (c: Asked["car"]) => `${plain(c.make)}|${plain(baseModel(c.model ?? ""))}|${c.hybrid === true ? "h" : ""}`;

/** The level real prices of one model sit at, on the plain car's scale: near the top of what's left once false ones are out. */
function levelOf(shares: number[]): number | null {
  // Alone, a plain car's scale only rules out what no car of that age costs.
  let left = shares.filter((x) => x >= LEAST).sort((a, b) => a - b);
  for (;;) {
    if (left.length < ENOUGH) return null;
    const top = left[Math.floor((left.length - 1) * 0.7)];
    const next = left.filter((x) => x >= LEAST * top);
    if (next.length === left.length) return top;
    left = next;
  }
}

/**
 * Reads a list of listings (any models, years and prices together) and answers, for any car, whether its number can be its
 * price: null when it can. Built once for a list; each answer is a look-up.
 */
export function priceReader(rows: Asked[], now = new Date()): (x: Asked) => NotPrice | null {
  const shares = new Map<string, Map<number, number[]>>();
  for (const { price, car } of rows) {
    const base = plainAsk(car, now);
    if (!base || !(price > 0)) continue;
    const k = keyOf(car);
    const years = shares.get(k) ?? new Map<number, number[]>();
    years.set(car.year!, [...(years.get(car.year!) ?? []), price / base]);
    shares.set(k, years);
  }
  const levels = new Map<string, number | null>();
  const level = (car: Asked["car"]): number | null => {
    const key = `${keyOf(car)}|${car.year}`;
    const had = levels.get(key);
    if (had !== undefined) return had;
    const years = shares.get(keyOf(car));
    // The model years around it, then wider, then every year of the model.
    const of = (span: number) => levelOf([...(years ?? [])].flatMap(([y, s]) => (Math.abs(y - car.year!) <= span ? s : [])));
    const v = years ? of(1) ?? of(3) ?? of(99) : null;
    levels.set(key, v);
    return v;
  };
  return ({ price, car }) => {
    const base = plainAsk(car, now);
    if (!base) return null;
    const at = level(car);
    const usual = at == null ? null : base * at;
    const low = price < LEAST * Math.max(base, usual ?? 0);
    const high = usual != null && price > MOST * usual;
    if (!low && !high) return null;
    return { asked: price, about: usual == null ? null : Math.round(usual / 500) * 500, high };
  };
}

/** The listings whose number can be a price: what any typical price, middle or range is worked out from. */
export function realPrices<R extends Asked>(rows: R[], now = new Date()): R[] {
  const not = priceReader(rows, now);
  return rows.filter((r) => !not(r));
}

const MONEY = /\$\s?(\d{1,3}(?:,\d{3})+|\d{4,6})(?!\d|,\d)/g;
/** The largest amount the ad's text names that could be this car's price, or null. Only ever offered as something to ask about. */
export function otherAmount(not: NotPrice, text: string | null | undefined): number | null {
  if (!text || not.about == null) return null;
  const all = [...text.matchAll(MONEY)].map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => n >= 0.5 * not.about! && n <= 1.6 * not.about!);
  return all.length ? Math.max(...all) : null;
}

/** Starts every warning about it, so others can tell this one from a warning about the car itself. */
export const NOT_PRICE_FLAG = "Price not stated";
export function notPriceText(not: NotPrice, text?: string | null): string {
  const other = otherAmount(not, text);
  return `${NOT_PRICE_FLAG}: the ad shows ${usd(not.asked)}, which can't be what this car costs${not.about != null ? ` (others like it ask about ${usd(not.about)})` : ""}. ${not.high ? "It's a placeholder or a typing mistake" : "It's most likely a down payment, a monthly payment or a placeholder"}.${other ? ` The ad also mentions ${usd(other)}.` : ""} Ask for the full cash price`;
}

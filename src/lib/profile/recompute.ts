/**
 * The money worked out a second time, from the source amounts, before a car may be shown as best (the owner's profile,
 * sections 4 and 9). It shares only the published figures (./rates), the states' tax table and the fee limits with
 * ./money.ts, none of its arithmetic: that adds up lines, this works out each end of each total directly, in cents. Any
 * difference is returned, and one is enough to hold the car. `asked` (how the listing's number was read) is taken as given
 * except where the listing plainly contradicts it. Pure.
 */
import { NJ_RATES } from "@/lib/costs/nj";
import { STATE_TAX, vehicleTax } from "@/lib/costs/stateTax";
import { capFor } from "@/lib/deal/fees";
import { isDealerFee } from "@/lib/deal/price-terms";
import type { Reviewed } from "@/lib/searches/review";
import type { MoneyFull, MoneyInput } from "./money";
import { AIR, DAY_MILES, DECLINE, DRIVE_OUT, EARLY_END, GAS_YEARS, NEW_PRICE, NIGHT, OWN_CAR, SHIP, TOLL_MILE, TYPICAL_LIFE, UPKEEP, YEARLY_MILES } from "./rates";
import type { CostLine, Money } from "./types";

export type Mismatch = { field: string; said: number | string | null; again: number | string | null };
type End = "low" | "high";
/** Null: that end is open. */
type Num = number | null;

const whole = (x: number) => Math.round(x);
const total = (...xs: Num[]): Num => xs.reduce<Num>((a, x) => (a == null || x == null ? null : a + x), 0);
/** What an unknown amount is at each end: nothing known to add below, no top above. */
const unknown = (e: End): Num => (e === "low" ? 0 : null);
const ROAD = { low: 1, high: 1.3 } as const;
const LOCAL = 100;

/** The seller's required charges at one end. */
function sellerAt(i: MoneyInput, price: number, e: End): { fee: Num; feeForTax: number; extras: number } {
  const { car } = i;
  const charges = car.priceTerms?.charges ?? [];
  const add = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);
  if (car.feesIncluded === true) return { fee: 0, feeForTax: 0, extras: e === "low" || car.seller === "private" ? 0 : add(charges.filter((c) => !isDealerFee(c.label))) };
  if (car.seller === "private") return { fee: 0, feeForTax: 0, extras: add(charges) };
  if (car.fee?.source === "included") return { fee: 0, feeForTax: 0, extras: add(charges) };
  if (car.fee?.amount != null && car.fee.source !== "cap" && car.fee.source !== "unknown") return { fee: car.fee.amount, feeForTax: car.fee.amount, extras: add(charges.filter((c) => !isDealerFee(c.label))) };
  const named = charges.filter((c) => isDealerFee(c.label));
  if (named.length === 1) return { fee: named[0].amount, feeForTax: named[0].amount, extras: add(charges) - named[0].amount };
  const law = capFor(car.state ?? null, price);
  const most = law ? law.amount : null;
  return { fee: e === "low" ? 0 : most, feeForTax: e === "low" ? 0 : most ?? 0, extras: add(charges) };
}

/** The ad demands a dealer's extra and names no amount: read here in its own words, apart from lib/deal/price-terms. */
const demands = (text: string | null | undefined) => (text ?? "").split(/\n+|(?<=[.!?])\s+/).flatMap((s) => s.includes("$") || /\b(?:may|might|some|certain|select)\b/i.test(s) ? [] : s.split(/[,;]/)).some((s) => /mandatory|required|not optional|non-?negotiable|must be (?:purchased|paid)|(?:is|will be) added/i.test(s) && /package|protection|etch|nitrogen|\btint|lojack|anti-?theft|add-?ons?\b|accessor/i.test(s) && !/(?<!not )\b(?:optional|included)\b|\b(?:waived|if desired|available for|(?:no|not) (?:mandatory|required))\b/i.test(s));

/** Tax, title and registration at one end. */
function stateAt(i: MoneyInput, price: number, extra: number, e: End): Num {
  if (!i.state || !i.car.year) return unknown(e);
  const tax = vehicleTax(i.state, { taxable: price + extra, price, seller: i.car.seller === "private" ? "private" : "dealer", modelYear: i.car.year, localPct: 0, now: i.now }).lines.reduce((a, l) => a + Math.round(l.amount * 100), 0) / 100;
  if (i.state !== "NJ") return total(whole(tax), unknown(e), STATE_TAX[i.state].local ? unknown(e) : 0);
  const recent = i.car.year >= i.now.getFullYear() - 1;
  const { light, heavy } = NJ_RATES.registration;
  return whole(tax + NJ_RATES.titleFee + (recent ? light.recent : light.older) + (e === "high" ? heavy.older - light.older : 0));
}

const roomNights = (miles: number, perDay: number) => Math.max(0, Math.ceil(miles / perDay) - 1);
const nightCost = (n: number, e: End) => whole(n * (NIGHT.room + (e === "high" ? NIGHT.meals : 0)));

function routes(i: MoneyInput): { drive: Record<End, Num> | null; ship: Record<End, Num>; walk: { drive: Record<End, Num>; ship: Record<End, Num> } } {
  const look = i.prefs.inspection ?? NJ_RATES.inspection;
  const sale = i.car.state?.toUpperCase() ?? null;
  const sea = !!i.state && !!sale && sale !== i.state && ["HI", "AK"].some((s) => s === sale || s === i.state);
  if (i.away == null) {
    const none = { low: 0, high: null };
    return { drive: i.unsafe || sea ? null : { low: look.low, high: null }, ship: { low: look.low, high: null }, walk: { drive: none, ship: none } };
  }
  const away = i.away;
  const day = { low: DAY_MILES.long, high: DAY_MILES.short };
  const carTrip = (e: End) => whole(2 * away * ROAD[e] * OWN_CAR[e]) + (e === "high" ? whole(2 * away * ROAD.high * TOLL_MILE.high) : 0) + nightCost(roomNights(2 * away * ROAD[e], day[e]), e);
  const flight = (e: End) => AIR.roundTrip[e] + (e === "high" ? NIGHT.room + NIGHT.meals : 0);
  const byCar = !sea && carTrip("high") <= flight("high");
  const visit = byCar ? carTrip : flight;
  const roadHigh = away * ROAD.high;
  const guide = roadHigh < 500 ? SHIP.bands[0] : roadHigh < 1_500 ? SHIP.bands[1] : SHIP.bands[2];
  const freight = (e: End): Num => (i.shipQuote ? whole(i.shipQuote.amount) : i.prefs.perMile ? whole((away * ROAD[e] * i.prefs.perMile[e]) / 100) : sea ? unknown(e) : guide[e]);
  const ship = (e: End) => total(visit(e), look[e], freight(e));
  const walkShip = { low: visit("low"), high: visit("high") + look.high };
  if (i.unsafe || sea) return { drive: null, ship: { low: ship("low"), high: ship("high") }, walk: { drive: walkShip, ship: walkShip } };

  const taken = byCar && 2 * roadHigh <= DAY_MILES.short;
  const own = !taken && away > (i.prefs.localMiles ?? LOCAL) ? i.prefs.tripFixed : null;
  const gas = i.fuelPrice ?? GAS_YEARS.last;
  const fees = Object.values(DRIVE_OUT).map((x) => x.fee).sort((a, b) => a - b);
  const permit = (e: End) => whole(sale && sale !== i.state && DRIVE_OUT[sale] ? DRIVE_OUT[sale].fee : e === "low" ? fees[0] : fees[fees.length - 1]);
  const there = (e: End) => own ? own[e]
    : (taken ? whole(2 * away * ROAD[e] * OWN_CAR[e]) : AIR.oneWay[e]) + (e === "high" ? whole((taken ? 3 : 1) * roadHigh * TOLL_MILE.high) : 0) + nightCost(roomNights(away * ROAD[e], day[e]), e);
  const fuel = (e: End) => whole(i.mpg ? (away * ROAD[e] * gas) / i.mpg : away * ROAD[e] * OWN_CAR.low);
  const drive = (e: End) => there(e) + look[e] + permit(e) + fuel(e) + (e === "high" ? NIGHT.room + NIGHT.meals : 0);
  const home = (e: End) => (taken ? carTrip(e) : (own ? own[e] : AIR.oneWay[e]) + AIR.oneWay[e] + (e === "high" ? NIGHT.room + NIGHT.meals : 0)) + (e === "high" ? look.high : 0);
  return { drive: { low: drive("low"), high: drive("high") }, ship: { low: ship("low"), high: ship("high") }, walk: { drive: { low: home("low"), high: home("high") }, ship: walkShip } };
}

/** Five years at one end of one case. */
function fiveAt(i: MoneyInput, s: "low" | "base" | "high", e: End, bought: Num, work: Num, price: number): Num {
  const mine = i.prefs.milesPerYear;
  const yearly = mine || YEARLY_MILES[s];
  const today = i.fuelPrice ?? GAS_YEARS.last;
  const gas = s === "base" ? today : s === "low" ? (today < GAS_YEARS.low ? today : GAS_YEARS.low) : today > GAS_YEARS.high ? today : GAS_YEARS.high;
  const hybrid = i.car.hybrid === true;
  let upkeep = 0;
  for (let k = 0; k < 5; k++) {
    const nth = Math.max(1, i.now.getFullYear() - i.car.year! + 1) + k;
    const y = nth > 15 ? 15 : nth;
    const coefficient = y >= 5 ? 0.0167 + 0.00333 * (y - 5) : [0, 0, 0, 0.00333, 0.01][y];
    const middle = (hybrid ? 0.094 : 0.101) + coefficient * (hybrid ? 0.91 : 1) * Math.E ** ((i.newPrice ?? NEW_PRICE) * 0.00002);
    const fleets = 0.06 + (0.23 / 14) * (y - 1);
    upkeep += yearly * (s === "low" ? UPKEEP.cheapest : s === "base" ? middle : middle > fleets ? middle : fleets) * (11.7 / 8.94);
  }
  let renew = 0;
  if (i.state === "NJ") for (let k = 1; k <= 4; k++) renew += NJ_RATES.registration[e === "low" ? "light" : "heavy"][i.car.year! >= i.now.getFullYear() + k - 1 ? "recent" : "older"];
  const long = i.car.miles == null || i.car.miles + 5 * (mine || YEARLY_MILES.base) > TYPICAL_LIFE.miles || (i.doubts?.length ?? 0) > 0;
  const loss = s === "low" ? DECLINE.low : s === "base" ? 0.12 : DECLINE.high;
  const early = s === "high" && long;
  const back = whole(-price * (1 - loss) ** (early ? 5 - EARLY_END : 5));
  return total(bought, early ? bought : 0, work, whole((yearly * 5 * gas) / i.mpg!), whole(upkeep), whole(renew), back);
}

/** Every total that differs from what `m` says, by more than a dollar of rounding. Empty: they agree. */
export function recompute(i: MoneyInput, m: MoneyFull): Mismatch[] {
  const out: Mismatch[] = [];
  const check = (field: string, said: Num | undefined, again: Num) => {
    if ((said ?? null) === null || again === null ? (said ?? null) !== again : !(Math.abs(said! - again) <= 1)) out.push({ field, said: said ?? null, again });
  };
  const asked = m.asked.price;
  if (!asked) return [{ field: "price", said: null, again: i.price }];
  // How the number was read: with nothing said against it, the listing's price is the cash price; and a down payment never is.
  if (!m.asked.kept.length && !i.car.priceTerms?.condition && m.asked.settled) check("price", asked.low, i.price);
  const needs = i.car.priceTerms?.condition;
  if (m.asked.settled && needs && needs !== "a printed copy of the page" && !/cash price/i.test(i.car.adText ?? "")) out.push({ field: "price", said: `settled at ${asked.low}`, again: `needs ${needs}` });
  if (m.asked.kept.some((k) => k.amount === asked.low && k.kind !== "finance-price")) out.push({ field: "price", said: asked.low, again: null });

  const route = routes(i);
  const topOf = (x: Record<End, Num>) => x.high ?? Infinity;
  const only = !route.drive;
  const kind = only ? "ship" : route.drive!.high == null && route.ship.high == null ? null : topOf(route.drive!) < topOf(route.ship) || (topOf(route.drive!) === topOf(route.ship) && route.drive!.low! <= route.ship.low!) ? "drive" : "ship";
  if (m.cheaper !== kind) out.push({ field: "cheaper", said: m.cheaper, again: kind });
  const way: Record<End, Num> = kind ? route[kind]! : { low: Math.min(route.drive?.low ?? Infinity, route.ship.low!), high: null };
  for (const k of ["drive", "ship"] as const) {
    const said = m.routes.find((x) => x.kind === k);
    if (!said !== !route[k]) out.push({ field: `${k} route`, said: said ? "there" : "missing", again: route[k] ? "there" : "missing" });
    else if (said) for (const e of ["low", "high"] as const) {
      check(`${k}.${e}`, said.total[e], route[k]![e]);
      check(`${k}.walkAway.${e}`, said.walkAway[e], route.walk[k][e]);
    }
  }
  // One job named twice is paid for once, at the dearer figure.
  const jobs = [...new Set((i.work ?? []).map((w) => w.id))].map((id) => (i.work ?? []).filter((w) => w.id === id && w.amount).map((w) => w.amount!));
  const workAt = (e: End): Num => total(...jobs.map((xs): Num => (!xs.length ? unknown(e) : e === "low" ? whole(Math.max(...xs.map((x) => x.low))) : xs.some((x) => x.high == null) ? null : whole(Math.max(...xs.map((x) => x.high!))))));
  for (const e of ["low", "high"] as const) {
    const price = e === "low" ? asked.low : asked.high;
    const p = price ?? asked.low;
    const s = sellerAt(i, p, e);
    // A fee it does price isn't the package it doesn't.
    const silent = e === "high" && !s.extras && demands(i.car.adText);
    const cash = total(price == null || silent ? null : whole(price), s.fee == null ? null : whole(s.fee), whole(s.extras));
    check(`cash.${e}`, m.cash[e], cash);
    const delivered = total(cash, stateAt(i, p, s.feeForTax + s.extras, e), way[e]);
    check(`delivered.${e}`, m.delivered[e], delivered);
    const work = workAt(e);
    for (const c of ["low", "base", "high"] as const) if (i.mpg && i.mpg > 0 && i.car.year) check(`fiveYear.${c}.${e}`, m.fiveYear?.[c][e], fiveAt(i, c, e, delivered, work, asked.low));
  }
  if (!(i.mpg && i.mpg > 0 && i.car.year) && m.fiveYear) out.push({ field: "fiveYear", said: "there", again: "missing" });

  // The lines he reads have to add up to the totals that were just checked, each end and each list.
  const adds = (field: string, lines: Pick<CostLine, "amount">[], said: { low: number; high: number | null }) => {
    for (const e of ["low", "high"] as const) {
      const sum = total(...lines.map((l) => (l.amount ? l.amount[e] : unknown(e))));
      if (sum !== said[e]) out.push({ field: `${field}.${e}`, said: said[e], again: sum });
    }
  };
  for (const x of m.routes) adds(`${x.kind} lines`, x.lines, x.total);
  const used = m.routes.find((x) => x.kind === m.cheaper);
  if (used) adds("lines", [...m.lines, ...used.lines], m.delivered);
  adds("price lines", m.lines.filter((l) => ["price", "fee", "extras"].includes(l.id)), m.cash);
  for (const e of ["low", "high"] as const) check(`work.${e}`, m.work.reduce<Num>((a, l) => total(a, l.amount ? l.amount[e] : unknown(e)), 0), workAt(e));
  if (m.fiveYear && m.years) for (const c of ["low", "base", "high"] as const) adds(`fiveYear.${c} lines`, m.years[c], m.fiveYear[c]);
  return out;
}

const plain = (x: string | null | undefined) => (x ?? "").toLowerCase().replace(/plug-?in|hybrid/g, "").replace(/[^a-z0-9]/g, "");
const vin = (r: Reviewed) => (r.vin ?? r.car.vin ?? "").toUpperCase();
/** Bad news on one listing, read here from its fields alone. */
const hurt = ({ car: c }: Reviewed) => !!c.titleBranded || c.accident === "reported" || (!!c.history && (c.history.title === "branded" || !!c.history.totalLoss || !!c.history.damageReported || c.history.accidents === null || (c.history.accidents ?? 0) > 0));

/**
 * A claimed saving, doubted from the listings themselves (./comps works from its own index): is there really a market of
 * that many other cars, is nothing on record against this one, and does the arithmetic of the claim hold? It counts every
 * car that could be alike, so it can only find too few, never argue about the figure. Nothing is said without a claim.
 */
export function recheckClaim(r: Reviewed, rows: Reviewed[], m: Pick<Money, "delivered" | "comps"> & Pick<MoneyFull, "work">, now: Date): Mismatch[] {
  const c = m.comps;
  if (!c.strong) return [];
  const out: Mismatch[] = [];
  const me = vin(r);
  if (hurt(r) || (me && rows.some((x) => vin(x) === me && hurt(x)))) out.push({ field: "saving", said: "like the others", again: "bad news on record" });
  const trim = (x: Reviewed) => plain((x.car.trim ?? "").replace(/hybrid/gi, " ").trim().split(/\s+/)[0]);
  // What it runs on: the ad's word, else its VIN's record. Two cars nobody says it of aren't known to be alike, nor is one whose ad and VIN disagree.
  const runsOn = (x: Reviewed) => {
    const [ad, record] = [x.car.hybrid, x.buyer?.vin && x.buyer.spec.hybrid !== "unknown" ? x.buyer.spec.hybrid : null];
    return ad == null ? record : record && ad === (record === "none") ? null : ad;
  };
  const same = (a: ReturnType<typeof runsOn>, b: ReturnType<typeof runsOn>) => a != null && b != null && (a === true ? "hybrid" : a === false ? "none" : a) === (b === true ? "hybrid" : b === false ? "none" : b);
  const alike = new Set(rows.filter((x) => {
    const [a, b] = [x.car, r.car];
    return /^[A-Z0-9]{17}$/.test(vin(x)) && vin(x) !== me && !hurt(x) && !x.stop && !x.gone && plain(a.make) === plain(b.make) && plain(a.model) === plain(b.model) && same(runsOn(x), runsOn(r)) && (a.seller === "private") === (b.seller === "private")
      && Math.abs(a.year! - b.year!) < 2 && Math.abs(a.miles! - b.miles!) <= 20_000 && !(trim(x) && trim(r) && trim(x) !== trim(r)) && (now.getTime() - Date.parse(x.lastSeen)) / 86_400_000 <= 30;
  }).map(vin)).size;
  if (c.n < 5 || alike < c.n) out.push({ field: "cars like it", said: c.n, again: alike });
  const top = total(m.delivered.high, ...m.work.map((l) => (l.amount ? l.amount.high : null)));
  if (top == null || c.q1 == null || !(top < c.q1)) out.push({ field: "saving", said: c.q1, again: top });
  else if (c.room != null && c.room !== c.q1 - top) out.push({ field: "room", said: c.room, again: c.q1 - top });
  return out;
}

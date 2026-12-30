/**
 * What a car really costs: its cash price with the seller's required fees once, the state's charges, seeing it, having it
 * inspected and getting it home either way, then five years of keeping it (the owner's profile, sections 4 and 6). The fee
 * and tax arithmetic is the patient buyer's (lib/patient/money, lib/costs): one way to count a fee, one tax table. Each line
 * says whether it's a quote, stated, law or an estimate; what isn't known has no amount, leaves the top open, and is never
 * $0. ./recompute.ts works all of it out again on its own. Whole dollars. Pure.
 */
import { TYPICAL_DECLINE } from "@/lib/costs/ownership";
import { NJ_RATES, njFeeLines } from "@/lib/costs/nj";
import type { Fee } from "@/lib/deal/fees";
import type { MarketCar } from "@/lib/deal/market";
import { sideOf } from "@/lib/deal/offers";
import { isDealerFee, unpricedExtra } from "@/lib/deal/price-terms";
import { usd } from "@/lib/format";
import { STATES, type StateCode } from "@/lib/geo/zip";
import { beforeTrip, ROAD_FACTOR, type Amount } from "@/lib/patient/money";
import { LOCAL_MILES, type PatientPrefs } from "@/lib/patient/prefs";
import { cashPrice, type CashPrice } from "./cash";
import { AIR, DAY_MILES, DECLINE, DRIVE_OUT, EARLY_END, GAS_YEARS, NEW_PRICE, NIGHT, OWN_CAR, RATES_READ, SHIP, TOLL_MILE, TYPICAL_LIFE, UPKEEP, YEARLY_MILES, YEARS } from "./rates";
import type { CostLine, FiveYear, Money, Range, Route } from "./types";

/** Known work on this very car: a repair it needs now, or service that's overdue. One id is one job, however many lists name it. */
export type Work = { id: string; label: string; amount: Range | null; source: string | null };

export type MoneyInput = {
  /** The listing's number, and when it was read. */
  price: number | null;
  readAt: string;
  url: string;
  car: Pick<MarketCar, "year" | "seller" | "fee" | "feesIncluded" | "state" | "priceTerms" | "adText" | "hybrid" | "miles">;
  /** Where he registers it; null until his ZIP is set. */
  state: StateCode | null;
  /** Straight-line miles from home; null when either end isn't known. */
  away: number | null;
  prefs: PatientPrefs;
  /** EPA combined, from the variant the catalog confirmed; null when it isn't. */
  mpg: number | null;
  /** Today's average price of its fuel (FuelEconomy.gov); null: 2025's average, and said. */
  fuelPrice: number | null;
  now: Date;
  work?: Work[];
  /** Why it can't be driven home (an open "do not drive" recall, a failed inspection). */
  unsafe?: string | null;
  /** Evidence that five years is doubtful, in words. */
  doubts?: string[];
  /** A carrier's written price for this very car. */
  shipQuote?: { amount: number; from: string; at: string } | null;
  /** Its price when new, for the repair estimate. */
  newPrice?: number | null;
};

export type Scenario = "low" | "base" | "high";
/** `Money`, with what the open row and the report need beside it. */
export type MoneyFull = Money & {
  /** How the listing's number was read: `kept` amounts are never the cash price. */
  asked: CashPrice;
  /** Work it needs now. In the five-year cost, not in `delivered`. */
  work: CostLine[];
  /** The lines behind each five-year total. What it sells for is a negative line. */
  years: Record<Scenario, CostLine[]> | null;
  /** Why the five-year cost isn't there, or what it assumes. */
  notes: string[];
  /** Said before he plans to drive it home; null when there's nothing to say. */
  safety: string | null;
};

const r = (low: number, high: number | null = low): Range => ({ low: Math.round(low), high: high == null ? null : Math.round(high) });
export const plus = (a: Range, b: Range): Range => ({ low: a.low + b.low, high: a.high == null || b.high == null ? null : a.high + b.high });
/** Adds up lines. One without an amount adds nothing to the low end and leaves the top open. */
export const sumLines = (lines: Pick<CostLine, "amount">[]): Range => lines.reduce<Range>((s, l) => plus(s, l.amount ?? { low: 0, high: null }), { low: 0, high: 0 });

const line = (id: string, label: string, amount: Range | null, basis: CostLine["basis"], note: string, source: string | null = null): CostLine => ({ id, label, amount, basis: amount ? basis : "unknown", note, source });

/** The seller's required amounts for one listing, each once: the dealer's fee, and every other charge its ad requires. */
export function sellerFees(i: Pick<MoneyInput, "price" | "url" | "car">): { fee: Fee | undefined; charges: { label: string; amount: number }[] } {
  const side = sideOf({ price: i.price ?? 0, url: i.url, car: i.car as MarketCar }, "", null);
  const named = side.charges.filter((c) => isDealerFee(c.label));
  // The ad's own "processing fee" on a car with no fee on record is the dealer's fee: asked for once, not once and "unknown".
  if (side.fee == null && !side.private && !side.feesIncluded && i.car.fee?.source !== "included" && named.length === 1) return { fee: { amount: named[0].amount, source: "ad" }, charges: side.charges.filter((c) => c !== named[0]) };
  return { fee: i.car.fee, charges: side.charges };
}

const IDS: Record<string, { id: string; basis: CostLine["basis"] }> = {
  "Asking price": { id: "price", basis: "stated" }, "Dealer fee": { id: "fee", basis: "stated" }, "Required extras": { id: "extras", basis: "stated" },
  "Tax, title and registration": { id: "tax", basis: "law" }, "Car tax": { id: "tax", basis: "law" }, "Title and registration": { id: "registration", basis: "law" },
  "Local car tax": { id: "local-tax", basis: "law" }, "Independent inspection": { id: "inspection", basis: "estimate" },
};
const PRICE_IDS = ["price", "fee", "extras"];

/** The seller's and the state's lines, and the inspection, at the cash price's two ends (lib/patient/money `beforeTrip`). */
function linesBefore(i: MoneyInput, price: Range): CostLine[] {
  const { fee, charges } = sellerFees(i);
  // "All fees included", and a package the same ad requires on top: which is right isn't known, so it's in the top only.
  const apart = i.car.feesIncluded === true && i.car.seller !== "private" ? (i.car.priceTerms?.charges ?? []).filter((c) => !isDealerFee(c.label)) : [];
  const doubt = apart.reduce((s, c) => s + c.amount, 0);
  const at = (p: number, more = 0) => beforeTrip({ price: p, car: { ...i.car, fee }, charges: charges.reduce((s, c) => s + c.amount, 0) + more, readAt: i.readAt, state: i.state, prefs: i.prefs, now: i.now });
  const [lo, hi] = [at(price.low), at(price.high ?? price.low, doubt).filter((l) => !doubt || l.label !== "Required extras")];
  const open = price.high == null;
  const day = i.readAt.slice(0, 10);
  const lines = lo.map((l: Amount, k): CostLine => {
    const { id, basis } = IDS[l.label];
    // A price with no top has a tax with no top.
    const top = open && (id === "price" || id === "tax") ? null : hi[k].high / 100;
    const law = l.from.includes("law allows");
    const note = id === "extras" ? `${charges.map((c) => `${usd(c.amount)} ${c.label}`).join(", ")}: the ad requires ${charges.length > 1 ? "them" : "it"}` : l.status === "included" ? `${l.from}: not added again` : l.at && !law ? `${l.from}, read ${day}` : l.from;
    return line(id, l.label, l.status === "unknown" ? null : r(l.low / 100, top), law ? "law" : id === "inspection" && i.prefs.inspection ? "stated" : basis, note, id === "tax" && i.state === "NJ" ? NJ_RATES.sources.salesTax : null);
  });
  const unpriced = !doubt && !charges.length ? unpricedExtra(i.car.adText) : null;
  if (doubt) lines.push(line("extras", "Required extras", r(0, doubt), "stated", `${apart.map((c) => `${usd(c.amount)} ${c.label}`).join(", ")}: the ad says its price includes the fees and also requires this. Ask which is right`));
  else if (unpriced) lines.push(line("extras", "Required extras", null, "unknown", "The ad requires a dealer's package and doesn't give its price"));
  return lines;
}

/** Nights on the road for so many miles at the wheel. */
const nights = (low: number, high: number): Range => ({ low: Math.max(0, Math.ceil(low / DAY_MILES.long) - 1), high: Math.max(0, Math.ceil(high / DAY_MILES.short) - 1) });
const lodging = (n: Range): Range => r(n.low * NIGHT.room, n.high! * (NIGHT.room + NIGHT.meals));
const READ = `read ${RATES_READ}`;

/** Going to see a car `away` miles off and coming home: his own car or a round-trip ticket, whichever costs less at the most. */
function thereAndBack(away: number, ocean: boolean): { lines: CostLine[]; byCar: boolean } {
  const [low, high] = [2 * away, 2 * away * ROAD_FACTOR];
  const own = [
    line("visit", "Going to see it and back, in your car", r(low * OWN_CAR.low, high * OWN_CAR.high), "estimate", `The IRS mileage rates, ${READ}: running costs only, to every cost of a car`, OWN_CAR.source.href),
    line("tolls", "Tolls", r(0, high * TOLL_MILE.high), "estimate", `From no toll to the Pennsylvania Turnpike's dearest rate all the way, ${READ}`, TOLL_MILE.source.href),
    line("lodging", "Nights away", lodging(nights(low, high)), "estimate", `The federal rate for a room, and for meals, ${READ}`, NIGHT.source.href),
  ];
  const air = [
    line("visit", "Flying to see it and back", r(AIR.roundTrip.low, AIR.roundTrip.high), "estimate", `Average round-trip fares, not a fare for your dates; bags and rides aren't in it, ${READ}`, AIR.source.href),
    line("lodging", "Nights away", lodging({ low: 0, high: 1 }), "estimate", `None, or one at the federal rate, ${READ}`, NIGHT.source.href),
  ];
  const byCar = !ocean && sumLines(own).high! <= sumLines(air).high!;
  return { lines: byCar ? own : air, byCar };
}

const INSPECT_LATER = "Paid after you've seen it, and before you pay for the car";

function routesFor(i: MoneyInput, inspection: CostLine): { routes: Route[]; safety: string | null } {
  const { away } = i;
  const look = { ...inspection, note: `${inspection.note}. ${INSPECT_LATER}` };
  // Hawaii and Alaska: no road there that this knows how to cost.
  const ocean = i.state != null && !!i.car.state && i.car.state.toUpperCase() !== i.state && [i.state, i.car.state.toUpperCase()].some((s) => s === "HI" || s === "AK");
  const route = (kind: Route["kind"], lines: CostLine[], walkAway: Range): Route => ({ kind, total: sumLines(lines), lines, walkAway });
  if (away == null) {
    const why = i.state == null ? "Set your ZIP to see it" : "Where the car is isn't known";
    const open = (id: string, label: string) => line(id, label, null, "unknown", why);
    const none: Range = { low: 0, high: null };
    return {
      routes: [
        ...(i.unsafe || ocean ? [] : [route("drive", [open("visit", "Going to see it"), look, open("home", "Driving it home")], none)]),
        route("ship", [open("visit", "Going to see it and back"), look, open("transport", "Shipping it home")], none),
      ],
      safety: i.unsafe ?? null,
    };
  }
  const road = { low: away, high: away * ROAD_FACTOR };
  const visit = thereAndBack(away, ocean);
  const visitCost = sumLines(visit.lines);
  const inspectTop: Range = { low: 0, high: inspection.amount?.high ?? null };

  const band = SHIP.bands.find((b) => road.high < b.under)!;
  const mine = i.prefs.perMile;
  const transport = i.shipQuote ? line("transport", "Shipping it home", r(i.shipQuote.amount), "quote", `${i.shipQuote.from}, ${i.shipQuote.at.slice(0, 10)}`)
    : mine ? line("transport", "Shipping it home", r((road.low * mine.low) / 100, (road.high * mine.high) / 100), "stated", "Your own price a mile, not a quote for this car")
      : ocean ? line("transport", "Shipping it home", null, "unknown", "The published prices don't cover a sea crossing: get a quote")
        : line("transport", "Shipping it home", r(band.low, band.high), "estimate", `A published price range for a sedan on an open truck, not a quote, ${READ}`, SHIP.source.href);
  const ship = route("ship", [...visit.lines, look, transport], plus(visitCost, inspectTop));
  if (i.unsafe || ocean) return { routes: [ship], safety: i.unsafe ?? `Driving between ${STATES[i.state!]} and ${(STATES as Record<string, string>)[i.car.state!.toUpperCase()] ?? i.car.state} isn't worked out here` };

  // Driving it home. Near: someone takes him there and drives back. Farther: a one-way ticket.
  const helper = visit.byCar && 2 * road.high <= DAY_MILES.short;
  const fixed = !helper && away > (i.prefs.localMiles ?? LOCAL_MILES) ? i.prefs.tripFixed : null;
  const night = nights(road.low, road.high);
  const there: CostLine[] = fixed ? [line("visit", "Your ticket, night and tolls", r(fixed.low, fixed.high), "stated", "Your own figure in Settings")]
    : [
      helper ? line("visit", "Someone drives you there and goes home", visit.lines[0].amount, "estimate", visit.lines[0].note, OWN_CAR.source.href) : line("visit", "A one-way ticket there", r(AIR.oneWay.low, AIR.oneWay.high), "estimate", `Average one-way fares, not a fare for your day; bags and rides aren't in it, ${READ}`, AIR.source.href),
      line("tolls", "Tolls", r(0, road.high * (helper ? 3 : 1) * TOLL_MILE.high), "estimate", `From no toll to the Pennsylvania Turnpike's dearest rate all the way, ${READ}`, TOLL_MILE.source.href),
      line("lodging", "Nights away", lodging(night), "estimate", `The federal rate for a room, and for meals, ${READ}`, NIGHT.source.href),
    ];
  const [gas, stated] = [i.fuelPrice ?? GAS_YEARS.last, DRIVE_OUT[i.car.state?.toUpperCase() === i.state ? "" : i.car.state?.toUpperCase() ?? ""]];
  const fees = Object.values(DRIVE_OUT).map((x) => x.fee);
  const home: CostLine[] = [
    line("permit", "A temporary plate or permit", stated ? r(stated.fee) : r(Math.min(...fees), Math.max(...fees)), stated ? "law" : "estimate", stated ? `${i.car.state!.toUpperCase()}'s fee, ${READ}. Your insurer has to cover the car before you drive it` : `What ${Object.keys(DRIVE_OUT).join(", ")} charge, ${READ}; this state's own fee wasn't. Your insurer has to cover the car before you drive it`, stated?.source.href ?? null),
    i.mpg ? line("fuel", "Fuel for the drive home", r((road.low / i.mpg) * gas, (road.high / i.mpg) * gas), "estimate", `${i.mpg} MPG at $${gas.toFixed(2)} a gallon`)
      : line("fuel", "Fuel for the drive home", r(road.low * OWN_CAR.low, road.high * OWN_CAR.low), "estimate", "The IRS running-cost rate: this car's MPG isn't confirmed", OWN_CAR.source.href),
    line("contingency", "If the trip takes a day longer", r(0, NIGHT.room + NIGHT.meals), "estimate", `One more night at the federal rate. A breakdown or a tow could cost more`, NIGHT.source.href),
  ];
  const back: Range = helper ? { low: 0, high: 0 } : { low: AIR.oneWay.low, high: AIR.oneWay.high + NIGHT.room + NIGHT.meals };
  const goThere = fixed ? sumLines(there) : sumLines(helper ? visit.lines : [there[0]]);
  const drive = route("drive", [...there, look, ...home], plus(plus(goThere, back), inspectTop));
  const hours = Math.round(road.high / 55);
  return { routes: [drive, ship], safety: hours >= 4 ? `Up to about ${hours} hours at the wheel of a car you've just met: only once the inspection says it's sound, and with the shipping price ready if it isn't` : null };
}

/** The route that costs less at its most. One with no top loses to one with a top; with neither known, no choice is made. */
export function pickRoute(routes: Route[]): Route | null {
  if (routes.length < 2) return routes[0] ?? null;
  const known = routes.filter((x) => x.total.high != null);
  return known.length ? [...known].sort((a, b) => a.total.high! - b.total.high! || a.total.low - b.total.low || (a.kind < b.kind ? -1 : 1))[0] : null;
}

/** Repairs and upkeep, dollars a mile, for a car in its `age`th year (./rates `UPKEEP`). */
export function upkeepRate(s: Scenario, age: number, hybrid: boolean, newPrice: number): number {
  const u = UPKEEP;
  if (s === "low") return u.cheapest * u.toToday;
  const y = Math.min(age, u.repair.lastYear);
  const share = y <= 2 ? 0 : y === 3 ? u.repair.year3 : y === 4 ? u.repair.year4 : u.repair.year5 + u.repair.step * (y - 5);
  const base = (hybrid ? u.maintenance.hybrid : u.maintenance.gas) + share * (hybrid ? u.repair.hybrid : 1) * Math.exp(u.repair.perDollar * newPrice);
  if (s === "base") return base * u.toToday;
  const fleet = u.fleet.first + ((u.fleet.last - u.fleet.first) * (Math.min(age, u.fleet.lastYear) - 1)) / (u.fleet.lastYear - 1);
  return Math.max(base, fleet) * u.toToday;
}

/** Why five years is doubtful, in words; empty when nothing says so. Never how many miles are left. */
export function lifeDoubts(i: { miles: number | null; yearly: number; doubts?: string[] }): string[] {
  const later = i.miles == null ? null : i.miles + i.yearly * YEARS;
  return [...(i.doubts ?? []), ...(later == null ? ["Its miles aren't known"] : later > TYPICAL_LIFE.miles ? [`Five more years takes it past the ${TYPICAL_LIFE.miles.toLocaleString("en-US")} miles a typical car was driven (NHTSA, 2006). Many go further`] : [])];
}

function fiveYears(i: MoneyInput, m: { price: Range; delivered: Range; work: CostLine[] }): { fiveYear: FiveYear | null; years: MoneyFull["years"]; notes: string[] } {
  const { mpg } = i;
  if (!mpg || mpg <= 0 || !i.car.year) return { fiveYear: null, years: null, notes: [!i.car.year ? "The model year isn't known, so five years aren't worked out" : "Its EPA combined MPG isn't confirmed, so five years aren't worked out"] };
  const mine = i.prefs.milesPerYear;
  const yearly = mine ? { low: mine, base: mine, high: mine } : YEARLY_MILES;
  const today = i.fuelPrice ?? GAS_YEARS.last;
  const gas = { low: Math.min(today, GAS_YEARS.low), base: today, high: Math.max(today, GAS_YEARS.high) };
  const drop = { low: DECLINE.low, base: TYPICAL_DECLINE, high: DECLINE.high };
  const age = Math.max(1, i.now.getFullYear() - i.car.year + 1);
  const newPrice = i.newPrice ?? NEW_PRICE;
  const doubts = lifeDoubts({ miles: i.car.miles, yearly: yearly.base, doubts: i.doubts });
  const renewals = i.state === "NJ" ? Array.from({ length: YEARS - 1 }, (_, k) => new Date(Date.UTC(i.now.getFullYear() + k + 1, 6, 1))).map((now) => (["light", "heavy"] as const).map((weightClass) => njFeeLines({ modelYear: i.car.year, weightClass, financed: false, now })[1].amount)) : null;
  const lines = (s: Scenario): CostLine[] => {
    const miles = yearly[s] * YEARS;
    const upkeep = Array.from({ length: YEARS }, (_, k) => yearly[s] * upkeepRate(s, age + k, i.car.hybrid === true, newPrice)).reduce((a, b) => a + b, 0);
    const early = s === "high" && doubts.length > 0;
    return [
      line("delivered", "Buying it and getting it home", m.delivered, "estimate", "The delivered cost"),
      ...m.work,
      line("fuel", "Fuel", r((miles / mpg) * gas[s]), "estimate", `${miles.toLocaleString("en-US")} miles ÷ ${mpg} MPG × $${gas[s].toFixed(2)}`, GAS_YEARS.source.href),
      ...(renewals ? [line("renewals", `${YEARS - 1} registration renewals`, r(renewals.reduce((a, x) => a + x[0], 0), renewals.reduce((a, x) => a + x[1], 0)), "law", "New Jersey's rate, under or over 3,500 lb", NJ_RATES.sources.fees)] : []),
      line("upkeep", "Maintenance, tires and repairs", r(upkeep), "estimate", s === "low" ? "What the ten cheapest models to keep cost a mile" : s === "base" ? "A typical car of its age" : "What fleets paid for cars of its age", UPKEEP.source.href),
      // An early end: nothing back for it, and another like it bought the same way, sold when the five years are up.
      ...(early ? [line("replacement", `Another car like it after ${EARLY_END} years`, m.delivered, "estimate", `Assumed because: ${doubts.join("; ").toLowerCase()}`), line("resale", "What the second one sells for", r(-m.price.low * (1 - drop.high) ** (YEARS - EARLY_END)), "estimate", `Losing ${(drop.high * 100).toFixed(1)}% a year`, DECLINE.source.href)]
        : [line("resale", "What it sells for", r(-m.price.low * (1 - drop[s]) ** YEARS), "estimate", `Losing ${(drop[s] * 100).toFixed(1)}% a year from its price`, DECLINE.source.href)]),
    ];
  };
  const years = { low: lines("low"), base: lines("base"), high: lines("high") };
  const unresolved = ["Your own insurance quote: it isn't in any of these", ...(renewals ? [] : [i.state ? `${STATES[i.state]}'s yearly registration` : "Yearly registration: set your ZIP"]), ...(m.delivered.high == null ? ["Part of the cost of buying it: the top is open"] : [])];
  return {
    fiveYear: { low: sumLines(years.low), base: sumLines(years.base), high: sumLines(years.high), unresolved },
    years,
    notes: [
      `Low, middle and high cases, not a forecast. ${mine ? `${mine.toLocaleString("en-US")} miles a year, from your Settings.` : `${YEARLY_MILES.low.toLocaleString("en-US")}, ${YEARLY_MILES.base.toLocaleString("en-US")} and ${YEARLY_MILES.high.toLocaleString("en-US")} miles a year: add yours in Settings.`} A cash purchase: no loan.`,
      ...(i.newPrice ? [] : [`Repairs are scaled to a car that cost ${usd(NEW_PRICE)} new, an assumption.`]),
      ...doubts,
    ],
  };
}

const NO_COMPS: Money["comps"] = { n: 0, q1: null, median: null, range: null, asOf: null, basis: "asks", strong: false, text: "Not compared with other cars yet." };

/** Everything but the comparison with other cars (./comps). Null only when the listing gives no cash price: then nothing after it means anything. */
export function moneyFor(i: MoneyInput): MoneyFull | null {
  const asked = cashPrice({ price: i.price, text: i.car.adText, terms: i.car.priceTerms, now: i.now });
  if (!asked.price) return null;
  const before = linesBefore(i, asked.price);
  const inspection = before.find((l) => l.id === "inspection")!;
  const lines = before.filter((l) => l !== inspection);
  const { routes, safety } = routesFor(i, inspection);
  const cash = sumLines(lines.filter((l) => PRICE_IDS.includes(l.id)));
  const own = sumLines(lines);
  const best = pickRoute(routes);
  const delivered = plus(own, best ? best.total : { low: Math.min(...routes.map((x) => x.total.low)), high: null });
  const work = [...(i.work ?? []).reduce((by, w) => {
    const had = by.get(w.id);
    const amount = !had ? w.amount : had.amount && w.amount ? { low: Math.max(had.amount.low, w.amount.low), high: had.amount.high == null || w.amount.high == null ? null : Math.max(had.amount.high, w.amount.high) } : had.amount ?? w.amount;
    return by.set(w.id, { ...w, amount });
  }, new Map<string, Work>()).values()].map((w) => line(`work:${w.id}`, w.label, w.amount && r(w.amount.low, w.amount.high), "estimate", "Work it needs now, counted once", w.source));
  return { cash, delivered, lines, routes, cheaper: best?.kind ?? null, ...fiveYears(i, { price: asked.price, delivered, work }), comps: NO_COMPS, asked, work, safety };
}

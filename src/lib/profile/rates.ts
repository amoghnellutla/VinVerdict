/**
 * The outside numbers the nationwide profile's money uses, each with the page it's from and the day it was read. Facts
 * only: the arithmetic is in ./money.ts, and written a second time, on its own, in ./recompute.ts. The states' car taxes
 * and the dealer-fee limits stay where they are (lib/costs, lib/deal/fees). No Kelley Blue Book figure is used. Pure.
 */
import type { SourceRef } from "@/lib/sources";

export const RATES_READ = "2026-12-27";

const src = (name: string, href: string): SourceRef => ({ name, href });

/**
 * Driving his own car, in dollars a mile. Low: the medical and moving rate, "based on only the variable costs"; high: the
 * business rate, "the fixed and variable costs". Both from July 1, 2026. Tolls aren't in either.
 */
export const OWN_CAR = { low: 0.235, high: 0.76, source: src("IRS: standard mileage rates, July to December 2026", "https://www.irs.gov/tax-professionals/standard-mileage-rates") } as const;

/** A night away: the federal standard rate for a room, and for a day's meals. Before the room's taxes; big cities cost more. Oct 2026 to Sep 2027. */
export const NIGHT = { room: 113, meals: 68, source: src("GSA per diem bulletin FTR 27-01", "https://www.gsa.gov/policy-regulations/regulations/federal-travel-regulation/ftr-and-related-files/gsa-per-diem-bulletin-ftr-2701") } as const;

/**
 * Domestic air fares: the average one-way ticket was $312 and the average round trip $549 (2nd quarter 2026, taxes in,
 * bags out). bts.gov refuses automated reads, so those two were read in a search index; the airport averages are from the
 * Transtats page. The range is that average at the cheapest and dearest of the large airports read there (Fort Lauderdale
 * $321.04 and Los Angeles $499.60, where the whole country averages $445.26). Averages: one day's fare can be outside them.
 */
export const AIR = { oneWay: { low: 225, high: 350 }, roundTrip: { low: 396, high: 616 }, source: src("U.S. DOT, Bureau of Transportation Statistics: average domestic air fares", "https://www.transtats.bts.gov/AverageFare/") } as const;

/** The dearest usual way to pay by the mile: twice the $0.073 E-ZPass rate, for Toll By Plate, on the Pennsylvania Turnpike (2026). Many ways have no toll. */
export const TOLL_MILE = { high: 0.146, source: src("Pennsylvania Turnpike: 2026 toll rates", "https://www.paturnpike.com/media-center/pa-turnpike-blog/details/blog/2025/07/01/understanding-the-pa-turnpike-s-2026-toll-rates") } as const;

/** What a running sedan costs to ship on an open truck, by road miles. A published guide (updated 2026-12-22), never a quote; its longest band is "$3,000+". */
export const SHIP = {
  bands: [{ under: 500, low: 540, high: 900 }, { under: 1_500, low: 700, high: 1_500 }, { under: Infinity, low: 1_050, high: 3_000 }],
  source: src("FreightWaves: cost to ship a car (standard sedan, 2026)", "https://www.freightwaves.com/checkpoint/cost-to-ship-car/"),
} as const;

/** What a state charges someone from another state for the plate or permit to drive a car home, from its own office. */
export const DRIVE_OUT: Record<string, { fee: number; source: SourceRef }> = {
  NJ: { fee: 5, source: src("NJ MVC: temporary registration for non-residents", "https://www.nj.gov/mvc/vehicles/tempnonres.htm") },
  NY: { fee: 12.5, source: src("NY DMV: in-transit permits", "https://dmv.ny.gov/registration/in-transit-vehicle-permits-temporary-registrations") },
  CT: { fee: 21, source: src("Connecticut DMV: in-transit registration", "https://portal.ct.gov/dmv/vehicle-services/get-temporary-registration/in-transit-registration") },
};

/** Regular gas, U.S. average for the year, dollars a gallon: the cheapest and dearest of 2021 to 2025, and 2025. */
export const GAS_YEARS = { low: 3.008, high: 3.951, last: 3.097, source: src("EIA: U.S. regular gasoline prices by year", "https://www.eia.gov/dnav/pet/pet_pri_gnd_dcus_nus_a.htm") } as const;

/**
 * Upkeep in dollars a mile, in 2019 to 2020 money, from Argonne National Laboratory's cost-of-ownership report (ANL/ESD-21/4):
 * - `cheapest`: the average of the ten models that cost least to keep over 150,000 miles (section 3.5.2);
 * - scheduled maintenance by powertrain (table 3.16), and repairs by the car's age, equations 3.12 and 3.13:
 *   coefficient × 0.91 for a hybrid × e^(0.00002 × its price new). The coefficient is 0 for years 1 and 2, 0.00333 in year 3,
 *   0.010 in year 4, 0.0167 in year 5 and 0.00333 more each year after, to year 15;
 * - `fleet`: what fleets really paid for gasoline cars, $0.06 in year 1 to $0.29 in year 15, "roughly linear" (figure 3.24).
 * `toToday` brings them to 2026: AAA's average for maintenance, repair and tires went from 8.94 to 11.7 cents a mile.
 */
export const UPKEEP = {
  cheapest: 0.066,
  maintenance: { gas: 0.101, hybrid: 0.094 },
  repair: { year3: 0.00333, year4: 0.01, year5: 0.0167, step: 0.00333, hybrid: 0.91, perDollar: 0.00002, lastYear: 15 },
  fleet: { first: 0.06, last: 0.29, lastYear: 15 },
  toToday: 11.7 / 8.94,
  source: src("Argonne National Laboratory: total cost of ownership (ANL/ESD-21/4)", "https://afdc.energy.gov/files/u/publication/total_cost_of_ownership_quantification.pdf"),
  today: src("AAA: Your Driving Costs 2026 fact sheet", "https://newsroom.aaa.com/wp-content/uploads/2026/09/AAA_YDC-Fact-Sheet_2026.pdf"),
} as const;
/** The price new those repair costs scale with, when the car's own isn't known. An assumption, and said as one. */
export const NEW_PRICE = 25_000;

/**
 * How much value a car loses a year. Over five years the sedan that held up best lost 22.9%, the average car 41.8% and the
 * worst sedan 61.6% (cars sold March 2025 to February 2026): 5.1% and 17.4% a year. The middle is VinVerdict's own 12%
 * (lib/costs/ownership), a little harder than that study's average. Older cars can do worse or better.
 */
export const DECLINE = { low: 0.051, high: 0.174, source: src("iSeeCars: five-year depreciation, 2026 study", "https://www.iseecars.com/cars-that-hold-their-value-study") } as const;

/** Miles a typical passenger car is driven before it's scrapped. From 2006, and today's cars often go further: a reason for doubt, never a car's own limit. */
export const TYPICAL_LIFE = { miles: 152_137, source: src("NHTSA: vehicle survivability and travel mileage schedules (DOT HS 809 952)", "https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/809952") } as const;

/** Miles a year when he hasn't said: the middle is VinVerdict's own (lib/costs/running); the others are assumptions either side. */
export const YEARLY_MILES = { low: 10_000, base: 12_000, high: 15_000 } as const;
export const YEARS = 5;
/** With five years in doubt, the high case has the car last this many and be replaced by another like it. An assumption. */
export const EARLY_END = 3;

/** A day at the wheel, in road miles: 11 hours (the federal limit for truck drivers) or 8, at 55 mph. */
export const DAY_MILES = { long: 605, short: 440 } as const;

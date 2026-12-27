/**
 * Deep-report corpus, case 1: the 2017 Honda Accord Hybrid Touring at Priority One Coastal (Newport, NC), $9,995,
 * 192,910 miles, deep-checked by Auto search on 2026-12-23 (the check Amogh called "0% useful").
 *
 * Recorded, not invented: the dealer page's words (read 2026-12-23), the deep check's own answer (MarketCheck history:
 * for sale 2 separate times since 2020-10-27; the four seller names it gave; the price check's fair range), NHTSA's
 * decode, both recalls and the complaint counts (api.nhtsa.gov, 2026-12-23), and what the listing's 23 readable photos
 * show (looked at by hand: worn driver's seat and wheel, hazy headlights, no odometer reading). The history records'
 * miles and prices weren't in the answer, so they're left out (null), not guessed.
 */

import type { HistoryRecord } from "@/lib/history/parse";
import type { Recall } from "@/lib/nhtsa/parse";
import type { PhotoRead } from "@/lib/ai/photo-read";
import { summarizeHistory } from "@/lib/history/summary";
import { fitCheck, type FitCar } from "@/lib/rules/rules";
import { photoFindings } from "@/lib/ai/photo-read";
import { readPage } from "./page";
import type { Alt, ReportInput } from "./report";

export const URL = "https://www.priorityonecoastal.com/Inventory/Details/7bfdc538-d1dc-4b80-9f32-52221523f158";
export const VIN = "JHMCR6F76HC002158";
export const NOW = new Date("2026-12-23T07:14:12Z");

export const PAGE_TEXT = `(252) 773-0100 | Priorityonecoastal@gmail.com
Priority One Coastal
2017 Honda Accord Hybrid Touring Sedan
Price $9,995
Vehicle Price $10,995 $9,995
192,910 miles
Special price -$1,000
Price excludes tax, title, and registration fees.
Engine 2.0L I4 Gas/Electric Hybrid 212hp  Drivetrain Front Wheel Drive  Trim Touring
Exterior Color Grey  Interior Color Black  Stock# 002158  VIN JHMCR6F76HC002158
2017 HONDA ACCORD HYBRID TOURING – LUXURY, INCREDIBLE GAS MILEAGE & VALUE!
This Accord comes with a CLEAN CARFAX, NO ACCIDENTS, AND TWO-OWNER HISTORY! Even better, it's priced BELOW MARKET VALUE AND UNDER RETAIL!
- Clean CARFAX – NO ACCIDENTS!
- Two-Owner History
- Black Leather Interior
- Power Sunroof
- Touchscreen Radio
- Backup Camera
BUY HERE PAY HERE AVAILABLE! Need an alternative to traditional bank financing? Ask us about our Buy Here Pay Here program!
Priority One Coastal 2624 Highway 24, Newport, NC 28570 (252) 773-0100
Adaptive cruise control  Driver seat - heated  Rear seat - heated  Remote engine start/cabin preconditioning  Smartphone integration - Apple CarPlay  Navigation system - voice operated  Blind spot safety - camera display`;

const rec = (firstSeen: string, lastSeen: string, sellerName: string, city: string | null, state: string | null, price: number | null = null): HistoryRecord => ({
  firstSeen, lastSeen, price, miles: null, sellerType: "dealer", sellerName, city, state, host: null, url: null, isNew: false,
});

/** The deep check's history, as far as its answer gave it: 2020 at Priority Auto Group stores, then now. */
export const HISTORY: HistoryRecord[] = [
  rec("2020-10-27", "2020-11-20", "Priority Toyota Hampton", "Hampton", "VA"),
  rec("2020-10-28", "2020-11-20", "Priority Chevrolet Newport News", "Newport News", "VA"),
  rec("2020-10-29", "2020-11-20", "Priority Acura", "Chesapeake", "VA"),
  rec("2020-10-30", "2020-11-20", "Priority Auto Group", "Chesapeake", "VA"),
  rec("2026-11-20", "2026-12-05", "Priority One Coastal", "Newport", "NC", 10_995),
  rec("2026-12-06", "2026-12-23", "Priority One Coastal", "Newport", "NC", 9_995),
];

export const RECALLS: Recall[] = [
  {
    campaign: "23V858000", component: "FUEL SYSTEM, GASOLINE:DELIVERY:FUEL PUMP", reportDate: "2023-12-19", parkIt: false, parkOutside: false,
    summary: "Honda (American Honda Motor Co.) is recalling certain 2013-2023 Honda Accord, Civic Coupe, Civic Sedan, Civic Hatchback, Civic Type R, CR-V, HR-V, Ridgeline, Odyssey, Acura ILX, MDX, MDX Hybrid, RDX, RLX, TLX, 2019-2022 Honda Insight, Passport, 2020 Honda CR-V Hybrid, 2018-2019 Honda Clarity PHEV, Fit, and 2015-2020 Honda Accord Hybrid, Pilot, Acura NSX vehicles.  The fuel pump inside the fuel tank may fail.",
    consequence: "Fuel pump failure can cause an engine stall while driving, increasing the risk of a crash.",
    remedy: "Dealers will replace the fuel pump module, free of charge.  Owner letters were mailed September 6, 2024.",
  },
  {
    campaign: "26V332000", component: "AIR BAGS:SENSOR:OCCUPANT CLASSIFICATION:FRONT PASSENGER", reportDate: "2026-05-22", parkIt: false, parkOutside: false,
    summary: "Honda (American Honda Motor Co.) is recalling certain 2018-2021, 2023 Acura TLX, 2017-2022 Accord Hybrid, and 2016-2022 Accord vehicles. The front passenger seat weight sensor may crack and short circuit, which can cause the air bags to deploy unintentionally during a crash.",
    consequence: "Air bags that deploy unintentionally during a crash increase the risk of injury.",
    remedy: "Dealers will replace the seat weight sensors, free of charge. Owner notification letters were mailed July 7, 2026.",
  },
];

export const COMPLAINTS = { total: 45, top: [{ component: "SERVICE BRAKES", count: 15 }, { component: "ELECTRICAL SYSTEM", count: 9 }, { component: "ENGINE", count: 6 }] };

const read = (n: number, shows: PhotoRead["shows"], signs: PhotoRead["signs"] = []): PhotoRead => ({ n, shows, signs, lights: [], odometer: null, vin: null });
/** Eight photos as the vision read would give them: the wear seen by hand, no odometer reading, no VIN photo. */
export const PHOTO_READS: PhotoRead[] = [
  read(1, "exterior"),
  read(2, "interior", [{ key: "worn_interior", where: "interior" }]),
  read(3, "exterior", [{ key: "hazy_headlights", where: "front" }]),
  read(4, "dashboard"),
  read(5, "interior"),
  read(6, "exterior"),
  read(7, "engine"),
  read(8, "exterior"),
];

/** Cars Auto search had found the same day (peeked on their pages 2026-12-23). */
export const ALTERNATIVES: Alt[] = [
  { name: "2019 Honda Accord Hybrid", url: "https://www.cargurus.com/Cars/listing/459973796", year: 2019, miles: 184_506, price: 11_095, cost: 11_095, feesIn: true, tier: "good", note: "Price includes fees" },
  { name: "2017 Honda Accord Hybrid Touring", url: "https://www.cargurus.com/Cars/listing/467558392", year: 2017, miles: 177_633, price: 11_496, cost: 11_496, feesIn: true, tier: "good", note: "Price includes fees" },
];

export const VERDICT = {
  decision: "closer-look" as const,
  headline: "This car has very high mileage and an expired hybrid battery warranty.",
  reasons: [
    "Accident history remains unknown and needs a history report to be checked.",
    "The hybrid battery warranty is past Honda's 8-year/100,000-mile term at 192,910 miles.",
    "The car has 192,910 miles, which is very high for its age and suggests heavy prior use.",
  ],
  changeMind: ["Verify clean accident history via Carfax or AutoCheck", "Confirm a battery health test shows good capacity"],
  by: "ai" as const,
};

export const MONEY = { low: 9_800, high: 13_200, likely: 11_500, confidence: "low" as const, basis: "the VIN price check (similar cars: low confidence, few comparable cars have miles like this one)", label: "Good deal", open: 9_500, walkAway: 10_000, leverage: null };

/** The whole report input for this car, as the deep check gathers it (his rules: under $15,000, clean title, no accidents). */
export function accordInput(over: Partial<ReportInput> = {}): ReportInput {
  const fit: FitCar = {
    year: 2017, make: "HONDA", model: "Accord", hybrid: true, price: 9_995, fee: null, color: "gray",
    title: { status: "clean", from: "the ad says so" }, accident: { status: "unknown", from: null },
  };
  return {
    key: "priorityonecoastal.com/Inventory/Details/7bfdc538", url: URL, name: "2017 Honda Accord Hybrid Touring", price: 9_995, miles: 192_910, vin: VIN, at: NOW.toISOString(),
    car: { year: 2017, make: "HONDA", model: "Accord", trim: "Touring", hybrid: true, color: "Grey", plant: "Sayama, Japan", vinOk: true, decodedTrim: "Hybrid Touring", decoded: true },
    seller: { name: "Priority One Coastal", kind: "dealer", city: "Newport", state: "NC" },
    rules: fitCheck({ maxAsking: 15_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, fit).items,
    verdict: VERDICT, money: MONEY, history: summarizeHistory(HISTORY, NOW), recalls: RECALLS, complaints: COMPLAINTS,
    battery: { text: "Hybrid battery warranty: past Honda's 8-year/100,000-mile term (192,910 miles is 92,910 past its 100,000-mile limit)", over: true, href: "https://hondanews.com/en-US/releases/2017-honda-accord-hybrid-press-kit-powertrain" },
    breaks: [], checklist: ["Hybrid battery: ask for a health reading (state of health) from a Honda dealer's scan tool"], stops: [],
    page: readPage(PAGE_TEXT, []),
    photos: { total: 24, reads: PHOTO_READS, findings: photoFindings(PHOTO_READS, { miles: 192_910, vin: VIN }) },
    alternatives: ALTERNATIVES, buyerState: "NC", gaps: [], now: NOW,
    ...over,
  };
}

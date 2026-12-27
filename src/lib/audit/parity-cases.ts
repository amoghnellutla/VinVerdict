/**
 * One car's facts, given to both ways into VinVerdict: pasted into the check, and read off its listing by Auto Search.
 * `is` is what a careful buyer says from the facts, written by hand before either way read them (2026-12-26, the
 * independent check), never taken from VinVerdict's output. Invented dealers and cars. The clock is Dec 26, 2026, 1 PM
 * New York; the search is a 2018-2024 Camry Hybrid, at most $18,000 and 120,000 miles; similar cars ask $16,000.
 */
import { synth } from "./hard-pages";

export const NOW = new Date("2026-12-26T18:00:00Z");
const TODAY = "2026-12-26T12:00:00Z";

/** `pick`: recommend it. `checking`: something is missing. `review`: bad news to ask about. `out`: skip it, or not in the search. `gone`: may not be for sale. */
export type Car = "pick" | "checking" | "review" | "out" | "gone";
/** The pasted check has no "pick": `stop` = a serious warning, `ask` = something to settle that the page itself shows, `clear` = no bad news in it. */
export type Manual = "stop" | "ask" | "clear";
export type Case = {
  id: string;
  /** The page's own lines, the site's history section, and what's printed below the car. */
  page: string[];
  history?: string[];
  below?: string[];
  url?: string;
  vin: string | null;
  /** NHTSA's answer for the VIN; "down" when it doesn't answer. */
  nhtsa: { year: number; make: string; model: string } | "down" | null;
  lastSeen?: string;
  /** His pasted report, his Not interested, or the page found taken down: Auto Search only, unless the report is given to both. */
  report?: { accidents: number; title: "clean"; asOf: string };
  passed?: true;
  gone?: true;
  /** The same VIN on another site: its page. */
  other?: { page: string[]; firstSeen: string };
  maxPrice?: number;
  is: { car: Car; manual: Manual | null; price: number | null; miles: number | null; accident: "none" | "reported" | "unknown"; title: "clean" | "branded" | "unknown" };
  why: string;
};

const vin = (n: number) => synth(`4T1B31HK0LU${600_000 + n}`);
const camry = { year: 2020, make: "Toyota", model: "Camry" };
const clean = ["Vehicle history data provided by AutoCheck on 12/20/2026", "No accidents reported", "1 Owner", "Personal use", "Clean title"];
/** A dealer page for one car, with the lines a case changes. */
const dealer = (n: number, o: { price?: string; miles?: string | null; fees?: string | null; vin?: string | null; more?: string[] } = {}) => [
  "2020 Toyota Camry Hybrid LE", o.price ?? "$14,200", ...(o.fees === null ? [] : [o.fees ?? "Price includes all dealer fees"]), ...(o.miles === null ? [] : [o.miles ?? "64,200 miles"]),
  ...(o.vin === null ? [] : [`VIN: ${o.vin ?? vin(n)}`]), "Stock number: BR2045", "Exterior: Celestial Silver", "Interior: Ash cloth", "Drivetrain: Front-wheel drive", "Engine: 2.5L four-cylinder hybrid", "Transmission: CVT",
  "Sold by Brookfield Motors", "Trenton, NJ", ...(o.more ?? []),
  "Features: Apple CarPlay, backup camera, lane departure warning, adaptive cruise control, dual-zone climate control, power driver seat, alloy wheels, LED headlights, keyless entry and push-button start.",
  "Come see this Camry at our showroom. We are open Monday to Saturday, 9 AM to 7 PM. Bring your mechanic: inspections are welcome before you buy.",
  "All vehicles are inspected by our service team. Ask for the inspection sheet when you visit, and for a copy of the service records we have on file.",
];
const base = { price: 14_200, miles: 64_200, accident: "none", title: "clean" } as const;

export const CASES: Case[] = [
  { id: "clean", page: dealer(1), history: clean, vin: vin(1), nhtsa: camry, is: { car: "pick", manual: "clear", ...base }, why: "Everything is there: a dated clean report, a matched VIN, fees in the price." },
  { id: "marketplace-with-others-below", page: dealer(2), history: clean, vin: vin(2), nhtsa: camry, below: ["Similar cars to consider", "2019 Toyota Camry Hybrid XLE", "$15,900", "81,000 miles", "2 accidents reported", "2018 Honda Accord", "$12,500", "Salvage title"],
    is: { car: "pick", manual: "clear", ...base }, why: "The accidents and the salvage title are other cars'." },
  { id: "marketplace-menu-above", page: ["New", "2026 Toyota Camry from $29,000", "2026 Toyota RAV4 from $31,900", "Specials", "Service", ...dealer(3)], history: clean, vin: vin(3), nhtsa: camry, is: { car: "pick", manual: "clear", ...base }, why: "The menu's new cars aren't this car." },
  { id: "accidents-in-report", page: dealer(4), history: ["Vehicle history data provided by AutoCheck on 12/20/2026", "2 accidents reported", "2 Owners", "Clean title"], vin: vin(4), nhtsa: camry, is: { car: "review", manual: "ask", ...base, accident: "reported" }, why: "Two accidents, severity unknown." },
  { id: "accident-only-in-words", page: dealer(5, { more: ["Seller's notes: minor accident in 2022, rear bumper replaced."] }), history: clean, vin: vin(5), nhtsa: camry, is: { car: "review", manual: "ask", ...base, accident: "reported" }, why: "The seller says an accident, the report says none: they disagree." },
  { id: "rebuilt-in-words", page: dealer(6, { more: ["This car has a rebuilt title."] }), vin: vin(6), nhtsa: camry, is: { car: "out", manual: "stop", ...base, accident: "unknown", title: "branded" }, why: "A branded title." },
  { id: "salvage-in-report", page: dealer(7), history: ["Vehicle history data provided by AutoCheck on 12/20/2026", "No accidents reported", "Salvage title"], vin: vin(7), nhtsa: camry, is: { car: "out", manual: "stop", ...base, title: "branded" }, why: "A branded title in the history section." },
  { id: "total-loss-in-report", page: dealer(8), history: ["Vehicle history data provided by Carfax on 12/20/2026", "Total loss reported", "1 Owner"], vin: vin(8), nhtsa: camry, is: { car: "out", manual: "stop", ...base, accident: "unknown", title: "unknown" }, why: "An insurer paid it out." },
  { id: "vin-of-another-car", page: dealer(9), history: clean, vin: vin(9), nhtsa: { year: 2014, make: "Nissan", model: "Altima" }, is: { car: "out", manual: "stop", ...base }, why: "The VIN is a 2014 Altima's." },
  { id: "bad-check-digit", page: dealer(10, { vin: vin(10).slice(0, 8) + (vin(10)[8] === "5" ? "6" : "5") + vin(10).slice(9) }), history: clean, vin: null, nhtsa: null, is: { car: "out", manual: "stop", ...base }, why: "No real car has this VIN: mistyped or made up." },
  { id: "decoder-down", page: dealer(11), history: clean, vin: vin(11), nhtsa: "down", is: { car: "checking", manual: "clear", ...base }, why: "NHTSA didn't answer: unknown, not bad." },
  { id: "over-miles", page: dealer(12, { miles: "148,300 miles" }), history: clean, vin: vin(12), nhtsa: camry, is: { car: "out", manual: "clear", ...base, miles: 148_300 }, why: "Over the search's miles. The pasted check has no search to hold it to." },
  { id: "required-package", page: dealer(13, { fees: "Price does not include the required $1,995 protection package" }), history: clean, vin: vin(13), nhtsa: camry, maxPrice: 15_000, is: { car: "review", manual: "ask", ...base }, why: "$14,200 plus $1,995 is over the $15,000 limit." },
  { id: "finance-price", page: dealer(14, { fees: "Price requires financing with the dealer" }), history: clean, vin: vin(14), nhtsa: camry, is: { car: "checking", manual: "ask", ...base }, why: "The cash price isn't given." },
  { id: "fees-not-said", page: dealer(15, { fees: null }), history: clean, vin: vin(15), nhtsa: camry, is: { car: "checking", manual: "clear", ...base }, why: "The dealer's fees aren't stated." },
  { id: "no-history", page: dealer(16), vin: vin(16), nhtsa: camry, is: { car: "checking", manual: "clear", ...base, accident: "unknown", title: "unknown" }, why: "No accident or title record at all." },
  { id: "seller-says-clean", page: dealer(17, { more: ["Clean title, no accidents."] }), vin: vin(17), nhtsa: camry, is: { car: "checking", manual: "clear", ...base }, why: "Only the seller's word." },
  { id: "old-report", page: dealer(18), history: ["Vehicle history data provided by AutoCheck on 09/02/2026", "No accidents reported", "Clean title"], vin: vin(18), nhtsa: camry, is: { car: "checking", manual: "clear", ...base }, why: "The report is almost four months old." },
  { id: "stale-listing", page: dealer(19), history: clean, vin: vin(19), nhtsa: camry, lastSeen: "2026-12-23T12:00:00Z", is: { car: "checking", manual: null, ...base }, why: "Not confirmed for three days. A paste is read now." },
  { id: "private-no-report", url: "https://www.facebook.com/marketplace/item/900000020/", vin: vin(20), nhtsa: camry,
    page: ["2020 Toyota Camry Hybrid LE", "$14,200", "Listed 2 days ago in Edison, NJ", "About this vehicle", "Driven 64,200 miles", "Automatic transmission", "Exterior color: Silver", "This vehicle has no significant damage or persistent problems.", "Seller's description",
      `Selling my Camry Hybrid, I bought a van. VIN ${vin(20)}. Clean title in my name, in hand. New tires in the spring, oil changed every 5,000 miles, all receipts kept. No accidents. You can see it any evening after 6 or on the weekend at my house, and bring a mechanic if you like. No trades. Price is a little flexible in person. It has the smart key, both keys, all-weather mats and the original manual. The hybrid battery was tested at the dealer in October and passed.`, "Seller information", "Joined Facebook in 2011"],
    is: { car: "checking", manual: "clear", ...base }, why: "A plain private sale, with only the seller's word." },
  { id: "private-wire-and-ship", url: "https://www.facebook.com/marketplace/item/900000021/", vin: vin(21), nhtsa: camry,
    page: ["2020 Toyota Camry Hybrid LE", "$14,200", "Listed 2 days ago in Edison, NJ", "About this vehicle", "Driven 64,200 miles", "Automatic transmission", "Seller's description",
      `Camry Hybrid in great shape. VIN ${vin(21)}. I am deployed overseas so you can not see the car. Send a deposit by wire transfer or gift cards and my shipping company brings it to your door in five days, with a ten day return period. The car is already packed at the shipping company's warehouse. The title comes with the car. Please write to me by email only, I can not take calls here on the base. The first deposit holds it, many people are asking about it, so do not wait.`, "Seller information", "Joined Facebook in 2026"],
    is: { car: "out", manual: "stop", ...base, accident: "unknown", title: "unknown" }, why: "A wire, gift cards, no viewing, shipping only." },
  { id: "no-vin", page: dealer(22, { vin: null }), history: clean, vin: null, nhtsa: null, is: { car: "checking", manual: "ask", ...base }, why: "No VIN: nothing can be matched." },
  { id: "no-miles", page: dealer(23, { miles: null }), history: clean, vin: vin(23), nhtsa: camry, is: { car: "out", manual: "clear", ...base, miles: null }, why: "A search with a miles limit can't take a car that shows none." },
  { id: "no-price", page: dealer(24, { price: "Call for price" }), history: clean, vin: vin(24), nhtsa: camry, is: { car: "out", manual: "clear", ...base, price: null }, why: "An offer with no price isn't one yet." },
  { id: "vin-only", page: [vin(25)], vin: vin(25), nhtsa: camry, is: { car: "out", manual: "clear", price: null, miles: null, accident: "unknown", title: "unknown" }, why: "A VIN alone is no offer." },
  { id: "his-report-accident", page: dealer(26), vin: vin(26), nhtsa: camry, report: { accidents: 1, title: "clean", asOf: "2026-12-24" }, is: { car: "review", manual: "ask", ...base, accident: "reported" }, why: "The report he attached shows an accident." },
  { id: "his-report-clean", page: dealer(27), vin: vin(27), nhtsa: camry, report: { accidents: 0, title: "clean", asOf: "2026-12-24" }, is: { car: "pick", manual: "clear", ...base }, why: "The report he attached names this VIN and is clean." },
  { id: "taxi", page: dealer(28), history: ["Vehicle history data provided by AutoCheck on 12/20/2026", "No accidents reported", "Taxi use reported", "Clean title"], vin: vin(28), nhtsa: camry, is: { car: "review", manual: "ask", ...base }, why: "It was a taxi: ask when and for how long." },
  { id: "miles-went-down", page: dealer(29), history: clean, vin: vin(29), nhtsa: camry, other: { page: dealer(29, { miles: "97,800 miles" }), firstSeen: "2026-11-01T12:00:00Z" }, is: { car: "review", manual: null, ...base }, why: "The same VIN had more miles in November. One pasted page can't show it." },
  { id: "far-over-market", page: dealer(30, { price: "$17,900" }), history: clean, vin: vin(30), nhtsa: camry, is: { car: "out", manual: null, ...base, price: 17_900 }, why: "Over what similar cars ask. The pasted check wasn't given the market." },
  { id: "too-cheap", page: dealer(31, { price: "$6,900" }), history: clean, vin: vin(31), nhtsa: camry, is: { car: "out", manual: null, ...base, price: 6_900 }, why: "Under half of what similar cars ask. The pasted check wasn't given the market." },
  { id: "taken-down", page: dealer(32), history: clean, vin: vin(32), nhtsa: camry, gone: true, is: { car: "gone", manual: null, ...base }, why: "Its page is gone." },
  { id: "not-interested", page: dealer(33), history: clean, vin: vin(33), nhtsa: camry, passed: true, is: { car: "out", manual: null, ...base }, why: "He said Not interested." },
];
export const seenAt = (c: Case) => c.lastSeen ?? TODAY;
export const urlOf = (c: Case) => c.url ?? `https://brookfield-motors.example.com/inventory/${c.id}`;

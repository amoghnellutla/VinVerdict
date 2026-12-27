/**
 * Best so far must earn its place (Amogh, 2026-12-24): the Westchester, IL 2014 Camry Hybrid XLE, VIN
 * 4T1BD1FK2EU110362, was #2 on Best so far with a green clean-title tag and 1 of 3 checks done, while its TrueCar
 * listing's AutoCheck summary (dated Oct 24, 2026) reported 4 accidents, 2 owners, a clean title and personal use.
 *
 * Observed live (Dec 23-24): TrueCar's search card gave a "Clean title" badge only; the listing page, read once on Dec 24
 * (fixtures/truecar-110362.txt, the facts of the page the collector sent, cut to what these tests need; the one other car is made up), has no history for this car
 * in its text, only a "Recommended for you" row of other cars with their own "No accidents" / "Clean title" badges and
 * the AutoCheck footnote; a second load got TrueCar's bot check. Simulated here (marked): the page's history section
 * once it is read, the Cars.com listing of the same VIN, later re-reads, and the comparison cars.
 *
 * The path is the real one: a card and pages become cars (`cardToCar`), are merged into what's stored the way the
 * collector route saves them (`keepPageReads`), reviewed (`reviewFound`), ranked (`bestAcross`), and sent to the phone
 * (`phoneNotes` over `runView`). Nothing special-cases this VIN.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import type { MarketCar } from "@/lib/deal/market";
import { readHistoryFacts } from "@/lib/evidence/history-facts";
import { vinCheckDigit } from "@/lib/vin";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { bestAcross } from "./best";
import { carReport, reviewCard } from "./car-report";
import { decide, twinsByVin } from "./eligibility";
import { allDeep, deepOk, withReport } from "./fixtures/deep-ok";
import { keepPageReads, type SavedSearch, type Track } from "./match";
import { phoneNotes } from "./phone";
import type { PriceModel } from "./price-model";
import { reviewFound, type Reviewed, type VinInfo } from "./review";
import { runView } from "./run-view";
import { foundFrom, type FoundRow } from "./store";

const NOW = new Date("2026-12-24T18:00:00Z");
const VIN = "4T1BD1FK2EU110362";
const TC = `https://www.truecar.com/used-cars-for-sale/listing/${VIN}/2014-toyota-camry/`;
const CARS = "https://www.cars.com/vehicledetail/aaaaaaaa-0000-0000-0000-000000110362/";
const PAGE = readFileSync("src/lib/searches/fixtures/truecar-110362.txt", "utf8");

// TrueCar's card on its search page, in the layout its own "Recommended for you" cards use on the listing page
// (reconstructed: the stored card text isn't kept). It shows good news only: a "Clean title" badge, no accident line.
const CARD = ["2014 Toyota Camry", "Hybrid XLE", "Used · 106,055 mi · 40/38 MPG", "ADVERTISED PRICE", "$11,278", "Dealer fees/add-ons included", "Clean title", "NextDrive Chicago - Westchester, IL", `VIN: ${VIN}`].join("\n");
// The listing page once its History section is read (simulated: the collector's with_history puts it first).
const HISTORY = "Vehicle history (this car):\nVehicle history\n4 Accidents\n2 Owners\nPersonal use\nClean title\n¹Vehicle history data provided by Autocheck on 10/24/2026.\nEnd of vehicle history (this car).\n";

const SEARCH: SavedSearch = {
  id: 1, name: "Camry Hybrid 2013–2020, up to $15,000", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2020, maxPrice: 15_000,
  maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540", active: true, lastDealerRun: null, lastCollectorRun: null, market: null,
};
// A price model for 2013-2016 Camry Hybrids saying $12,300 (an intercept only), like the replay harness's reference.
const MODEL: PriceModel = {
  n: 400, left: 0, errorPct: 8, trims: [], coef: [Math.log(12_300), 0, 0, 0, 0, 0, 0], features: ["base", "per year of age", "per 10,000 miles", "Northeast", "Midwest", "West", "private seller"],
  trainedAt: "2026-12-20T00:00:00Z", coverage: { years: { 2013: 60, 2014: 80, 2015: 80, 2016: 60 }, miles: [20_000, 220_000] },
};

/** A synthetic 2014 Camry Hybrid VIN with a correct check digit (not a real car's). */
function vin14(serial: number): string {
  const v = `4T1BD1FK0EU${String(900_000 + serial).padStart(6, "0")}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
}

type Db = Map<string, FoundRow>;
let nextId = 1;
/** One read saved the way app/api/collector `saveCards` + collector_add save it: merged with what's stored, then upserted. */
function save(db: Db, car: MarketCar, at: string, source = "truecar.com") {
  const stored = [...db.values()].map((r) => ({ url: r.url, car: r.car }));
  const [m] = keepPageReads([{ url: car.url!, car, vin: car.vin }], stored);
  const was = db.get(car.url!);
  db.set(car.url!, was
    ? { ...was, car: m.car, price: Math.round(m.car.price), vin: m.vin ?? was.vin, last_seen: at }
    : { id: nextId++, search_id: 1, url: car.url!, source, car: m.car, price: Math.round(m.car.price), vin: m.vin, prices: [{ p: Math.round(m.car.price), at }], first_seen: at, last_seen: at, track: null });
}
const read = (t: string, u = TC) => cardToCar({ u, t }, "truecar", NOW)!;

/** Seven ordinary 2014-2015 Camry Hybrids from dealers, $12,000-$13,900, nothing known about their history. */
function comparables(db: Db) {
  for (let i = 0; i < 7; i++) {
    const v = vin14(i + 1);
    const car: MarketCar = {
      id: `c${i}`, source: "you", vin: v, year: 2014, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price: 12_000 + i * 300, miles: 100_000 + i * 6_000, feesIncluded: true,
      color: null, dealer: `dealer${i}.com`, city: "Somewhere", state: "PA", lat: null, lng: null, url: `https://dealer${i}.com/car/${v}`, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: null, seller: "dealer",
    };
    save(db, car, "2026-12-24T12:00:00Z", `dealer${i}.com`);
  }
}

/** The positive control: a Camry with his own history check (clean title, no accidents) and everything else in place. */
function control(db: Db, track: Partial<Track> = { history: "clean" }) {
  const v = vin14(50);
  const car: MarketCar = {
    id: "ctl", source: "you", vin: v, year: 2014, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price: 11_500, miles: 98_000, feesIncluded: true,
    color: "black", dealer: "goodcars.com", city: "Trenton", state: "NJ", lat: null, lng: null, url: `https://goodcars.com/car/${v}`, carfaxUrl: null, cleanTitle: true, accident: null, daysListed: null, seller: "dealer",
  };
  save(db, car, "2026-12-24T12:00:00Z", "goodcars.com");
  const row = db.get(car.url!)!;
  db.set(car.url!, withReport({ ...row, track: { status: null, quote: null, note: "", at: "2026-12-23T15:00:00Z", ...track } } as never));
  return car.url!;
}

function surfaces(db: Db, o: { rules?: { noAccidents: boolean; cleanTitle: boolean } | null } = {}) {
  const rows = [...db.values()].map(foundFrom);
  const vins: Record<string, VinInfo> = Object.fromEntries(rows.map((r) => r.vin ?? r.car.vin).filter((v): v is string => !!v).map((v) => [v, { valid: true, year: 2014, make: "Toyota", model: "Camry" }]));
  const sightings = rows.filter((f) => f.vin).map((f) => ({ vin: f.vin!, url: f.url, price: f.price, source: f.source, miles: f.car.miles, firstSeen: f.firstSeen, track: f.track }));
  const reviewed = reviewFound(rows, SEARCH, { vins, sightings, now: NOW, model: MODEL, askModel: MODEL });
  const items = [{ search: { id: 1, name: SEARCH.name }, reviewed }];
  const twins = twinsByVin(items);
  const decision = (r: Reviewed) => decide(r, { now: NOW, rules: o.rules ?? null, twins: twins.get((r.vin ?? r.car.vin ?? "").toUpperCase()), deep: deepOk(r, NOW) });
  // Every car deep-checked: what keeps a car off here is its history, not a missing deep check.
  const best = bestAcross(items, 8, allDeep(NOW), { now: NOW, rules: o.rules ?? null });
  const view = runView(rows.map((r) => ({ url: r.url, label: r.url, where: "truecar", search: SEARCH.name })), reviewed, undefined, allDeep(NOW));
  const notes = phoneNotes(reviewed.map((r) => deepOk(r, "2026-12-19T00:00:00Z")), view, "2026-12-20T00:00:00Z");
  const subject = reviewed.find((r) => r.url === TC)!;
  return { reviewed, best, notes, subject, decision };
}

describe("the Westchester Camry (VIN 4T1BD1FK2EU110362) on Best so far", () => {
  it("observed: a search card with a Clean title badge and no history is never a pick or a favorable alert", () => {
    const db: Db = new Map();
    comparables(db);
    const ctl = control(db);
    save(db, read(CARD), "2026-12-23T20:32:00Z");
    const x = surfaces(db);
    expect(x.subject.car.accident).toBeNull();
    const d = x.decision(x.subject);
    expect(d.outcome).toBe("checking");
    expect(d.accident.state).toBe("unknown");
    expect(d.accident.text).toMatch(/^Accident history unavailable/);
    expect(d.title.state).toBe("seller");
    expect(x.best.map((b) => b.r.url)).not.toContain(TC);
    expect([...x.notes.urgent.map((n) => n.url)]).not.toContain(TC);
    expect(x.notes.digest.find((n) => n.url === TC)?.line ?? "").not.toMatch(/^(Great deal|Good deal|Worth a look)/);
    // The positive control is there, once: a fix that hides every car can't pass.
    expect(x.best.filter((b) => b.r.url === ctl)).toHaveLength(1);
  });

  it("observed: the real page read (history not loaded, other cars' badges below) leaves the history unavailable, never zero", () => {
    const db: Db = new Map();
    comparables(db);
    save(db, read(CARD), "2026-12-23T20:32:00Z");
    const page = read(PAGE);
    // "No accidents", "Clean title" and "One owner" on this page are the 2014 Civic's and the 2012 Camry's, not this car's.
    expect(page.accident).toBeNull();
    expect(page.cleanTitle).toBeNull();
    expect(page.history).toMatchObject({ unread: true, provider: "AutoCheck", asOf: "2026-10-24" });
    expect(page.price).toBe(11_278);
    expect(page.miles).toBe(106_055);
    save(db, page, "2026-12-24T14:50:00Z");
    const x = surfaces(db);
    const d = x.decision(x.subject);
    expect(d.outcome).toBe("checking");
    expect(d.accident.state).toBe("unavailable");
    expect(d.action).toMatch(/History section/);
    expect(x.best.map((b) => b.r.url)).not.toContain(TC);
  });

  it("simulated: once the History section is read, 4 accidents are known on every surface; one AutoCheck summary, never four rows", () => {
    const db: Db = new Map();
    comparables(db);
    const ctl = control(db);
    save(db, read(CARD), "2026-12-23T20:32:00Z");
    const page = read(HISTORY + PAGE);
    expect(page.history).toMatchObject({ accidents: 4, owners: 2, use: ["personal"], title: "clean", provider: "AutoCheck", asOf: "2026-10-24" });
    expect(page.accident).toBe("reported");
    save(db, page, "2026-12-24T14:50:00Z");
    const x = surfaces(db);
    const d = x.decision(x.subject);
    expect(d.outcome).toBe("review");
    expect(d.accident).toMatchObject({ state: "reported", count: 4 });
    expect(d.accident.text).toBe("4 accidents reported (AutoCheck, Oct 24, 2026)");
    expect(d.accident.sources).toHaveLength(1);
    expect(d.concerns[0]).toBe("4 accidents reported (AutoCheck, Oct 24, 2026). Severity unknown");
    expect(d.action).toBe("Ask for the full history, collision repairs and itemized cash quote");
    expect(d.title.text).toBe("Clean title reported (AutoCheck, Oct 24, 2026): over 30 days old, so it's history, not proof of today's title. Check it again");
    expect(x.best.map((b) => b.r.url)).not.toContain(TC);
    expect(x.notes.urgent.map((n) => n.url)).not.toContain(TC);
    expect(x.notes.digest.map((n) => n.url)).not.toContain(TC);
    expect(x.best.filter((b) => b.r.url === ctl)).toHaveLength(1);
    // With "No accidents" among his rules it is out, with the reason, and still has its report (the decision itself).
    const strict = surfaces(db, { rules: { noAccidents: true, cleanTitle: true } });
    const ds = strict.decision(strict.subject);
    expect(ds.outcome).toBe("excluded");
    expect(ds.reason).toBe("Excluded by your accident filter: 4 accidents reported (AutoCheck, Oct 24, 2026)");
  });

  it("simulated: a blank re-read, a fresh card and a seller's 'no accidents' never erase the reported accidents", () => {
    const db: Db = new Map();
    comparables(db);
    save(db, read(CARD), "2026-12-23T20:32:00Z");
    save(db, read(HISTORY + PAGE), "2026-12-24T08:00:00Z");
    save(db, read(PAGE), "2026-12-24T14:00:00Z");
    save(db, read(CARD), "2026-12-24T16:00:00Z");
    save(db, read(`${CARD}\nClean title, no accidents, one owner! Runs great.`), "2026-12-24T17:00:00Z");
    const x = surfaces(db);
    const d = x.decision(x.subject);
    expect(d.outcome).toBe("review");
    expect(d.accident).toMatchObject({ state: "reported", count: 4 });
  });

  it("simulated: the same VIN on Cars.com at $10,900 (AutoCheck again, non-personal use): one source, the use conflict kept, the price gap explained not called a cut", () => {
    const db: Db = new Map();
    comparables(db);
    save(db, read(HISTORY + PAGE), "2026-12-24T14:50:00Z");
    const cars = cardToCar({ u: CARS, t: [`2014 Toyota Camry Hybrid XLE`, "$10,900", "106,055 mi.", "Clean title", "Accident or damage reported", "Multiple owners", "Non-personal use reported", "History report provided by AutoCheck", `VIN: ${VIN}`, "Recommended for you", "2016 Toyota Camry", "No accidents"].join("\n") }, "cars.com", NOW)!;
    expect(cars.history).toMatchObject({ damageReported: true, use: ["non-personal"], title: "clean", provider: "AutoCheck" });
    save(db, cars, "2026-12-24T15:00:00Z", "cars.com");
    const x = surfaces(db);
    const d = x.decision(x.subject);
    expect(d.outcome).toBe("review");
    expect(d.accident.count).toBe(4);
    // Two sites printing AutoCheck's summary are one source.
    expect(d.accident.sources.filter((s) => s.startsWith("AutoCheck"))).toHaveLength(1);
    expect(d.concerns).toContain("Prior-use labels differ across sites (non-personal vs personal)");
    expect(d.checks.find((c) => c.id === "use")?.status).toBe("concern");
    expect(x.best.map((b) => b.r.url)).not.toContain(TC);
    expect(x.best.map((b) => b.r.url)).not.toContain(CARS);
  });

  it("the positive control leaves Best when late damage arrives, and says why", () => {
    const db: Db = new Map();
    comparables(db);
    const ctl = control(db);
    expect(surfaces(db).best.map((b) => b.r.url)).toContain(ctl);
    const row = db.get(ctl)!;
    save(db, { ...row.car, history: readHistoryFacts("2 accidents reported. AutoCheck report dated 12/20/2026"), accident: "reported" }, "2026-12-24T17:00:00Z", "goodcars.com");
    const x = surfaces(db);
    const r = x.reviewed.find((y) => y.url === ctl)!;
    expect(x.best.map((b) => b.r.url)).not.toContain(ctl);
    const d = x.decision(r);
    // His own "clean" check and a later record of 2 accidents disagree: kept as a conflict, never a majority vote.
    expect(d.outcome).toBe("review");
    expect(d.accident.state).toBe("conflict");
  });

  it("simulated: its report covers the seven topics from the stored evidence, invents nothing, and reconciles the budget", () => {
    const db: Db = new Map();
    comparables(db);
    save(db, read(HISTORY + PAGE), "2026-12-24T14:50:00Z");
    const cars = cardToCar({ u: CARS, t: [`2014 Toyota Camry Hybrid XLE`, "$10,900", "106,055 mi.", "Clean title", "Accident or damage reported", "Non-personal use reported", "History report provided by AutoCheck", `VIN: ${VIN}`].join("\n") }, "cars.com", NOW)!;
    save(db, cars, "2026-12-24T15:00:00Z", "cars.com");
    const x = surfaces(db);
    const twins = x.reviewed.filter((r) => (r.vin ?? r.car.vin) === VIN);
    const otd = outTheDoor({ state: "NJ", price: x.subject.price, docFee: 0, seller: "dealer", modelYear: 2014, inspection: 0, nj: { weightClass: "light", financed: false }, now: NOW });
    const rep = carReport({ r: x.subject, decision: x.decision(x.subject), twins, comps: x.reviewed, otd: { state: "NJ", ...otd }, now: NOW });
    expect(rep.topics.map((t) => t.id)).toEqual(["decision", "value", "mileage", "history", "auction", "budget", "dealer"]);
    expect(rep.verdict).toMatchObject({ outcome: "review", head: "Hold off on traveling" });
    expect(rep.verdict.reasons[0]).toBe("4 accidents reported (AutoCheck, Oct 24, 2026). Severity unknown");
    const text = JSON.stringify(rep);
    // Value: this VIN's two prices apart from other cars', no offer target, no "price cut".
    const value = rep.topics[1];
    expect(value.rows.filter((r) => r.label.startsWith("This VIN on"))).toHaveLength(2);
    expect(value.rows.find((r) => r.label === "This VIN on truecar.com")?.value).toMatch(/^\$11,278, fees included, .*\(\$378 more than the lowest\)/);
    expect(value.notes).toContain("Offer estimate unavailable: no evidence yet supports a specific number for this car.");
    expect(text).not.toMatch(/\$8,500|\$9,000|\$9,500|(?<!isn't a )price (cut|drop)/i);
    // The comparables exclude this VIN and its other listing.
    expect(value.rows.find((r) => r.label === "Other cars found by this search")?.value).toMatch(/^7 asking \$12,000 to \$13,800/);
    // Mileage: one formula, its basis said.
    expect(rep.topics[2].rows.find((r) => r.label === "Miles a year")?.value).toMatch(/^8,200 \(106,055 miles over 13\.0 years since Jan 1, 2014, its model year/);
    expect(rep.topics[2].notes[0]).toMatch(/hybrid battery health test/);
    expect(rep.topics[2].rows.some((r) => r.href === "https://www.toyota.com/recall")).toBe(true);
    // History: one AutoCheck summary per listing, never four invented accident rows or dates.
    const hist = rep.topics[3];
    expect(hist.rows[0]).toEqual({ label: "Accidents", value: "4 accidents reported (AutoCheck, Oct 24, 2026)" });
    expect(hist.rows.filter((r) => /accident/i.test(r.value))).toHaveLength(3);
    expect(hist.notes[0]).toMatch(/count only: dates, impact areas, severity/);
    // Auction: no search is no evidence.
    expect(rep.topics[4].rows[0].value).toBe("Not searched yet");
    expect(rep.topics[4].notes[0]).toMatch(/doesn't establish that the car was never auctioned/);
    // Budget: $11,278 x 6.625% = $747.17; with NJ's title and registration, the dashboard's $12,132; no reserve as a charge.
    const budget = rep.topics[5];
    expect(budget.rows.find((r) => /tax/i.test(r.label))?.value).toMatch(/^\$747\.17/);
    expect(budget.rows.at(-1)).toEqual({ label: "Estimated out the door in NJ", value: "$12,131.67" });
    expect(budget.notes.join(" ")).toMatch(/repair reserve you choose to keep \(your money, not a dealer charge\)/);
    // The dealer request asks for exactly what's missing, names both prices, and is never sent by VinVerdict.
    expect(rep.message).toBe(`Hi, I'm looking at stock 110362 (VIN ${VIN}). Can you send the full history report and the collision repair invoices, how the car was used before (the listings differ) and an itemized cash out-the-door quote for NJ registration? I saw $11,278 and $10,900 online. What explains the difference? Would you allow an independent collision and hybrid inspection?`);
    // The board's card, one line per fact (the Edmunds paste's version is in release-review.test.ts).
    expect(reviewCard({ r: x.subject, decision: x.decision(x.subject), twins })).toMatchObject({
      concern: "Hold off on traveling. 4 accidents reported.",
      use: "Prior-use labels differ across sites.",
      title: "Clean title reported (AutoCheck, Oct 24, 2026): over 30 days old, so it's history, not proof of today's title. Check it again. Accident severity and repair quality unknown.",
      price: "$10,900 before undisclosed charges. Another listing showed $11,278 with dealer fees included.",
      action: "Ask for the full history, collision repairs, use timeline and itemized cash quote.",
      sources: "History from AutoCheck via truecar.com, Oct 24, 2026",
    });
    // The same facts give the same revision.
    expect(carReport({ r: x.subject, decision: x.decision(x.subject), twins, comps: x.reviewed, otd: { state: "NJ", ...otd }, now: NOW }).revision).toBe(rep.revision);
  });
});

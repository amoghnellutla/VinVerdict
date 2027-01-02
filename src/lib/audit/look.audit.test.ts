/**
 * "Have a look", its scenarios (Phase 3 spec, section 7), written from the spec and not from the code. A made-up page's
 * words go through the real reader, `reviewFound`, `decide` and `placeOf`; the nationwide rules' cars are the profile's own
 * plain-facts fixture. Invented cars (but the Westchester Camry, whose case the spec names); a fixed clock; no network.
 *
 * Where the code disagrees with the spec the test still says what the spec says, and is marked `it.fails` with why: when
 * the code is changed to agree, that test starts to fail and the mark comes off.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { carsOf } from "@/lib/deal/cards";
import { knownCost, sideOf } from "@/lib/deal/offers";
import { built, but, DOCUMENTED, NOW as NW_NOW, report } from "@/lib/profile/fixtures/raw-car";
import type { RawCar } from "@/lib/profile/reference";
import { bestAcross, boardGroups, decideAll } from "@/lib/searches/best";
import type { DeepShown } from "@/lib/searches/deep-result";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { decide } from "@/lib/searches/eligibility";
import { ALL_DONE, deepOk } from "@/lib/searches/fixtures/deep-ok";
import { classifyListingPage, listedKey, nextEntry, type Ledger, type PageEvidence } from "@/lib/searches/listed";
import { recheckPlan } from "@/lib/searches/listed-plan";
import { sourceOf, type SavedSearch, type Track } from "@/lib/searches/match";
import { TOP_LOOK } from "@/lib/searches/look-types";
import { placeOf, strengthsOf, type Place } from "@/lib/searches/place";
import { REFERENCE } from "@/lib/searches/replay/harness";
import { reviewFound, sightingsOf, type Reviewed, type VinInfo } from "@/lib/searches/review";
import { foundFrom, type FoundRow } from "@/lib/searches/store";
import { synth } from "./hard-pages";

const NOW = new Date("2026-12-26T18:00:00Z");
beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterAll(() => void vi.useRealTimers());
const ago = (hours: number, now = NOW) => new Date(now.getTime() - hours * 3_600_000).toISOString();

const SEARCH: SavedSearch = {
  id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2018, maxYear: 2024, maxPrice: 20_000, maxMiles: 120_000, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540",
  active: true, lastDealerRun: null, lastCollectorRun: null, market: null,
};
const vin = (n: number) => synth(`4T1B31HK0LU${610_000 + n}`);
/** Prices for a 2020 Camry Hybrid at 64,000 miles, on the reference price model (about $16,000 is typical). */
const BARGAIN = 14_200, FAIR = 15_900, OVER = 18_900;
const BY = "Vehicle history data provided by AutoCheck on 12/20/2026";
/** A dated clean title and nothing about accidents: enough for "Have a look" until 2027-01-01, and a lead with its history unconfirmed since. */
const TITLED = [BY, "2 Owners", "Personal use", "Clean title"];
const CLEAN = [BY, "No accidents reported", "1 Owner", "Personal use", "Clean title"];
/** Every part of its deep check done, and every part but the paid price check, which runs last: with that one open a car isn't a pick yet. */
const DONE = (r: Reviewed) => deepOk(r, ago(2));
const READY = (r: Reviewed) => deepOk(r, ago(2), { priced: false, done: { ...ALL_DONE, priced: false } });

type Ad = {
  n: number; price?: number; miles?: number | null; vin?: string | null; history?: string[] | null; fees?: string | null; more?: string[]; url?: string; dealer?: string; page?: string[];
  /** Hours since a search read it. */
  seen?: number; track?: Partial<Track> | null; nhtsa?: { year: number; make: string; model: string } | "down";
};
const urlOf = (a: Ad) => a.url ?? `https://brookfield-motors.example.com/inventory/${a.n}`;
const vinFor = (a: Ad) => (a.vin === undefined ? vin(a.n) : a.vin);
const words = (a: Ad) => a.page ?? [
  "2020 Toyota Camry Hybrid LE", `$${(a.price ?? FAIR).toLocaleString("en-US")}`, ...(a.fees === null ? [] : [a.fees ?? "Price includes all dealer fees"]), ...(a.miles === null ? [] : [`${(a.miles ?? 64_000 + a.n * 10).toLocaleString("en-US")} miles`]),
  ...(vinFor(a) ? [`VIN: ${vinFor(a)}`] : []), "Transmission: CVT", "Exterior: Silver", `Sold by ${a.dealer ?? "Brookfield Motors"}`, "Trenton, NJ", ...(a.more ?? []),
  "Come see this Camry at our showroom. We are open Monday to Saturday, 9 AM to 7 PM. Bring your mechanic: inspections are welcome before you buy.",
];
function rowOf(a: Ad): FoundRow[] {
  const h = a.history === undefined ? CLEAN : a.history;
  const t = `${h ? `Vehicle history (this car):\n${h.join("\n")}\nEnd of vehicle history (this car).\n` : ""}${words(a).join("\n")}`;
  const u = urlOf(a), at = ago(a.seen ?? 3);
  return carsOf([{ u, t, p: 1 }]).map((car) => ({
    id: a.n, search_id: 1, url: u, source: sourceOf(u), car, price: car.price, vin: car.vin, prices: [{ p: car.price, at }], first_seen: ago(100), last_seen: at,
    track: a.track ? ({ status: null, quote: null, note: "", at: ago(2), ...a.track } as Track) : null,
  }));
}
type Opts = { deep?: (r: Reviewed) => DeepShown | undefined; listed?: Ledger; search?: Partial<SavedSearch>; model?: typeof REFERENCE | null };
type Placed = { r: Reviewed; decision: ReturnType<typeof decide>; deep?: DeepShown; p: Place };
/** Twelve ordinary cars asking $15,000 to $17,420, with no history: the market a price is judged against. Left out of `all`. */
const MARKET: Ad[] = Array.from({ length: 12 }, (_, i) => ({ n: 100 + i, price: 15_000 + i * 220, miles: 60_000 + i * 1_510, history: null, dealer: `Other Dealer ${i}`, url: `https://other-dealer-${i}.example.com/car` }));
/** The ads as an owner's board holds them: read, reviewed together, each decided with its VIN's other offers, each placed. */
function board(mine: Ad[], o: Opts = {}): { all: Placed[]; items: { search: { id: number; name: string }; reviewed: Reviewed[] }[]; of: (a: Ad) => Placed } {
  const ads = [...mine, ...(o.model === null ? [] : MARKET)];
  const found = ads.flatMap(rowOf).map(foundFrom);
  const vins: Record<string, VinInfo> = {};
  for (const a of ads) {
    const v = vinFor(a);
    if (!v) continue;
    const d = a.nhtsa ?? { year: 2020, make: "Toyota", model: "Camry" };
    vins[v] = d === "down" ? { valid: true, status: "no-answer" } : { valid: true, status: "decoded", ...d };
  }
  const model = o.model === undefined ? REFERENCE : o.model;
  const reviewed = reviewFound(found, { ...SEARCH, ...o.search }, { vins, sightings: sightingsOf(found), now: NOW, model, askModel: model, listed: o.listed });
  const items = [{ search: { id: 1, name: SEARCH.name }, reviewed }];
  const all = decideAll(items, o.deep ?? READY, { now: NOW }).filter((x) => x.r.id < 100).map((x) => ({ ...x, p: placeOf(x, NOW) }));
  const of = (a: Ad) => {
    const key = listedKey(urlOf(a));
    const x = all.find((y) => listedKey(y.r.url) === key) ?? all.find((y) => y.r.alsoOn.some((s) => listedKey(s.url) === key));
    if (!x) throw new Error(`ad ${a.n} isn't on the board`);
    return x;
  };
  return { all, items, of };
}
/** An ad's words are kept only from a page long enough to be the listing's own (lib/deal/collect). */
const LONG = "It drives well and everything works. ".repeat(12);
const one = (a: Omit<Ad, "n"> & { n?: number } = {}, o: Opts = {}) => { const ad = { n: 1, ...a }; return board([ad], o).of(ad); };
const section = (a: Parameters<typeof one>[0] = {}, o: Opts = {}) => one(a, o).p.section;
const POSITIVE = ["best", "look", "waiting"];
const codes = (p: Place) => p.needs.map((n) => n.code);
/** All it says about a car, for "it has to be said". */
const said = (p: Place) => p.needs.map((n) => n.text).join(" | ");
/** The nationwide rules on one of the profile's cars. `deep: null`: never deep-checked. */
function nationwide(c: RawCar, more: Parameters<typeof built>[1] & { deep?: Partial<DeepShown> | null } = {}) {
  const { r, ctx } = built(c, more);
  const deep = more.deep === null ? undefined : more.deep ? ({ ...ctx.deep!, ...more.deep } as DeepShown) : ctx.deep;
  const decision = decide(r, { ...ctx, deep });
  return { r, decision, deep, p: placeOf({ r, decision, deep }, NW_NOW) };
}
const page = (url: string, o: Partial<PageEvidence>): PageEvidence => ({ url, status: 200, final: url, n: 9_000, expect: { year: 2020, model: "Camry", vin: vin(1) }, ...o });
/** The ledger after a listing's page was opened again, `hours` ago. */
function opened(url: string, e: Partial<PageEvidence>, hours = 1): Ledger {
  const c = classifyListingPage(page(url, e)), at = ago(hours);
  return new Map([[listedKey(url), { key: listedKey(url), url, state: c.state, at, ...(c.state === "listed" ? { listedAt: at } : {}), ...(c.state === "gone" ? { goneAt: at, signal: c.signal } : {}), ...(c.why ? { why: c.why } : {}) }]]);
}

const seven = Array.from({ length: 7 }, (_, i): Ad => ({ n: i + 1, price: FAIR + i * 20, dealer: `Dealer ${i + 1}`, url: `https://dealer-${i + 1}.example.com/car/${i + 1}` }));

describe("zero Best, seven fair cars with a documented title and no accidents reported", () => {
  it("all seven are worth a look, three of them on the closed board, and none is a pick", () => {
    const { all, items } = board(seven);
    expect(all.map((x) => x.p.section)).toEqual(Array(7).fill("look"));
    expect(new Set(all.map((x) => x.r.vin)).size).toBe(7);
    expect(Math.min(TOP_LOOK, all.length)).toBe(3);
    expect(bestAcross(items, 5, READY, { now: NOW })).toEqual([]);
    expect(all.every((x) => /^https:\/\/dealer-\d\.example\.com\/car\/\d$/.test(x.r.url))).toBe(true);
  });
  it("with their accident history unknown none of them is (all seven were until 2027-01-01): unconfirmed, said first, and none is called accident-free", () => {
    for (const x of board(seven.map((a) => ({ ...a, history: TITLED }))).all) {
      expect(x.p).toMatchObject({ section: "investigating", group: "unconfirmed" });
      expect(x.p.needs[0]).toMatchObject({ code: "accidents-open", text: "Accident history unconfirmed" });
      expect(JSON.stringify(x.p)).not.toMatch(/accident[- ]free|no accidents/i);
    }
  });
  it("each has a concrete strength, and a fair price is never called a bargain", () => {
    for (const x of board(seven).all) {
      expect(x.r.tier).toBe("fair");
      expect(strengthsOf(x.r).length).toBeGreaterThan(0);
      expect(strengthsOf(x.r).join()).not.toMatch(/bargain|great deal|good deal/i);
    }
  });
});

describe("the same title and evidence at different prices", () => {
  it("overpriced waits, fair is worth a look", () => {
    expect(one({ price: OVER, history: TITLED }).p).toMatchObject({ section: "waiting", needs: [{ code: "overpriced" }, { code: "accidents-open" }, { code: "price-check" }] });
    expect(section({ price: OVER })).toBe("waiting");
    expect(section({ price: FAIR })).toBe("look");
  });
  it("a bargain is Best only once every gate passes", () => {
    expect(section({ price: BARGAIN })).toBe("look");
    expect(section({ price: BARGAIN, history: TITLED })).toBe("investigating");
    expect(section({ price: BARGAIN, history: CLEAN }, { deep: DONE })).toBe("best");
    expect(section({ price: BARGAIN, history: CLEAN }, { deep: () => undefined })).toBe("investigating");
    expect(section({ price: BARGAIN, history: CLEAN, fees: null })).toBe("investigating");
  });
  it("nationwide: documented and saving money is Best, too few to compare is pending, its price uncertain (was a look until 2027-01-01)", () => {
    expect(nationwide(DOCUMENTED).p.section).toBe("best");
    const few = nationwide(but({ value: "too-few" }));
    expect(few.p).toMatchObject({ section: "investigating", group: "pending" });
    expect(codes(few.p)).toContain("price-unknown");
  });
  it("nationwide: a car that saves money at home isn't waiting for a better price because its asking price ranks high", () => {
    const x = nationwide(but({ reports: [report({ battery: undefined })] }), { row: { tier: "overpay", typical: 9_900, below: -600 } });
    expect(x.decision.gates!.find((g) => g.id === "value")!.state).toBe("pass");
    expect(x.p.section).toBe("look");
  });
  const dear = (at: number) => nationwide(DOCUMENTED, { buyer: { money: { ...built(but({ value: "costs-more" })).r.buyer!.money!, cash: { low: at, high: at }, delivered: { low: at, high: at } } } });
  it("nationwide: over every similar car, it's never a pick and its price is what's said", () => {
    const x = dear(19_000);
    expect(x.decision.outcome).toBe("excluded");
    expect(said(x.p)).toMatch(/No saving/);
  });
  it("nationwide: over every one of 8 similar cars ($19,000 at home, they ask $11,500 to $15,000) waits for a better price", () => {
    expect(dear(19_000).p.section).toBe("waiting");
  });
});

describe("a seller's claim, then a verified title, then late damage", () => {
  const claim: Ad = { n: 1, history: null, more: ["Clean title. No accidents. One owner."] };
  it("the claim alone is research, marked as the seller's word", () => {
    const x = one(claim);
    expect(x.p).toMatchObject({ section: "investigating", titled: false });
    expect(codes(x.p)).toContain("title");
  });
  it("the title on record alone doesn't verify it; the same record with no accidents reported does", () => {
    expect(one({ ...claim, history: TITLED }).p).toMatchObject({ section: "investigating", group: "unconfirmed", titled: true });
    expect(one({ ...claim, history: CLEAN }).p).toMatchObject({ section: "look", titled: true });
  });
  it.each([["one accident", ["1 accident reported"]], ["damage without a count", ["Damage reported"]], ["cosmetic damage", ["Minor damage reported"]]])("%s puts it out, at a fair price, a bargain or too high, whatever was checked before", (_, bad) => {
    for (const price of [FAIR, BARGAIN, OVER]) expect(one({ price, history: [BY, ...bad, "2 Owners", "Clean title"] }).p).toMatchObject({ section: "excluded" });
  });
  it("damage only the deep check found, or only his attached report, puts it out too", () => {
    const deep = (r: Reviewed) => { const d = deepOk(r, ago(1)); return { ...d, fit: { ...d.fit, accident: { status: "reported" as const, from: "the dealer's page" } } }; };
    expect(section({ history: TITLED }, { deep })).toBe("excluded");
    // Against a record that says none: two sources disagree, so it's held, in no group, until someone settles it.
    expect(one({}, { deep }).p).toMatchObject({ section: "investigating", group: null, apart: true });
    expect(section({ history: TITLED, track: { reports: [{ facts: { accidents: 1, provider: "Carfax", asOf: "2026-12-25" }, at: ago(5), label: "your Carfax", vin: vin(1) }] } })).toBe("excluded");
  });
  it("damage found on the VIN's other listing puts both out", () => {
    const a: Ad = { n: 1, dealer: "First Motors" }, b: Ad = { n: 2, vin: vin(1), dealer: "Second Motors", url: "https://second.example.com/car/2", miles: 64_010, history: [BY, "2 accidents reported", "Clean title"] };
    expect(board([a, b]).all.map((x) => x.p.section)).toEqual(expect.not.arrayContaining(POSITIVE));
  });
});

describe("owners: four before the seller, or four in all", () => {
  const owned = (o: object) => nationwide(but({ reports: [report({ previousOwners: undefined, ...o })] }), {}).p;
  it("nationwide: four previous owners is out, three isn't", () => {
    expect(owned({ previousOwners: 4 }).section).toBe("excluded");
    expect(owned({ previousOwners: 3 }).section).toBe("best");
  });
  it("nationwide: four in all isn't rejected, and the open question is said; five in all is out", () => {
    const p = owned({ totalOwners: 4 });
    expect(p).toMatchObject({ section: "look" });
    expect(said(p)).toMatch(/4 owners reported/);
    expect(owned({ totalOwners: 5 }).section).toBe("excluded");
  });
  it("on the older board too: 'Owners: 4' in a history section isn't a rejection, five is", () => {
    expect(section({ history: [BY, "No accidents reported", "4 Owners", "Personal use", "Clean title"] })).toBe("look");
    expect(section({ history: [BY, "5 Owners", "Personal use", "Clean title"] })).toBe("excluded");
  });
});

describe("the car itself, by the nationwide rules", () => {
  it.each([["29 MPG combined", but({ mpg: [29, 29] })], ["a hatchback at 50 MPG", but({ body: "hatchback", mpg: [50, 50] })], ["a manual", but({ gearbox: "manual" })], ["a 2009", but({ year: 2009, vinYear: 2009 })]])("%s is out, at any price", (_, c) => {
    for (const value of ["saves", "costs-more", "too-few"] as const) expect(nationwide({ ...c, value }).p.section).toBe("excluded");
  });
  it("versions at 29 and 32 MPG, an unknown body or gearbox: still investigating, never a look", () => {
    for (const c of [but({ mpg: [29, 32] }), but({ body: "unknown" }), but({ gearbox: "unknown" }), but({ mpg: null })]) expect(nationwide({ ...c, value: "too-few" }).p.section).toBe("investigating");
  });
});

describe("no borrowed history", () => {
  const WESTCHESTER = "4T1BD1FK2EU110362";
  const search = { minYear: 2013, maxPrice: 15_000 };
  const chicago: Ad = {
    n: 1, vin: WESTCHESTER, nhtsa: { year: 2014, make: "Toyota", model: "Camry" }, url: `https://www.truecar.com/used-cars-for-sale/listing/${WESTCHESTER}/2014-toyota-camry/`, history: null,
    page: ["2014 Toyota Camry", "Hybrid XLE", "Used · 106,055 mi · 40/38 MPG", "ADVERTISED PRICE", "$11,278", "Dealer fees/add-ons included", "Clean title", "NextDrive Chicago - Westchester, IL", `VIN: ${WESTCHESTER}`],
  };
  it("the Westchester Camry: its card's own badge is the seller's word, so it's research", () => {
    const x = one(chicago, { search });
    expect(x.p).toMatchObject({ section: "investigating", titled: false });
  });
  it("and other cars' clean badges on its page change nothing", () => {
    const more = ["Similar vehicles", "2015 Toyota Camry Hybrid LE", "$12,400", "70,100 miles", "No accidents reported", "Clean title", "1 Owner", "CARFAX"];
    const x = one({ ...chicago, page: [...chicago.page!, ...more] }, { search });
    expect(x.p).toMatchObject({ section: "investigating", titled: false });
    expect(x.decision.accident.state).not.toBe("none");
  });
  it("its AutoCheck summary with 4 accidents puts it out", () => {
    expect(section({ ...chicago, history: [BY, "4 accidents reported", "2 Owners", "Personal use", "Clean title"] }, { search })).toBe("excluded");
  });
  const subaru = synth("4S4BTGPD0T3100001");
  const marion: Ad = {
    n: 2, miles: 80_000, dealer: "Example Subaru", more: ["Recommended for you", "2026 Subaru Outback Premium", "$38,995", "12 miles", `VIN: ${subaru}`, "Rebuilt title", "2 accidents reported", "Example Subaru - Marion, IL"],
  };
  it("the Marion Camry above a carousel of Subarus stays a Camry with its own price, title and history", () => {
    const x = one(marion);
    expect(x.r.car).toMatchObject({ year: 2020, make: "Toyota", model: "Camry", vin: vin(2), price: FAIR, miles: 80_000 });
    expect(x.p.section).toBe("look");
  });
  it("and the Subaru's facts aren't turned around on it when its own title isn't known", () => {
    const x = one({ ...marion, history: null });
    expect(x.p.section).toBe("investigating");
    expect(x.decision.title.state).toBe("unknown");
    expect(said(x.p)).not.toMatch(/Subaru|different car|rebuilt/i);
  });
});

describe("$14,876 plus $85 plus $37 is $14,998, once", () => {
  const lines = (price: string) => ({ price, body: ["2020 Toyota Camry Hybrid LE", price, "Price breakdown", "Vehicle price $14,876", "Documentation fee $85", "Electronic filing fee $37", "Total price $14,998", "Est. $214/mo", "64,010 miles", `VIN: ${vin(1)}`, "Transmission: CVT", "Sold by Brookfield Motors", "Trenton, NJ", "Come see this Camry at our showroom, Monday to Saturday."] });
  const cost = (r: Reviewed) => knownCost(sideOf(r, "brookfield-motors.example.com", ""));
  it.each(["$14,876", "$14,998"])("the page leading with %s costs $14,998 in cash, and the monthly price is ignored", (lead) => {
    const x = one({ page: lines(lead).body });
    expect(cost(x.r)).toBe(14_998);
    expect(x.r.price).toBeGreaterThan(14_000);
    expect(x.p.section).toBe("look");
  });
  it("'price includes all dealer fees' under the total adds nothing", () => {
    expect(cost(one({ page: [...lines("$14,998").body, "Price includes all dealer fees"] }).r)).toBe(14_998);
  });
});

describe("a listing that can't be read, is gone, or comes back", () => {
  const u = urlOf({ n: 1 });
  it("a 403 or a bot check isn't a sale: the car stays as last seen, and once that's old it's research", () => {
    for (const e of [{ status: 403, main: "Forbidden" }, { status: 200, n: 400, title: "Just a moment...", main: "Verify you are human" }]) {
      expect(classifyListingPage(page(u, e)).state).toBe("unknown");
      expect(section({}, { listed: opened(u, e) })).toBe("look");
      const old = one({ seen: 40 }, { listed: opened(u, e), deep: (r) => deepOk(r, ago(41)) });
      expect(old.p.section).toBe("investigating");
      expect(said(old.p)).toMatch(/Not confirmed since .*doesn't mean it sold/);
    }
  });
  it("a removed page (404) is inactive, says taken down and not sold", () => {
    const x = one({}, { listed: opened(u, { status: 404, main: "Not found" }) });
    expect(x.p).toMatchObject({ section: "excluded" });
    expect(x.p.needs[0].code).toBe("taken-down");
    expect(said(x.p)).not.toMatch(/\bsold\b/i);
  });
  it("a redirect to another car's page never confirms this one", () => {
    const other = page(u, { final: "https://brookfield-motors.example.com/inventory/999", title: "2015 Nissan Altima", h1: "2015 Nissan Altima", main: `2015 Nissan Altima $7,900 VIN ${synth("1N4AL3AP0FC100001")}` });
    expect(classifyListingPage(other).state).not.toBe("listed");
    expect(section({ seen: 40 }, { listed: opened(u, other), deep: (r) => deepOk(r, ago(41)) })).toBe("investigating");
  });
  it("nor does a deep check whose page was another car's or at another price", () => {
    for (const seen of [3, 40]) expect(section({ seen }, { deep: (r) => deepOk(r, ago(2), { done: { ...ALL_DONE, pageAgrees: false } }) })).toBe("investigating");
  });
  const back = { status: 200, title: "2020 Toyota Camry Hybrid LE", h1: "2020 Toyota Camry Hybrid LE", main: `2020 Toyota Camry Hybrid LE $15,900 64,010 miles VIN ${vin(1)}` };
  it("the exact offer found again and checked again is worth a look", () => expect(section({}, { listed: opened(u, back), deep: (r) => deepOk(r, ago(0.5), { priced: false, done: { ...ALL_DONE, priced: false } }) })).toBe("look"));
  it("found again after it was gone, with only the deep check from before: research until the checks ran again", () => {
    const gone = nextEntry(null, u, classifyListingPage(page(u, { status: 404, main: "Not found" })), ago(30));
    const was: Ledger = new Map([[listedKey(u), nextEntry(gone, u, classifyListingPage(page(u, back)), ago(1))]]);
    expect(was.get(listedKey(u))!.state).toBe("listed");
    expect(section({}, { listed: was, deep: (r) => deepOk(r, ago(48), { priced: false, done: { ...ALL_DONE, priced: false } }) })).toBe("investigating");
  });
});

describe("sparse comparisons, no sources, AI offline", () => {
  it("nothing to compare with: pending, its price uncertain, no saving claimed (was a look until 2027-01-01)", () => {
    const x = one({ miles: 40_000 }, { model: null });
    expect(x.r.typical).toBeNull();
    expect(x.p).toMatchObject({ section: "investigating", group: "pending" });
    expect(said(x.p)).toMatch(/Price uncertain/);
    expect(strengthsOf(x.r).join()).not.toMatch(/under a typical|fairly priced/i);
  });
  it("a car is worth a look for a strength that can be named, not for being a hybrid", () => {
    const x = one({ miles: 119_000, fees: "Dealer fee $299" }, { model: null });
    expect(x.p.section === "look" ? strengthsOf(x.r).length : 1).toBeGreaterThan(0);
  });
  it("no history source at all clears nothing", () => {
    const x = one({ price: BARGAIN, history: null });
    expect(x.p).toMatchObject({ section: "investigating", titled: false });
    expect(x.decision.accident.state).toBe("unknown");
  });
  it("AI offline: the facts still list it, as pending, and what's missing is said", () => {
    const x = one({}, { deep: (r) => deepOk(r, ago(2), { by: "code", done: { ...ALL_DONE, ai: false } }) });
    expect(x.p).toMatchObject({ section: "investigating", group: "pending" });
    expect(said(x.p)).toMatch(/AI review/);
    expect(section({ price: BARGAIN, history: CLEAN }, { deep: (r) => deepOk(r, ago(2), { by: "code", done: { ...ALL_DONE, ai: false } }) })).not.toBe("best");
  });
});

describe("two sellers, one VIN", () => {
  const a: Ad = { n: 1, price: FAIR, dealer: "First Motors", url: "https://first.example.com/car/1" };
  const b: Ad = { n: 2, vin: vin(1), miles: 64_010, price: FAIR + 400, dealer: "Second Motors", url: "https://second.example.com/car/2" };
  it("stay two offers of one car, each with its own price, fees and address", () => {
    const x = board([a, b]);
    expect(x.all.map((y) => [y.r.vin, y.r.url, y.r.price]).sort()).toEqual([[vin(1), a.url, FAIR], [vin(1), b.url, FAIR + 400]]);
    const own = x.items.map((i) => ({ ...i, reviewed: i.reviewed.filter((r) => r.id < 100) }));
    expect(boardGroups(own, (r) => deepOk(r, ago(2)), { now: NOW }).counts.checking).toBe(1);
  });
  it("one taken down leaves the other for sale, and isn't kept alive by it", () => {
    const x = board([a, b], { listed: opened(a.url!, { status: 404, main: "Not found" }) });
    expect(x.of(a).p.section).toBe("excluded");
    expect(x.of(b).p.section).not.toBe("excluded");
  });
  it("one not seen lately isn't confirmed by the other's search", () => {
    const x = board([{ ...a, seen: 40 }, b], { deep: (r) => deepOk(r, ago(41)) });
    expect(codes(x.of(a).p)).toContain("not-confirmed");
  });
  it("nor by a deep check of the other seller's page at the same price", () => {
    const same = { ...b, price: FAIR };
    const alone = board([{ ...a, seen: 40 }, same], { deep: () => undefined });
    const answer = deepOk(alone.of(same).r, ago(1));
    const x = board([{ ...a, seen: 40 }, same], { deep: deepLookup([answer]) });
    expect(x.of(a).p.section).toBe("investigating");
  });
});

describe("Best so far's own decision", () => {
  const ads: Ad[] = ([
    ...seven, { n: 11, price: BARGAIN, history: CLEAN }, { n: 12, price: OVER, history: CLEAN }, { n: 13, history: null }, { n: 14, history: [BY, "2 accidents reported", "Clean title"] }, { n: 15, seen: 60 },
    { n: 16, fees: null, history: CLEAN }, { n: 17, price: BARGAIN, history: CLEAN, nhtsa: "down" }, { n: 18, price: BARGAIN + 100, history: [BY, "No accidents reported", "Taxi use reported", "Clean title"] },
  ] as Ad[]).map((a) => ({ ...a, dealer: `Dealer ${a.n}` }));
  it("is the same with and without placing the cars, and only its picks are placed in Best", () => {
    const plain = board(ads, { deep: DONE });
    const before = JSON.stringify(plain.all.map((x) => decide(x.r, { now: NOW, deep: x.deep })));
    const picks = JSON.stringify(bestAcross(plain.items, 5, (r) => deepOk(r, ago(2)), { now: NOW }));
    for (const x of plain.all) placeOf(x, NOW);
    expect(JSON.stringify(plain.all.map((x) => decide(x.r, { now: NOW, deep: x.deep })))).toBe(before);
    expect(JSON.stringify(bestAcross(plain.items, 5, (r) => deepOk(r, ago(2)), { now: NOW }))).toBe(picks);
    for (const x of plain.all) expect(x.p.section === "best").toBe(x.decision.outcome === "best");
    // The seven fair ones too: with no accidents reported and the full check done, they were picks before and still are.
    expect(plain.all.filter((x) => x.p.section === "best").map((x) => x.r.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 11]);
  });
  it("placing changes neither the car, its decision nor its deep check", () => {
    const freeze = <T,>(o: T): T => { if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
    for (const x of board(ads).all) expect(() => placeOf(freeze({ r: x.r, decision: x.decision, deep: x.deep }), NOW)).not.toThrow();
  });
});

describe("trying to break it", () => {
  const extra = (facts: object): Ad["track"] => ({ reports: [{ facts: { provider: "Carfax", asOf: "2026-12-22", title: "clean", ...facts }, at: ago(5), label: "your Carfax", vin: vin(1) } as never] });

  it("nothing is worth a look or a wait without a title on record", () => {
    for (const price of [FAIR, OVER, BARGAIN]) for (const history of [null, [BY, "2 Owners", "Personal use"], ["Vehicle history data provided by AutoCheck on 09/02/2026", "Clean title"], ["Clean title"]]) expect(section({ price, history, more: ["Clean title in hand"] }), `${price} ${history}`).toBe("investigating");
  });
  it("nor without its research: never run, over a week old, at a lower price, or its page not read", () => {
    const D: Record<string, Opts["deep"]> = {
      never: () => undefined, old: (r) => deepOk(r, ago(24 * 8)), cheaper: (r) => deepOk(r, ago(2), { price: r.price - 300 }), unread: (r) => deepOk(r, ago(2), { done: { ...ALL_DONE, pageRead: false } }),
      undecoded: (r) => deepOk(r, ago(2), { done: { ...ALL_DONE, vinDecoded: false } }), unknown: (r) => deepOk(r, ago(2), { done: undefined }),
    };
    for (const [k, deep] of Object.entries(D)) for (const price of [FAIR, OVER]) expect(section({ price }, { deep }), `${k} ${price}`).toBe("investigating");
  });
  it("nor without a VIN, a VIN match, miles or the dealer's fee", () => {
    expect(section({ vin: null })).toBe("investigating");
    expect(section({ nhtsa: "down" })).toBe("investigating");
    expect(section({ miles: null }, { search: { maxMiles: null } })).toBe("investigating");
    expect(section({ fees: null })).toBe("investigating");
    expect(section({ nhtsa: { year: 2014, make: "Nissan", model: "Altima" } })).toBe("excluded");
  });
  it("nor at a price that depends on financing", () => expect(section({ fees: "Price requires financing with the dealer. Price includes all dealer fees" })).toBe("investigating"));
  it.each(["Rental use reported", "Fleet use reported", "Taxi use reported", "Commercial use reported"])("%s: out, at a fair price and too high", (use) => {
    for (const price of [FAIR, OVER]) expect(section({ price, history: [BY, "2 Owners", use, "Clean title"] })).toBe("excluded");
  });
  it("nationwide: rideshare, government, a sold auction, a declined service or a poor battery is out, also when the price is too high", () => {
    for (const o of [{ use: "rideshare" }, { use: "government" }, { use: "rental" }, { use: "taxi" }, { auction: "sold" }, { service: "declined" }, { battery: { result: "poor", days: 5, proven: true } }] as const)
      for (const value of ["too-few", "costs-more"] as const) expect(nationwide(but({ value, reports: [report(o as never)] })).p.section, JSON.stringify(o)).toBe("excluded");
  });
  it("a sale at auction on its own history section puts it out on the older board", () => {
    const x = one();
    const r = { ...x.r, car: { ...x.r.car, history: { ...x.r.car.history!, detail: { auctions: [{ date: "2024-03-01", sold: true }] } } } } as Reviewed;
    expect(placeOf({ r, decision: decide(r, { now: NOW, deep: x.deep }), deep: x.deep }, NOW).section).toBe("excluded");
  });
  it("older board: the report he attached shows an auction sale: out", () => expect(section({ track: extra({ detail: { rows: 12, auctions: [{ date: "2024-03-01", sold: true }] } }) })).toBe("excluded"));
  it("older board: the report he attached shows five owners: out", () => expect(section({ track: extra({ owners: 5 }) })).toBe("excluded"));
  it("older board: a report that says government use: out", () => expect(section({ track: extra({ detail: { rows: 12, uses: ["government"] } }) })).toBe("excluded"));
  it("older board: a report that says rideshare use: out", () => expect(section({ track: extra({ detail: { rows: 12, uses: ["rideshare"] } }) })).toBe("excluded"));
  it("older board: records that say service was declined: out", () => expect(section({ track: extra({ detail: { rows: 12, serviceGap: "service declined" } }) })).toBe("excluded"));
  it("older board: the ad itself says it was a rental: out", () => expect(section({ more: ["Former rental vehicle.", LONG] })).toBe("excluded"));
  it("older board: another seller's listing of the VIN shows five owners: out for both", () => {
    const a: Ad = { n: 1, dealer: "First Motors" }, b: Ad = { n: 2, vin: vin(1), miles: 64_010, dealer: "Second Motors", url: "https://second.example.com/car/2", history: [BY, "5 Owners", "Clean title"] };
    expect(board([a, b]).of(a).p.section).toBe("excluded");
  });
  it("a car whose odometer went down isn't worth a look", () => {
    const a: Ad = { n: 1, dealer: "First Motors" }, b: Ad = { n: 2, vin: vin(1), miles: 97_800, dealer: "Second Motors", url: "https://second.example.com/car/2" };
    expect(POSITIVE).not.toContain(board([a, b]).of(a).p.section);
  });
  it("nor is it merely waiting for a better price when it's also too dear", () => {
    const a: Ad = { n: 1, price: OVER, dealer: "First Motors" }, b: Ad = { n: 2, vin: vin(1), miles: 97_800, price: OVER, dealer: "Second Motors", url: "https://second.example.com/car/2" };
    expect(POSITIVE).not.toContain(board([a, b]).of(a).p.section);
  });
  it("a report's higher odometer reading isn't a wait either", () => expect(POSITIVE).not.toContain(section({ price: OVER, track: extra({ lastReading: { miles: 90_000, date: "2026-10-01" } }) })));
  it("damage, a total loss or a branded title isn't hidden by a high price", () => {
    for (const bad of [["1 accident reported", "Clean title"], ["Total loss reported"], ["Salvage title"]]) expect(section({ price: OVER, history: [BY, ...bad] })).toBe("excluded");
  });
  it("a deep check that says skip, or don't buy for a reason other than money, is never positive", () => {
    expect(section({}, { deep: (r) => deepOk(r, ago(2), { decision: "skip", reasons: ["The frame is bent"], report: { call: "skip", saved: true } }) })).toBe("excluded");
    expect(section({}, { deep: (r) => deepOk(r, ago(2), { report: { call: "not-as-listed", saved: true } }) })).toBe("investigating");
  });
  it("a car he passed on stays out", () => expect(section({ track: { status: "passed" } })).toBe("excluded"));
  it("not seen for 30 hours is research, whatever its price", () => {
    for (const price of [FAIR, OVER]) expect(section({ price, seen: 30 }, { deep: (r) => deepOk(r, ago(31)) })).toBe("investigating");
  });
  it("its page opened again today but its price last read 60 hours ago: the current cash price isn't known, so research", () => {
    const u = urlOf({ n: 1 });
    const listed = opened(u, { title: "2020 Toyota Camry Hybrid LE", h1: "2020 Toyota Camry Hybrid LE", main: `2020 Toyota Camry Hybrid LE $15,900 VIN ${vin(1)}` });
    expect(section({ seen: 60 }, { listed, deep: (r) => deepOk(r, ago(61)) })).toBe("investigating");
  });
  // Kept on purpose: the free photo AI is often busy, and with every AI offline a car must still be shown for what its
  // records say. Since 2027-01-01 that's under "other checks pending", with what wasn't looked at said on its row.
  it("photos that weren't looked at are said on its row, and keep it out of Best so far", () => {
    const x = one({ price: BARGAIN, history: CLEAN }, { deep: (r) => deepOk(r, ago(2), { done: { ...ALL_DONE, photos: false } }) });
    expect(x.p).toMatchObject({ section: "investigating", group: "pending" });
    expect(said(x.p)).toMatch(/photos/i);
  });
  it("a price check that didn't run is said, never skipped in silence", () => expect(said(one({}, { deep: (r) => deepOk(r, ago(2), { done: { ...ALL_DONE, priced: false } }) }).p)).toMatch(/price check/i));
  // Kept on purpose: the page, VIN and miles were checked whatever was learned since, and a check that finds the title
  // itself would always outdate itself. Every verdict that uses those (title, fees, history) is made fresh here, not read from it.
  it("research from before its fees, history or title became known still counts as research, never as a pick", () => {
    const x = one({}, { deep: (r) => deepOk(r, ago(2), { rev: "fee ?+0|history unknown -|title unknown|use -" }) });
    expect(x.decision.deep.state).toBe("outdated");
    expect(x.p.section).toBe("look");
  });
  const heldOrSaid = (p: Place, words: RegExp) => p.section === "investigating" || words.test(said(p));
  it("nationwide: a loan on the report with no release is said on its row, or holds it", () => {
    expect(heldOrSaid(nationwide(but({ value: "too-few", reports: [report({ loan: "owed" })] })).p, /loan|lien/i)).toBe(true);
  });
  it("nationwide: a private seller nobody has shown to hold the title is said on its row, or holds it", () => {
    expect(heldOrSaid(nationwide(but({ value: "too-few", seller: "private" })).p, /holds|title/i)).toBe(true);
  });
  it("nationwide: a report that never mentions damage is said to be silent about it", () => {
    const p = nationwide(but({ reports: [report({ damageFree: false })] })).p;
    // No accident reported and no damage reported are two facts: with only the first it's pending.
    expect(p).toMatchObject({ section: "investigating", group: "pending" });
    expect(said(p)).toMatch(/damage/i);
  });
  /** A title report 45 days old, which the nationwide title gate accepts (90 days), and a fresh report about everything else. */
  const olderTitle = [report({ days: 45, accidents: undefined, damageFree: undefined }), report({ days: 5, title: undefined })];
  it("nationwide: the title gate that lets a car into Best lets it into a look too", () => {
    const best = nationwide(but({ reports: olderTitle }));
    expect(best.p.section).toBe("best");
    expect(best.decision.gates!.find((g) => g.id === "title")!.state).toBe("pass");
    expect(codes(nationwide(but({ reports: olderTitle, value: "too-few" })).p)).not.toContain("title");
  });
  it("nationwide: an accident report 45 days old doesn't clear the car", () => {
    const p = nationwide(but({ reports: [report({ days: 45, title: undefined }), report({ days: 5, accidents: undefined, damageFree: undefined })] })).p;
    expect(p).toMatchObject({ section: "investigating", group: "unconfirmed" });
    expect(p.needs[0].code).toBe("accidents-open");
  });
  it("nationwide: an ad that says it needs a new transmission isn't a car to go and see", () => {
    expect(POSITIVE).not.toContain(nationwide(but({ value: "too-few" }), { car: { adText: "Check engine light is on, needs a new transmission" } }).p.section);
    // With nothing else missing it's the ad alone that holds it, and it isn't listed as only waiting for a check.
    const x = one();
    expect(x.p.section).toBe("look");
    expect(placeOf({ ...x, r: { ...x.r, car: { ...x.r.car, adText: "Check engine light is on, needs a new transmission" } } }, NOW)).toMatchObject({ section: "investigating", group: null, needs: [{ code: "review" }] });
  });
  it("a serious question the deep check left open keeps it in research", () => {
    expect(section({}, { deep: (r) => deepOk(r, ago(2), { open: ["The VIN was sold as salvage on an auction site"] }) })).toBe("investigating");
  });
});

describe("what an independent review got past it (2026-12-30)", () => {
  const says = (t: string, more: Partial<Ad> = {}, o: Opts = {}) => one({ more: [t, LONG], ...more }, o).p;
  it("the ad's own words: damage, too many owners or a loan never make a car to go and see, dear or not", () => {
    for (const price of [FAIR, OVER]) {
      expect(says("Minor cosmetic damage to the rear bumper.", { price }).section).toBe("excluded");
      expect(says("Dent on passenger door.", { price }).section).toBe("excluded");
      expect(says("6 previous owners.", { price }).section).toBe("excluded");
      expect(says("There is a lien on the title.", { price }).section).toBe("investigating");
      expect(says("I still owe on it.", { price }).section).toBe("investigating");
    }
    for (const t of ["No damage.", "Never had any body damage.", "3 previous owners.", "No lien on the title.", "No dents.", "Paintless dent repair available."]) expect(says(t), t).toMatchObject({ section: "look", needs: [{ code: "price-check" }] });
  });
  it("any question about this car or this sale the deep check left open holds it; its price or miles a year don't", () => {
    const left = (t: string) => section({}, { deep: (r) => deepOk(r, ago(2), { open: [t] }) });
    for (const t of ["Lien on the title", "Title not in seller's name", "Seller mentions a problem: check engine light on", "Payment-app deposit upfront", "sold as salvage on an auction site"]) expect(left(t), t).toBe("investigating");
    for (const t of ["Asking $15,900: high for cars like it", "Your rule \"Color: black\": not known yet", "Very high miles for its age", "For sale 3 separate times"]) expect(left(t), t).toBe("look");
  });
  it("what its photos may show is on its row, and water, an airbag, another VIN or odometer holds it", () => {
    const seen = (photoSigns: { hold: string[]; look: string[] }) => one({}, { deep: (r) => deepOk(r, ago(2), { priced: false, done: { ...ALL_DONE, priced: false }, photoSigns }) }).p;
    expect(seen({ hold: ["Possible water damage, photo 4"], look: [] }).section).toBe("investigating");
    expect(seen({ hold: [], look: ["Possible dent, photo 2"] })).toMatchObject({ section: "look", needs: [{ code: "wear", text: "Possible dent, photo 2" }, { code: "price-check" }] });
  });
  it("what the VIN's listing elsewhere said of its owners, use, auctions or service counts, months later", () => {
    const x = one();
    const gone = (facts: object) => {
      const s = sightingsOf([{ vin: vin(1), url: "https://old.example.com/9", price: 15_000, source: "dealer", firstSeen: ago(900), lastSeen: ago(400), track: null, car: { history: { provider: "AutoCheck", ...facts } } } as never]);
      return placeOf({ ...x, r: { ...x.r, past: s.map((y) => y.past!).filter(Boolean) } }, NOW).section;
    };
    expect(gone({ detail: { previousOwners: 5 } })).toBe("excluded");
    expect(gone({ owners: 5 })).toBe("excluded");
    expect(gone({ detail: { auctions: [{ date: "2024-01-01", sold: true }] } })).toBe("excluded");
    expect(gone({ detail: { uses: ["rideshare"] } })).toBe("excluded");
    expect(gone({ detail: { serviceGap: "declined" } })).toBe("excluded");
    expect(gone({ owners: 2 })).toBe("look");
  });
  it("a listing elsewhere reaches the car through the review itself", () => {
    const a = foundFrom(rowOf({ n: 1 })[0]);
    const s = { vin: vin(1), url: "https://old.example.com/9", price: 15_000, source: "dealer", firstSeen: ago(900), lastSeen: ago(400), past: { detail: { previousOwners: 5 } } };
    const [r] = reviewFound([a], SEARCH, { vins: {}, sightings: [...sightingsOf([a]), s as never], now: NOW, model: REFERENCE, askModel: REFERENCE });
    expect(r.past).toContainEqual({ detail: { previousOwners: 5 } });
    expect(r.outside).toBeUndefined();
  });
  it("a link to a dealer's whole inventory isn't the car's own", () => {
    for (const u of ["https://d.example.com/inventory?dealerid=10422", "https://d.example.com/inventory/used", "https://d.example.com/searchused.aspx"]) expect(section({ url: u }), u).toBe("investigating");
    for (const u of ["https://d.example.com/inventory?vehicleId=104221", "https://d.example.com/used/2020-toyota-camry-104221"]) expect(section({ url: u }), u).toBe("look");
  });
  it("another seller's ad for the same VIN that says it was a rental counts too", () => {
    const a: Ad = { n: 1, dealer: "First Motors" }, b: Ad = { n: 2, vin: vin(1), miles: 64_010, dealer: "Second Motors", url: "https://second.example.com/car/2", more: ["Former rental vehicle.", LONG] };
    expect(board([a, b]).of(a).p).toMatchObject({ section: "excluded", needs: [{ code: "use" }] });
  });
  it("a run opens the picks' pages before the ones that only keep a price fresh", () => {
    const picks = Array.from({ length: 6 }, (_, i): Ad => ({ n: i + 1, price: BARGAIN + i * 20, history: CLEAN, dealer: `P${i}`, url: `https://pick-${i}.example.com/car/${i + 1}`, seen: 13 }));
    const titled = Array.from({ length: 3 }, (_, i): Ad => ({ n: i + 20, price: FAIR + i * 20, dealer: `T${i}`, url: `https://titled-${i}.example.com/car/${i + 20}`, seen: 14 }));
    const urls = recheckPlan(board([...titled, ...picks]).items, new Map(), 12, NOW).map((x) => new URL(x.url).hostname.split("-")[0]);
    expect(urls.slice(0, 6)).toEqual(Array(6).fill("pick"));
    expect(urls.filter((u) => u === "titled")).toHaveLength(3);
  });
});

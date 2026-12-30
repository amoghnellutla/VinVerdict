import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { vinCheckDigit } from "@/lib/vin";
import { askFirst, bestAcross } from "./best";
import { cleanRun } from "./collector-run";
import { allDeep, withReport } from "./fixtures/deep-ok";
import { classifyListingPage, ledgerOf, listedKey, nextEntry, type ListedEntry } from "./listed";
import { noLongerListed, recheckPlan } from "./listed-plan";
import { readTrack, type SearchInput } from "./match";
import { moreFor } from "./more";
import { phoneNotes } from "./phone";
import { newGoodDeals, reviewFound, type Reviewed } from "./review";
import { deepCandidates, runView } from "./run-view";
import type { FoundListing } from "./store";
import { recommend } from "./workbook";

// A gone car (its listing's own page said so) is absent from every surface that recommends, and present under
// "No longer listed". Couldn't check keeps it.
const NOW = new Date("2026-12-17T18:00:00Z");
const SINCE = "2026-12-17T16:00:00Z";
const realVin = (serial: number) => {
  const v = `4T1BD1FK0GU${String(100000 + serial)}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const search: SearchInput = { name: "Camry", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2017, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: null };
const fbUrl = (i: number) => `https://www.facebook.com/marketplace/item/${9000 + i}/`;

const found = (i: number, o: Partial<MarketCar> = {}, extra: Partial<FoundListing> = {}): FoundListing => {
  const vin = realVin(i);
  const car: MarketCar = {
    id: `f${i}`, source: "you", vin, year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price: 11_000 + i * 250, miles: 80_000 + i * 1_500,
    feesIncluded: null, color: null, dealer: null, city: "Newark", state: "NJ", lat: null, lng: null, url: fbUrl(i), carfaxUrl: null,
    cleanTitle: true, accident: null, daysListed: 10, seller: "private", ...o,
  };
  return { id: i, searchId: 1, url: car.url!, source: "facebook", car, price: car.price, vin: car.vin, prices: [{ p: car.price, at: "2026-12-17T17:00:00Z" }], firstSeen: "2026-12-17T17:00:00Z", lastSeen: "2026-12-17T17:30:00Z", track: null, ...extra };
};
// Each car has his own clean history check on the tracker: since the Dec 24 Best so far fix a pick needs an independent
// "no accidents" and a clean title on record, so without it no car here would be on the board to take off.
const mine = { status: null, quote: null, note: "", at: "2026-12-17T17:00:00Z", history: "clean" as const };
const rows = Array.from({ length: 12 }, (_, i) => withReport(found(i + 1, {}, { track: mine })));
const vins = Object.fromEntries(rows.map((r) => [r.vin!, { valid: true, year: 2016, make: "TOYOTA", model: "Camry" }]));
const gone = (url: string): ListedEntry => ({ key: listedKey(url), url, state: "gone", at: "2026-12-17T17:45:00Z", goneAt: "2026-12-17T17:45:00Z", signal: "Facebook: listing isn't available anymore" });
const unknown = (url: string): ListedEntry => ({ key: listedKey(url), url, state: "unknown", at: "2026-12-17T17:45:00Z", why: "a bot check", listedAt: "2026-12-15T12:00:00Z" });
const review = (found: FoundListing[], listed?: ListedEntry[]) => reviewFound(found, search, { vins, sightings: [], now: NOW, ...(listed ? { listed: ledgerOf([listed]) } : {}) });
const items = (reviewed: Reviewed[]) => [{ search: { id: 1, name: "Camry" }, reviewed }];
const fits = rows.map((r) => ({ url: r.url, label: "x", where: "Facebook nyc", search: "Camry" }));

describe("a car whose listing is gone", () => {
  const before = review(rows);
  const top = before.find((r) => r.id === 1)!;
  it("(baseline) is the board's best car and a phone alert before the check", () => {
    expect(top.tier).toBe("good");
    expect(bestAcross(items(before), undefined, allDeep(NOW)).map((b) => b.r.id)).toContain(1);
    expect(newGoodDeals(before, SINCE, allDeep(NOW)).map((d) => d.url)).toContain(fbUrl(1));
    expect(runView(fits, before).worth.map((c) => c.r!.id)).toContain(1);
  });

  const after = review(rows, [gone(fbUrl(1))]);
  const car1 = after.find((r) => r.id === 1)!;
  it("is marked gone, with when and what showed it", () => {
    expect(car1.gone).toEqual({ url: fbUrl(1), at: "2026-12-17T17:45:00Z", signal: "Facebook: listing isn't available anymore" });
    expect(car1.flags).toContainEqual({ level: "check", text: "Taken down Dec 17 (Facebook: listing isn't available anymore)" });
  });
  it("is absent from Best so far, the board AI's finalists, ask-first and the near list", () => {
    expect(bestAcross(items(after), 8, allDeep(NOW)).map((b) => b.r.id)).not.toContain(1);
    expect(askFirst(items(after.map((r) => (r.id === 1 ? { ...r, vin: null, car: { ...r.car, vin: null } } : r)))).map((a) => a.r.id)).not.toContain(1);
  });
  it("is absent from phone alerts, the digest, the run's worth-a-look list and the deep check's candidates", () => {
    expect(newGoodDeals(after, SINCE, allDeep(NOW)).map((d) => d.url)).not.toContain(fbUrl(1));
    const v = runView(fits, after);
    expect(v.worth.map((c) => c.r!.id)).not.toContain(1);
    expect(deepCandidates(v).map((c) => c.r!.id)).not.toContain(1);
    const notes = phoneNotes([], v, SINCE);
    expect([...notes.urgent.map((n) => n.url), ...notes.digest.map((d) => d.url)]).not.toContain(fbUrl(1));
    const left = v.left.find((g) => g.cars.some((c) => c.r?.id === 1));
    expect(left?.cars.find((c) => c.r?.id === 1)?.why).toBe("Taken down Dec 17 (Facebook: listing isn't available anymore)");
  });
  it("is absent from the workbook's pick and 'a little more buys you'", () => {
    const rec = recommend(after, () => true);
    expect([rec.pick, rec.lightUse, ...rec.also, ...rec.checkFirst].map((r) => r?.id)).not.toContain(1);
    const near = review([...rows, found(40, { price: 15_900 })], [gone(fbUrl(40))]);
    expect(moreFor(near).flatMap((g) => g.cars.map((c) => c.id))).not.toContain(40);
  });
  it("is listed under 'No longer listed'", () => {
    expect(noLongerListed(items(after)).map((x) => x.r.id)).toEqual([1]);
    expect(noLongerListed(items(before))).toEqual([]);
  });
  it("doesn't come back through another listing of the same car without its VIN", () => {
    const twin = found(50, { vin: null, miles: 81_500, price: 11_250, url: "https://newjersey.craigslist.org/cto/d/newark-2016-camry-hybrid/7800000050.html" }, { source: "craigslist", vin: null });
    const r = review([...rows, twin], [gone(fbUrl(1))]);
    const shown = r.find((x) => x.id === 1 || x.id === 50)!;
    expect(shown.gone).toBeTruthy();
    expect(bestAcross(items(r), 8, allDeep(NOW)).map((b) => b.r.id)).not.toContain(50);
  });
});

describe("a car whose listing couldn't be checked", () => {
  it("negative control: a bot check, a timeout, a log-in wall keep the car, saying when it was last confirmed listed", () => {
    const r = review(rows, [unknown(fbUrl(1))]);
    const car1 = r.find((x) => x.id === 1)!;
    expect(car1.gone ?? null).toBeNull();
    expect(car1.listedNote).toBe("Couldn't check the listing on Dec 17 (a bot check); last confirmed listed Dec 15");
    expect(bestAcross(items(r), undefined, allDeep(NOW)).map((b) => b.r.id)).toContain(1);
    expect(newGoodDeals(r, SINCE, allDeep(NOW)).map((d) => d.url)).toContain(fbUrl(1));
  });
});

describe("from the page the collector saw to Best so far (end to end)", () => {
  const confirmed: ListedEntry = { key: listedKey(fbUrl(1)), url: fbUrl(1), state: "listed", at: "2026-12-15T12:00:00Z", listedAt: "2026-12-15T12:00:00Z" };
  const heading = "2016 Toyota Camry Hybrid XLE";
  const listing = `${heading}\n$11,250\nListed 2 days ago in Newark, NJ\n${"About this car. ".repeat(200)}`;
  const at = (e: Parameters<typeof classifyListingPage>[0]) => nextEntry(confirmed, e.url, classifyListingPage(e), "2026-12-17T17:45:00Z");
  const onBoard = (entry: ListedEntry) => bestAcross(items(review(rows, [entry])), undefined, allDeep(NOW)).map((b) => b.r.id).includes(1);
  const expect16 = { year: 2016, model: "Camry", vin: null };

  it.each([
    ["a bot check", { url: fbUrl(1), status: 200, title: "Verification Required", main: "Please wait while we verify your request", n: 120 }],
    ["a timeout", { url: fbUrl(1), error: "Timeout 45000ms exceeded" }],
    ["a log-in wall", { url: fbUrl(1), status: 200, final: "https://www.facebook.com/login/?next=x", main: "Log in to Facebook", n: 200 }],
    ["'similar cars: SOLD' under the listing", { url: fbUrl(1), status: 200, h1: heading, main: `${listing}\nToday's picks\n2015 Toyota Camry\nSold\n$9,500`, n: 9_000, expect: expect16 }],
    ["a review saying sold", { url: fbUrl(1), status: 200, h1: heading, main: `${listing}\nSeller reviews: "Sold me a great car"`, n: 9_000, expect: expect16 }],
  ])("negative control: %s keeps the car on Best so far", (_k, e) => {
    const entry = at(e);
    expect(entry.state).not.toBe("gone");
    expect(onBoard(entry)).toBe(true);
  });
  it("the site's own removed words take it off", () => {
    const entry = at({ url: fbUrl(1), status: 200, h1: "", main: "This listing isn't available anymore", n: 300 });
    expect(entry.state).toBe("gone");
    expect(onBoard(entry)).toBe(false);
  });
});

describe("Put it back", () => {
  it("the owner's restore (kept in the tracker) puts a car taken down by mistake back on every surface", () => {
    const kept = readTrack({ status: null, history: "clean", kept: { at: "2026-12-17T17:50:00Z" } } as Parameters<typeof readTrack>[0], NOW);
    expect(kept.kept).toEqual({ at: "2026-12-17T17:50:00.000Z" });
    const restored = rows.map((x) => (x.id === 1 ? { ...x, track: { ...kept, reports: x.track!.reports } } : x));
    const r = review(restored, [gone(fbUrl(1))]);
    expect(r.find((x) => x.id === 1)!.gone ?? null).toBeNull();
    expect(bestAcross(items(r), undefined, allDeep(NOW)).map((b) => b.r.id)).toContain(1);
    expect(noLongerListed(items(r))).toEqual([]);
  });
  it("a tracker save without it keeps nothing it didn't get; a bad date is dropped", () => {
    expect(readTrack({ status: "contacted" }, NOW).kept).toBeUndefined();
    expect(readTrack({ status: null, kept: { at: "soon" } } as Parameters<typeof readTrack>[0], NOW).kept).toBeUndefined();
  });
});

describe("the collector's recheck list and run report", () => {
  it("re-opens the current best cars, never-checked and oldest-confirmed first, never a listing already gone", () => {
    const ledger = ledgerOf([[
      gone(fbUrl(1)),
      { key: listedKey(fbUrl(2)), url: fbUrl(2), state: "listed", at: "2026-12-16T12:00:00Z", listedAt: "2026-12-16T12:00:00Z" },
      { key: listedKey(fbUrl(3)), url: fbUrl(3), state: "listed", at: "2026-12-14T12:00:00Z", listedAt: "2026-12-14T12:00:00Z" },
    ]]);
    const plan = recheckPlan(items(before()), ledger, 20);
    const urls = plan.map((p) => p.url);
    expect(urls).not.toContain(fbUrl(1));
    expect(urls.indexOf(fbUrl(3))).toBeLessThan(urls.indexOf(fbUrl(2)));
    // After every pick: cars whose title is on record have their price read again (9010 to 9012).
    expect(urls.slice(-4)).toEqual([2, 10, 11, 12].map(fbUrl));
    expect(plan[0].expect).toMatchObject({ year: 2016, model: "Camry" });
    expect(recheckPlan(items(before()), ledger, 2)).toHaveLength(2);
  });
  it("the run report carries the ledger, checked", () => {
    const run = cleanRun({ pages: [{ where: "Facebook nyc", read: 1 }], fits: [], deals: 0, listed: [gone(fbUrl(1)), { url: "javascript:x", state: "gone" }] });
    expect(run?.listed?.map((e) => e.url)).toEqual([fbUrl(1)]);
  });
});

function before() {
  return review(rows);
}

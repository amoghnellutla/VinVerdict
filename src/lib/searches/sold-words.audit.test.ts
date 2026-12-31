/**
 * A listing whose own page says the car is sold is never recommended, sent or "still listed" (audit of the 2026-12-27
 * 07:51 run: a Craigslist dealer's post kept its VIN and price above "This Honda Accord Hybrid has just been Sold", and
 * the car was put in the noon phone note). Read as a run reads it: cardToCar, then the review. The VIN is made up.
 */
import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import { vinCheckDigit } from "@/lib/vin";
import { decide } from "./eligibility";
import { carGone, classifyListingPage, goneWords, ledgerOf, listedKey } from "./listed";
import type { SavedSearch } from "./match";
import { reviewFound } from "./review";
import type { FoundListing } from "./store";

const URL_ = "https://www.craigslist.org/view/d/roseville-2018-honda-accord-hybrid/AbCdEf0123456789";
const V = ((v: string) => v.slice(0, 8) + vinCheckDigit(v) + v.slice(9))("1HGCV3F40JA999901");
const READ = new Date("2026-12-27T13:05:00Z");
const NOW = new Date("2026-12-27T17:00:00Z");
const post = (words: string) => `CL
sacramento >
for sale by dealer >
cars+trucks
Posted 9 days ago
2018 Honda Accord Hybrid Electric EX Sedan - $14,269 (Example Motors)
2018 Honda Accord Hybrid
VIN: ${V}
cylinders: 4 cylinders
drive: fwd
fuel: hybrid
odometer: 148,695
paint color: black
title status: clean
transmission: automatic
type: sedan
${words}
post id: 8010000000
posted: 9 days ago
updated: about an hour ago
Avoid scams, deal locally Beware wiring (e.g. Western Union), cashier checks, money orders, shipping.
${"help safety privacy terms about app ".repeat(8)}`;
const SOLD = "This Honda Accord Hybrid has just been Sold.\nUse the link below to view similar inventory from this dealership.";
const HERE = "One owner, runs great. Call to see it.";

const search = { id: 1, name: "Accord", make: "Honda", model: "Accord", yearMin: 2014, yearMax: null, maxPrice: 15_000, maxMiles: null, hybridOnly: true, zip: null, active: true } as unknown as SavedSearch;
const review = (words: string, listed?: Parameters<typeof reviewFound>[2]["listed"]) => {
  const car = cardToCar({ u: URL_, t: post(words) }, "craigslist.org", READ)!;
  const at = READ.toISOString();
  const row = { id: 1, searchId: 1, url: URL_, source: "craigslist.org", vin: car.vin, price: car.price, prices: [], car, firstSeen: at, lastSeen: at, track: null, research: null } as unknown as FoundListing;
  return reviewFound([row], search, { vins: { [V]: { valid: true, status: "decoded", year: 2018, make: "HONDA", model: "Accord" } }, now: NOW, listed, sightings: [], lastDealerRun: null } as unknown as Parameters<typeof reviewFound>[2])[0];
};

describe("a page that says its car is sold", () => {
  it("takes the car off, with what said so", () => {
    const r = review(SOLD);
    expect(r.gone).toMatchObject({ url: URL_, signal: "its own page says it has been sold" });
    expect(r.maybeSold).toBe(true);
    expect(decide(r, { now: NOW }).outcome).toBe("unavailable");
  });
  it("control: the same post without the sentence stays", () => {
    const r = review(HERE);
    expect(r.gone ?? null).toBeNull();
    expect(decide(r, { now: NOW }).outcome).not.toBe("unavailable");
  });
  it("comes back when its page showed the car again later", () => {
    const at = "2026-12-27T16:00:00Z";
    expect(review(SOLD, ledgerOf([[{ key: listedKey(URL_), url: URL_, state: "listed", at, listedAt: at }]])).gone ?? null).toBeNull();
    const l = { url: URL_, vin: V, firstSeen: READ.toISOString(), said: { at: READ.toISOString(), signal: "x" } };
    expect(carGone([{ ...l, kept: { at } }], undefined)).toBeNull();
    expect(carGone([l], undefined)).not.toBeNull();
  });
  it("re-opened (Still listed?), it's gone even though its VIN is on the page", () => {
    const e = { url: URL_, status: 200, n: 3_000, title: "2018 Honda Accord Hybrid for sale - Roseville, CA - craigslist", h1: "2018 Honda Accord Hybrid Electric EX Sedan - $14,269", expect: { year: 2018, model: "Accord", vin: V } };
    expect(classifyListingPage({ ...e, main: post(SOLD) })).toMatchObject({ state: "gone" });
    expect(classifyListingPage({ ...e, main: post(HERE) })).toEqual({ state: "listed" });
  });
  it.each([
    ["This Accord has been sold!", true],
    ["This\u00a0Honda\u00a0Accord\u00a0Hybrid\u00a0has\u00a0just\u00a0been\u00a0Sold.\r", true],
    ["**This vehicle has already been sold**", true],
    ["This car has been sold", true],
    ["Looks like that one got away", true],
    ["Don't let this be the one that got away.", false],
    ["I'll take the ad down once this Accord has been sold.", false],
    ["This Accord has been sold new and serviced by one Honda dealer.", false],
    ["This Accord has not been sold.", false],
    ["This Toyota Camry has been sold.", false],
    ["Our last Accord has been sold.", false],
    ["If this ad is up, the car is still for sale.", false],
  ])("%s", (words, gone) => {
    expect(goneWords(post(words), "Accord") !== null).toBe(gone);
  });
});

/** Month-end check of a national feed (Dec 31): 8 pages of one dealer platform said Sold in their own price box and all read as listed. */
describe("a dealer page whose price box says Sold", () => {
  const page = (box: string, more = "") => `2013 Toyota Camry Hybrid For Sale\nExample Cars\n(555) 010-0100\nHome\nInventory\nToyota\nCamry Hybrid\n2013 Toyota Camry Hybrid XLE\nXLE 4dr Sedan\n${box}\nMileage\n92,541\nPhotos (12)\n${more}`;
  it.each([
    [page("Price\nSold"), true],
    [page("Price: Sold"), true],
    [page("Asking Price\nSOLD"), true],
    [page("Price\n$9,500"), false],
    // Another car's sold box further down says nothing about this one.
    [page("Price\n$9,500", "Similar vehicles\n2014 Toyota Camry Hybrid LE\nPrice\nSold"), false],
    [page("Call for price", "Similar vehicles\n2014 Toyota Camry Hybrid LE\nPrice\nSold"), false],
    [page("Price\nSold as is, call"), false],
    [page("Price\nCall"), false],
  ])("%#", (text, gone) => {
    expect(goneWords(text, "Camry Hybrid") !== null).toBe(gone);
  });
  it("another model's box isn't this car's", () => expect(goneWords(page("Price\nSold"), "Accord")).toBeNull());
  it("the platform's own sold page", () => expect(goneWords("Example Cars\nWe're Sorry! This Vehicle Was Sold!\nShop other great deals", "Camry")).not.toBeNull());
});

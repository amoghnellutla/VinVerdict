import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hybridFrom, mergeMarket, parseAutoDev, parseMarketCheck, type MarketCar } from "./market";
import { cardToCar, collectHref, collectSource, freshCollected, linkVin, LISTING_LINK, mergeCollected, readCollectHash } from "./collect";
import { dealerMessage, excludedAddOns, feesIncluded, findLinks, leverage, siteRating } from "./offer";
import { parseBase } from "@/lib/cars/draft";
import { parseDetails } from "@/lib/workspace/local";
import { evidence, rankDeal } from "./rank";
import { dealSummaryText, parseDealSummary } from "./summary";
import { sameCar, sameSeller } from "@/lib/searches/review";

const mc = parseMarketCheck(JSON.parse(readFileSync("src/lib/deal/fixtures/mc-camry-hybrid-70k-100k.json", "utf8")));
const ad = parseAutoDev(JSON.parse(readFileSync("src/lib/deal/fixtures/ad-camry-2023.json", "utf8")));
// The owner's real car: 2023 Camry Hybrid LE, 85,515 mi, $18,790 including fees (CarGurus, Dec 2026).
const target = { price: 18_790, miles: 85_515, year: 2023, hybrid: true, model: "Camry" };

describe("the market feeds, read honestly", () => {
  it("MarketCheck: hybrids by their powertrain code, links kept, 'clean title: false' is 'not stated'", () => {
    expect(mc.length).toBeGreaterThan(30);
    expect(mc.every((c) => c.hybrid === true)).toBe(true);
    expect(mc.filter((c) => c.url).length).toBeGreaterThan(30);
    expect(mc.some((c) => c.cleanTitle === true)).toBe(true);
    expect(mc.every((c) => c.cleanTitle === true || c.cleanTitle === null)).toBe(true);
  });
  it("Auto.dev: gas Camrys are not hybrids, Carfax links kept, a $250,000 placeholder is dropped", () => {
    expect(ad.every((c) => c.hybrid === false)).toBe(true);
    expect(ad.some((c) => c.carfaxUrl?.startsWith("https://www.carfax.com/"))).toBe(true);
    const { cars, dropped } = mergeMarket([ad], { vin: null });
    expect(cars.some((c) => c.price === 250_000)).toBe(false);
    expect(dropped).toBeGreaterThan(0);
  });
  it("words: HEV / Hybrid / plug-in are electrified; Gasoline isn't; nothing said is unknown", () => {
    expect(hybridFrom("HEV")).toBe(true);
    expect(hybridFrom("Camry Hybrid LE")).toBe(true);
    expect(hybridFrom("Gasoline")).toBe(false);
    expect(hybridFrom(null, "")).toBeNull();
  });
  it("the same VIN from two feeds is one car; the car being checked is left out", () => {
    const a = { ...mc[0] };
    const b = { ...mc[0], id: "ad:x", source: "autodev" as const, carfaxUrl: "https://www.carfax.com/x" };
    const { cars } = mergeMarket([[a], [b], [mc[1]]], { vin: mc[1].vin });
    expect(cars).toHaveLength(1);
    expect(cars[0].carfaxUrl).toBe("https://www.carfax.com/x");
  });
});

describe("ranking the owner's real Camry Hybrid against real listings", () => {
  const { cars } = mergeMarket([mc, ad], { vin: "4T1C31AK7PU053724" });
  const r = rankDeal(target, cars)!;
  it("compares it only with 2023 hybrids near its miles (gas Camrys never)", () => {
    expect(r.n).toBeGreaterThanOrEqual(8);
    expect(r.cars.every((c) => c.hybrid === true)).toBe(true);
    expect(r.cars.every((c) => c.miles! >= r.rule.miles[0] && c.miles! <= r.rule.miles[1])).toBe(true);
    expect(r.cars.every((c) => c.year! >= r.rule.years[0] && c.year! <= r.rule.years[1])).toBe(true);
  });
  it("a label from its exact rank, and offers never above the asking price, cheapest first", () => {
    expect(["great", "good", "fair", "overpay"]).toContain(r.tier);
    expect(r.rank).toBeGreaterThanOrEqual(1);
    expect(r.offers.opening).toBeLessThanOrEqual(r.offers.target);
    expect(r.offers.target).toBeLessThanOrEqual(r.offers.walkAway);
    expect(r.offers.walkAway).toBeLessThanOrEqual(target.price);
    const ev = evidence(r);
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((c) => c.url)).toBe(true);
    for (let i = 1; i < ev.length; i++) expect(ev[i].adjusted).toBeGreaterThanOrEqual(ev[i - 1].adjusted);
  });
});

describe("labels follow Amogh's lines (top 1% / top 25% / middle / avoid)", () => {
  const car = (price: number, i: number): MarketCar => ({
    id: `t${i}`, source: "marketcheck", vin: null, year: 2023, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price, miles: 85_000,
    feesIncluded: null, color: null, dealer: null, city: null, state: null, lat: null, lng: null, url: `https://example.com/${i}`, carfaxUrl: null,
    cleanTitle: null, accident: null, daysListed: null, seller: "dealer",
  });
  const market = (n: number) => Array.from({ length: n }, (_, i) => car(20_000 + i * 100, i));
  it("cheapest of 100 is Great; top quarter Good; middle Fair; top quarter priciest Overpay", () => {
    expect(rankDeal({ ...target, price: 19_000, miles: 85_000 }, market(100))!.tier).toBe("great");
    expect(rankDeal({ ...target, price: 21_500, miles: 85_000 }, market(100))!.tier).toBe("good");
    expect(rankDeal({ ...target, price: 24_000, miles: 85_000 }, market(100))!.tier).toBe("fair");
    expect(rankDeal({ ...target, price: 29_000, miles: 85_000 }, market(100))!.tier).toBe("overpay");
  });
  it("cheapest of only 10 is Good, with the reason, never Great", () => {
    const r = rankDeal({ ...target, price: 19_000, miles: 85_000 }, market(10))!;
    expect(r.tier).toBe("good");
    expect(r.tierNote).toMatch(/at least 20/);
  });
  it("accidents reported are never compared; widening is said", () => {
    const m = market(12).map((c, i) => (i < 6 ? { ...c, accident: "reported" as const } : c));
    const r = rankDeal({ ...target, price: 20_500, miles: 85_000 }, m)!;
    expect(r.cars.every((c) => c.accident !== "reported")).toBe(true);
    // Widening that finds no more cars isn't kept or claimed.
    expect(r.rule).toMatchObject({ widened: [], years: [2023, 2023] });
    const spread = [...market(6), ...market(30).map((c, i) => ({ ...c, id: `w${i}`, year: 2022, miles: 110_000 }))];
    const w = rankDeal({ ...target, price: 20_500, miles: 85_000 }, spread)!;
    expect(w.n).toBeGreaterThanOrEqual(20);
    expect(w.rule.widened.join(" ")).toMatch(/model year either side/);
  });
  it("30% or more below the middle is 'Too cheap to trust', never a Great deal (the scam-bait price)", () => {
    // Real Craigslist scam ad (Dec 2026): a 2017 Accord with 73k miles for $3,409 among cars around $20,000.
    const bait = rankDeal({ ...target, price: 3_409, miles: 85_000 }, market(100))!;
    expect(bait.tier).toBe("suspect");
    expect(bait.belowMiddle).toBeGreaterThan(0.8);
    expect(bait.tierNote).toMatch(/below the middle price of the 100 similar cars/);
    // Even among only 3 cars; not with 2.
    expect(rankDeal({ ...target, price: 9_000, miles: 85_000 }, market(3))!.tier).toBe("suspect");
    expect(rankDeal({ ...target, price: 9_000, miles: 85_000 }, market(2))!.tier).not.toBe("suspect");
    // Just under 30% below is still ranked as a deal.
    const p50 = rankDeal({ ...target, price: 20_000, miles: 85_000 }, market(100))!.lines.p50;
    expect(rankDeal({ ...target, price: Math.ceil(p50 * 0.71), miles: 85_000 }, market(100))!.tier).toBe("great");
    expect(rankDeal({ ...target, price: Math.floor(p50 * 0.7), miles: 85_000 }, market(100))!.tier).toBe("suspect");
  });

  it("another listing priced like bait is left out: never the opening offer or evidence for the dealer", () => {
    const bait = { ...car(3_409, 999), url: "https://craigslist.org/view/d/bait/1" };
    const r = rankDeal({ ...target, price: 21_000, miles: 85_000 }, [...market(20), bait])!;
    expect(r.leftOut).toBe(1);
    expect(r.cars.some((c) => c.price === 3_409)).toBe(false);
    expect(r.offers.opening).toBeGreaterThanOrEqual(20_000);
    expect(evidence(r).some((c) => c.price === 3_409)).toBe(false);
    // Too few cars to know the middle: nothing is left out.
    expect(rankDeal({ ...target, price: 21_000, miles: 85_000 }, [...market(3), bait])!.leftOut).toBe(0);
    // A normal spread loses nothing.
    expect(rankDeal({ ...target, price: 21_000, miles: 85_000 }, market(100))!.leftOut).toBe(0);
  });

  it("already the cheapest: every offer is its own price, and it says so", () => {
    const r = rankDeal({ ...target, price: 19_000, miles: 85_000 }, market(30))!;
    expect(r.offers).toMatchObject({ opening: 19_000, target: 19_000, walkAway: 19_000, alreadyCheapest: true, targetIsMidpoint: false });
  });
});

describe("the Collect bookmark", () => {
  it("is valid JavaScript for this site only, and its link pattern catches listing pages", () => {
    const src = collectSource("https://vinverdict.vercel.app/some/path");
    expect(() => new Function(src)).not.toThrow();
    expect(src).toContain('"https://vinverdict.vercel.app"');
    expect(collectHref("https://vinverdict.vercel.app")).toMatch(/^javascript:/);
  });
  it("reads what it sends, keeps only http(s) links, caps the count", () => {
    const page = { from: "www.facebook.com", items: [{ u: "https://www.facebook.com/marketplace/item/123/", t: "$17,500\n2023 Toyota Camry Hybrid LE\nNewark, NJ\n88K miles" }, { u: "javascript:alert(1)", t: "$1" }] };
    const r = readCollectHash(`#collect=${encodeURIComponent(JSON.stringify(page))}`)!;
    expect(r.items).toHaveLength(1);
    expect(readCollectHash("#collect=%7Bbad")).toBeNull();
    expect(readCollectHash("#listing=x")).toBeNull();
  });
  it("a Facebook card and a Craigslist card become comparable cars with their links", () => {
    const fb = cardToCar({ u: "https://www.facebook.com/marketplace/item/123/", t: "$17,500\n2023 Toyota Camry Hybrid LE\nNewark, NJ\n88K miles" }, "facebook.com")!;
    expect(fb).toMatchObject({ year: 2023, make: "Toyota", model: "Camry", hybrid: true, price: 17_500, miles: 88_000, seller: "private", source: "you" });
    const cl = cardToCar({ u: "https://newjersey.craigslist.org/cto/d/clifton-2023-toyota-camry-hybrid/7801234567.html", t: "2023 Toyota Camry Hybrid LE - clean title 79k miles\n$18,200\nClifton" }, "craigslist.org")!;
    expect(cl).toMatchObject({ year: 2023, price: 18_200, miles: 79_000, hybrid: true, cleanTitle: true });
    expect(cardToCar({ u: "https://x.com/1", t: "Nice car, call me" }, "x.com")).toBeNull();
  });
  it("an opened Facebook listing's place ('Listed 11 weeks ago in Brooklyn, NY')", () => {
    const page = "2007 Toyota camry SE Sedan 4D\n$4,000\nListed 11 weeks ago in Brooklyn, NY\nAbout this vehicle\nDriven 148,000 miles";
    expect(cardToCar({ u: "https://www.facebook.com/marketplace/item/7/", t: page }, "facebook.com")).toMatchObject({ city: "Brooklyn", state: "NY", miles: 148_000 });
  });
  it("real Facebook cards (Dec 2026): a price drop's new price is first; '$1' and '$299' placeholders and parts aren't cars", () => {
    const u = "https://www.facebook.com/marketplace/item/1/";
    expect(cardToCar({ u, t: "$3,200\n$3,700\n2013 Toyota Camry SE\nEast Elmhurst, NY" }, "facebook.com")).toMatchObject({ year: 2013, model: "Camry", price: 3_200 });
    expect(cardToCar({ u, t: "$23,000\n$24,500\n2025 Toyota camry hybrid LE Sedan 4D\nBrooklyn, NY" }, "facebook.com")).toMatchObject({ year: 2025, price: 23_000, hybrid: true });
    for (const t of ["$1\n2009 Toyota camry hybrid SE Sedan 4D\nNew York, NY", "$299\n2024 Toyota camry se auto (natl)\nLinden, NJ", "$950\nToyota Camry rims\nBrooklyn, NY", "$85\n$100\n8th gen accord headlighs\nCamden, NJ"]) {
      expect(cardToCar({ u, t }, "facebook.com"), t).toBeNull();
    }
  });
  it("an opened Facebook listing, its description opened whole, keeps its price field and its salvage words (Dec 15)", () => {
    // The real page (Princeton, MN), with "See more" opened: the description names another price and a prior salvage title.
    const page = ["Log In", "Marketplace", "Browse all", "Categories", "Vehicles", "Toys & Games", "2017 Toyota camry hybrid XLE Sedan 4D", "$9,950", "Listed 10 hours ago in Princeton, MN",
      "Message", "About this vehicle", "Driven 113,800 miles", "Automatic transmission", "Fuel type: Hybrid", "40.0 MPG city · 37.0 MPG highway · 38.0 MPG combined", "2 owners",
      "Seller's description", "2017 Toyota Camry Hybrid XLE", "Only 113700 highway miles ", "Good tires", "Prior salvage title, inspection is done already ", "Everything works as it should ",
      "$9750 See less", "Princeton, MN · Location is approximate", "Seller information", "Seller details", "Joined Facebook in 2026", "Message", "Today's picks", "$30", "Drum Dolley"].join("\n");
    const c = cardToCar({ u: "https://www.facebook.com/marketplace/item/1102997896081306/", t: page }, "facebook.com")!;
    expect(c).toMatchObject({ year: 2017, model: "Camry", hybrid: true, price: 9_950, miles: 113_800, city: "Princeton", state: "MN" });
    expect(c.adText).toContain("Prior salvage title");
    expect(c.titleBranded).toBe(true); // a Stop on Auto search
    // The price drop's new price stays first on an opened page too.
    const dropped = "2015 Toyota camry hybrid LE\n$8,900\n$9,600\nListed 2 days ago in Newark, NJ\nDriven 120,000 miles\nSeller's description\nAsking $9,600 firm";
    expect(cardToCar({ u: "https://www.facebook.com/marketplace/item/2/", t: dropped }, "facebook.com")?.price).toBe(8_900);
  });
  it("collected cars: newest first, one per link", () => {
    const a = cardToCar({ u: "https://www.facebook.com/marketplace/item/1/", t: "$17,500 2023 Toyota Camry Hybrid 88K miles" }, "f")!;
    const b = { ...a, price: 17_000 };
    expect(mergeCollected([a], [b]).map((c) => c.price)).toEqual([17_000]);
  });
});

describe("negotiation, from the ad's own words (the owner's CarGurus page)", () => {
  const text = readFileSync("src/lib/listing/corpus/cases/72-cargurus-dealer-recommended.txt", "utf8");
  it("price includes fees; theft protection is left out of the price; 71 days and a $504 drop", () => {
    expect(feesIncluded(text)).toBe(true);
    expect(excludedAddOns(text)).toEqual(["theft protection / VIN etching"]);
    expect(leverage(text)).toEqual({ days: 71, dropped: 504 });
    expect(feesIncluded("Price $18,990 plus doc fee")).toBe(false);
  });
  it("the message: an out-the-door offer with no add-ons, similar cars with links, and the time on the lot", () => {
    const { cars } = mergeMarket([mc], { vin: null });
    const r = rankDeal(target, cars)!;
    const msg = dealerMessage({ car: "2023 Toyota Camry Hybrid LE", vinTail: "053724", offerOtd: 19_600, offerPrice: 18_300, evidence: evidence(r), addOns: ["theft protection / VIN etching"], days: 71, dropped: 504 });
    expect(msg).toContain("$19,600 out the door");
    expect(msg).toContain("no theft protection / VIN etching");
    expect(msg).toMatch(/https?:\/\//);
    expect(msg).toContain("listed 71 days and already dropped $504");
  });
  it("search links carry the year, miles and price", () => {
    const links = findLinks({ year: 2023, make: "Toyota", model: "Camry", hybrid: true, miles: 85_515, maxPrice: 18_790 });
    const fb = new URL(links.find((x) => x.site === "Facebook Marketplace")!.href);
    expect(Object.fromEntries(fb.searchParams)).toMatchObject({ query: "2023 Toyota Camry Hybrid", minYear: "2023", maxMileage: "100515", maxPrice: "18790" });
    expect(links.every((x) => x.href.startsWith("https://"))).toBe(true);
  });
});

describe("the message when nothing listed is cheaper", () => {
  it("says it's already one of the cheapest and asks only for the out-the-door total with nothing added", () => {
    const msg = dealerMessage({ car: "2023 Toyota Camry Hybrid LE", vinTail: null, offerOtd: 20_141, offerPrice: 18_790, evidence: [], addOns: [], days: null, dropped: null });
    expect(msg).toContain("already one of the cheapest");
    expect(msg).not.toContain("Similar cars listed right now");
  });
});

describe("the deal summary kept with a saved car", () => {
  const good = { tier: "good", cheaperThan: 98, n: 58, otd: 20_141, openOtd: 19_192, aimOtd: 19_619, walkOtd: 20_141, state: "NJ", at: "2026-12-05T08:00:00.000Z" };
  it("reads back and says itself in one line", () => {
    const d = parseDealSummary(good)!;
    expect(d).toEqual(good);
    expect(dealSummaryText(d)).toBe("Good deal: cheaper than 98% of 58 similar cars · aim for $19,619 out the door");
  });
  it("keeps a 'Too cheap to trust' answer and how far below the middle it was", () => {
    const d = parseDealSummary({ ...good, tier: "suspect", cheaperThan: 100, belowMiddle: 0.8291 })!;
    expect(d).toMatchObject({ tier: "suspect", belowMiddle: 0.829 });
    expect(dealSummaryText(d)).toMatch(/^Too cheap to trust: cheaper than 100% of 58 similar cars/);
    expect(parseDealSummary({ ...good, belowMiddle: 7 })!.belowMiddle).toBeUndefined();
  });
  it("anything tampered with is dropped, never stored", () => {
    for (const bad of [{ tier: "amazing" }, { cheaperThan: 140 }, { n: 0 }, { at: "yesterday" }]) expect(parseDealSummary({ ...good, ...bad }), JSON.stringify(bad)).toBeUndefined();
    expect(parseDealSummary({ ...good, otd: -5, state: "New Jersey" })).toMatchObject({ otd: null, state: null });
  });
  it("the owner's save keeps it (server check) and a visitor's list keeps it", () => {
    const base = parseBase({ vin: null, title: "2023 Toyota Camry", sourceHost: null, verdict: "clear", risk: 0, facts: { deal: good }, listingText: null })!;
    expect(base.facts.deal?.tier).toBe("good");
    expect(parseBase({ vin: null, title: "2023 Toyota Camry", sourceHost: null, verdict: "clear", risk: 0, facts: { deal: { tier: "x" } }, listingText: null })!.facts.deal).toBeUndefined();
    expect(parseDetails({ titleStatus: "clean", accident: "none", deal: good })?.deal?.n).toBe(58);
  });
});

describe("the listing site's own rating, quoted", () => {
  it("CarGurus: Great Deal, $2,429 below its market estimate", () => {
    const text = readFileSync("src/lib/listing/corpus/cases/72-cargurus-dealer-recommended.txt", "utf8");
    expect(siteRating(text, 18_790)).toEqual({ label: "Great Deal", diff: -2_429, marketValue: 21_219 });
  });
  it("above market, and nothing said is nothing", () => {
    expect(siteRating("This car is $900 above market", 20_000)).toEqual({ label: null, diff: 900, marketValue: 19_100 });
    expect(siteRating("Nice clean car", 20_000)).toBeNull();
  });
});

describe("the Cars.com search uses its make/model codes (its keyword search shows almost nothing)", () => {
  it("Camry Hybrid and CR-V", () => {
    const cam = findLinks({ year: 2023, make: "Toyota", model: "Camry", hybrid: true, miles: 85_515, maxPrice: 18_790 }).find((x) => x.site === "Cars.com")!.href;
    expect(cam).toContain("makes[]=toyota&models[]=toyota-camry_hybrid&year_min=2023&year_max=2023");
    const crv = findLinks({ year: 2020, make: "Honda", model: "CR-V", hybrid: false, miles: 60_000, maxPrice: 20_000 }).find((x) => x.site === "Cars.com")!.href;
    expect(crv).toContain("models[]=honda-cr_v&");
  });
});

describe("real Craigslist cards (Dec 2026 layout)", () => {
  it("photo dots are dropped; a weekly payment is not a price", () => {
    const dots = Array(20).fill("•").join("\n");
    const c = cardToCar({ u: "https://www.craigslist.org/view/d/tarrytown-2022-toyota/abc", t: `${dots}\n2022 Toyota Camry SE Hybrid\n11/7\n36k mi\nTarrytown\n$24,000` }, "craigslist.org")!;
    expect(c).toMatchObject({ year: 2022, model: "Camry", hybrid: true, price: 24_000, miles: 36_000, trim: "SE" });
    expect(cardToCar({ u: "https://www.craigslist.org/view/d/x/y", t: `${dots}\n2023 Mazda CX-5 2.5 S Carbon Edition AWD $99 PER WEEK AND YOU OWN IT!\n11/27\n68k mi` }, "craigslist.org")).toBeNull();
  });
  it("the bookmark's link pattern catches each site's listing links, not search pages", () => {
    const re = new RegExp(LISTING_LINK, "i");
    for (const u of [
      "https://www.craigslist.org/view/d/tarrytown-2022-toyota-camary-se/ojpjTN8Mvm4CRP88k5A7kh",
      "https://newjersey.craigslist.org/cto/d/clifton-2023-toyota/7801234567.html",
      "https://www.facebook.com/marketplace/item/1234567890/",
      "https://www.cars.com/vehicledetail/0d4acb39-e063-47f5-acc4-1d879c431a0f/",
    ]) expect(re.test(u), u).toBe(true);
    for (const u of ["https://newjersey.craigslist.org/search/cta?query=camry", "https://www.facebook.com/marketplace/search/?query=camry", "https://www.cars.com/shopping/results/"]) expect(re.test(u), u).toBe(false);
  });
});

describe("misspelt model names from private sellers", () => {
  it("'Camary' is a Camry, 'Corrola' a Corolla", () => {
    expect(cardToCar({ u: "https://www.craigslist.org/view/d/a/b", t: "2022 Toyota Camary SE Hybrid\n36k mi\n$24,000" }, "craigslist.org")).toMatchObject({ model: "Camry", hybrid: true });
    expect(cardToCar({ u: "https://www.craigslist.org/view/d/a/c", t: "2019 Toyota Corrola LE\n60k mi\n$14,500" }, "craigslist.org")).toMatchObject({ model: "Corolla" });
  });
});

describe("collected listings go stale", () => {
  it("each carries when it was collected; older than 21 days is dropped", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    const fresh = cardToCar({ u: "https://www.cars.com/vehicledetail/a/", t: "2023 Toyota Camry Hybrid LE\n$19,000\n80,000 mi" }, "cars.com", now)!;
    expect(fresh.seenAt).toBe("2026-12-05T12:00:00.000Z");
    const old = { ...fresh, url: "https://www.cars.com/vehicledetail/b/", seenAt: "2026-11-01T12:00:00.000Z" };
    expect(freshCollected([fresh, old], now).map((c) => c.url)).toEqual(["https://www.cars.com/vehicledetail/a/"]);
  });
});

describe("real Autotrader search cards (price without '$')", () => {
  it("'Great Price / 21,591' is the price; '82K mi' stays the miles", () => {
    const c = cardToCar({ u: "https://www.autotrader.com/cars-for-sale/vehicle/123", t: "Used\n2022 Toyota Camry\nSE\n82K mi\n Hybrid\nGreat Price\n21,591\nEst.\n$311/mo.*\nDealer Fees Included" }, "autotrader.com")!;
    expect(c).toMatchObject({ year: 2022, model: "Camry", price: 21_591, miles: 82_000, hybrid: true });
  });
});

describe("the page reader's own account of a page (2027-01-01)", () => {
  const SRC = collectSource("https://vinverdict.vercel.app");
  type Box = { href: string; text: string };
  /** The reader run on a made-up page: each card is a link in a box of its own. */
  function read(page: string, cards: Box[], vv: Record<string, unknown> = {}) {
    const links = cards.map(({ href, text }) => {
      const u = new URL(href);
      const a = { href: u.href, origin: u.origin, pathname: u.pathname, hostname: u.hostname, search: u.search, hash: u.hash, innerText: text, parentElement: null, querySelector: () => null, querySelectorAll: () => [], contains: (x: unknown) => x === a };
      return a;
    });
    const loc = new URL(page);
    const win: Record<string, unknown> = { open: (x: string) => { win.__vv = x; }, ...vv };
    new Function("window", "document", "location", "alert", SRC)(win, { querySelectorAll: () => links, body: { innerText: "" } }, { href: loc.href, origin: loc.origin, pathname: loc.pathname, hostname: loc.hostname, search: loc.search, hash: loc.hash }, () => {});
    const sent = typeof win.__vv === "string" ? (JSON.parse(decodeURIComponent(win.__vv.split("#collect=")[1])).items as { u: string; t: string }[]) : null;
    return { win, sent, out: win.__vvOut as { id: string; items: { u: string; t: string }[]; left: { u: string; why: string; t?: string }[]; n: Record<string, number> } | undefined };
  }
  const at = "https://www.autotrader.com/cars-for-sale/used-cars/honda/civic/";
  const cars = "https://www.cars.com/shopping/results/";

  it("Autotrader's price with no dollar sign is a price, and is handed on with its sign", () => {
    const text = "Used\n2015 Honda Civic\nLX\n239K mi\n3,499\nAspire Motoring LLC\n1,435 mi. away\nCheck Availability";
    const { sent } = read(at, [{ href: "https://www.autotrader.com/cars-for-sale/vehicle/790337875?x=1", text }]);
    expect(sent).toHaveLength(1);
    expect(sent![0].t).toContain("\n$3,499\n");
    expect(cardToCar(sent![0], "autotrader.com")).toMatchObject({ year: 2015, model: "Civic", price: 3_499, miles: 239_000 });
    const drop = read(at, [{ href: "https://www.autotrader.com/cars-for-sale/vehicle/794882515", text: "Used\n2015 Honda Civic\nLX\n266K mi\nGreat Price\nPrice Drop -$500\n5,499\nEst.\n$99/mo.*\nDealer Fees Included" }]).sent!;
    expect(cardToCar(drop[0], "autotrader.com")).toMatchObject({ price: 5_499, miles: 266_000 });
    // Anywhere else a bare number may be the miles.
    expect(read(cars, [{ href: "https://www.cars.com/vehicledetail/a1/", text }]).sent).toBeNull();
  });
  it("keeps the number a site carries after its ? or #, so its cards don't become one", () => {
    const t = "2015 Honda Civic LX\n$9,500\n80,000 mi";
    const u = (page: string, hrefs: string[]) => read(page, hrefs.map((href) => ({ href, text: t }))).sent!.map((i) => i.u);
    const cg = "https://www.cargurus.com/Cars/inventorylisting/viewDetailsFilterViewInventoryListing.action?zip=08540#listing=";
    expect(u("https://www.cargurus.com/search", [`${cg}463347531/NONE`, `${cg}463347532`])).toEqual(["https://www.cargurus.com/Cars/listing/463347531", "https://www.cargurus.com/Cars/listing/463347532"]);
    expect(u(at, ["https://www.autotrader.com/cars-for-sale/vehicledetails.xhtml?listingId=700000001&zip=1", "https://www.autotrader.com/cars-for-sale/vehicledetails.xhtml?zip=1&listingId=700000002"])).toEqual(["https://www.autotrader.com/cars-for-sale/vehicle/700000001", "https://www.autotrader.com/cars-for-sale/vehicle/700000002"]);
    // One already in the address stays, and tracking codes still go.
    expect(u(cars, ["https://www.cargurus.com/Cars/listing/463347531?sid=9", "https://www.cars.com/vehicledetail/a1/?aff=x"])).toEqual(["https://www.cargurus.com/Cars/listing/463347531", "https://www.cars.com/vehicledetail/a1/"]);
  });
  it("a page with no cars doesn't hand on the page before's", () => {
    expect(read(cars, [], { __vv: "https://x/collect#collect=%7B%22items%22%3A%5B%5D%7D" }).win.__vv).toBeNull();
    const { out } = read(cars, [], { __vvId: "p2", __vvOut: { id: "p1", items: [1] } });
    expect(out).toMatchObject({ id: "p2", items: [], left: [] });
  });
  it("says what it left out and why, and opens nothing, for a collector that gives the page's id", () => {
    const link = (n: number) => `https://www.cars.com/vehicledetail/${n}/`;
    const { out, sent } = read(cars, [{ href: link(1), text: "2015 Honda Civic LX\n$9,500\n80,000 mi" }, { href: link(1), text: "2015 Honda Civic LX\n$9,500\nSponsored" }, { href: link(2), text: "2014 Honda Civic\nCall for price" }, { href: link(3), text: "" }, { href: link(4), text: "$5,500" }], { __vvId: "p1", __vvMax: 400 });
    expect(sent).toBeNull();
    expect(out!.items.map((i) => i.u)).toEqual([link(1)]);
    expect(out!.n).toEqual({ dup: 1, "no-price": 1, "image-only": 1, malformed: 1 });
    expect(out!.left.find((x) => x.why === "no-price")).toMatchObject({ u: link(2), t: "2014 Honda Civic\nCall for price" });
  });
  it("stays plain ES5 and small enough for a bookmark", () => {
    const code = decodeURIComponent(collectHref("https://vinverdict.vercel.app").slice("javascript:".length));
    expect(() => new Function(code)).not.toThrow();
    expect(code.replace(/"(?:[^"\\]|\\.)*"/g, '""')).not.toMatch(/=>|\b(?:let|const)\b|`|\.\.\./);
    expect(code).not.toMatch(/(?:^|[;{}])\s*\/\//);
    expect(collectHref("https://vinverdict.vercel.app").length).toBeLessThan(8_000);
  });
});

describe("real Autolist search cards (collector's browser, Dec 23, 2026)", () => {
  // Autolist's cards link to its search page with the car's VIN in the fragment.
  const search = "https://www.autolist.com/listings#limit=20&make=Honda&model=Accord%20Hybrid&page=1&price_max=15000&radius=any&sort_filter=price:asc&year_min=2014";
  const card = "2014 Honda Accord Hybrid\u00a0Touring\n246,003 Miles\nColumbus, OH\nUrban auto outlet\n$6,390\nIncludes dealer fees\nest. $111/mo\nGOOD DEAL";
  it("the link pattern takes a card's VIN link and the car's own page, not the search page", () => {
    const re = new RegExp(LISTING_LINK, "i");
    expect(re.test(`${search}&vin=1HGCR6F75EA007880`)).toBe(true);
    expect(re.test("https://www.autolist.com/listings/1HGCR6F75EA007880")).toBe(true);
    expect(re.test(search)).toBe(false);
    expect(re.test("https://www.autolist.com/listings")).toBe(false);
  });
  it("the bookmark keeps each card as the car's own page by its VIN (one per car, not one for the whole page)", () => {
    const a = (vin: string, t: string) => {
      const u = new URL(`${search}&vin=${vin}`);
      return { href: u.href, origin: u.origin, pathname: u.pathname, hostname: u.hostname, hash: u.hash, innerText: t, parentElement: null, querySelector: () => null, querySelectorAll: () => [] };
    };
    const links = [a("1HGCR6F75EA007880", card), a("1HGCR6F50EA007655", card.replace("Touring", "EX-L").replace("$6,390", "$5,590"))];
    const loc = new URL(search);
    let sent = "";
    const win = { open: (x: string) => { sent = x; }, __vvMax: 400 };
    const doc = { querySelectorAll: () => links, body: { innerText: "" } };
    new Function("window", "document", "location", "alert", collectSource("https://vinverdict.vercel.app"))(win, doc, { href: loc.href, origin: loc.origin, pathname: loc.pathname, hostname: loc.hostname, hash: loc.hash }, () => {});
    const items = JSON.parse(decodeURIComponent(sent.split("#collect=")[1])).items as { u: string }[];
    expect(items.map((i) => i.u)).toEqual(["https://www.autolist.com/listings/1HGCR6F75EA007880", "https://www.autolist.com/listings/1HGCR6F50EA007655"]);
  });
  it("a card reads as its car, with the VIN its link names and no dealer name (the card cuts it short)", () => {
    const c = cardToCar({ u: "https://www.autolist.com/listings/1HGCR6F75EA007880", t: card }, "www.autolist.com")!;
    expect(c).toMatchObject({ vin: "1HGCR6F75EA007880", year: 2014, make: "Honda", model: "Accord", hybrid: true, trim: "Touring", price: 6_390, miles: 246_003, city: "Columbus", state: "OH", dealer: null, seller: "dealer" });
    const cam = cardToCar({ u: "https://www.autolist.com/listings/4T1BD1FK1FU165550", t: "2015 Toyota Camry Hybrid\u00a0SE\n126,822 Miles\nCarlstadt, NJ\n101 Motors LLC\n$12,194\nIncludes dealer fees\nest. $211/mo\nGREAT DEAL" }, "www.autolist.com")!;
    expect(cam).toMatchObject({ vin: "4T1BD1FK1FU165550", year: 2015, model: "Camry", hybrid: true, price: 12_194, miles: 126_822 });
  });
  it("CarSoup's cars, on AutoTempest's own pages, are read with the VIN their link names", () => {
    const u = "https://www.autotempest.com/vehicle/carsoup/ca12e660cdee41862be407da997dadd1/1HGCR6F75EA007880-44";
    expect(new RegExp(LISTING_LINK, "i").test(u)).toBe(true);
    expect(new RegExp(LISTING_LINK, "i").test("https://www.autotempest.com/results?make=honda&model=accord")).toBe(false);
    const c = cardToCar({ u, t: "2014 Honda Accord Hybrid EXL\n$12,345\n181,749 mi.\nOct 1st, 2026\n Hopkins, MN (440 mi. from 66952)\nLuther Hopkins Honda" }, "www.autotempest.com")!;
    expect(c).toMatchObject({ vin: "1HGCR6F75EA007880", year: 2014, make: "Honda", model: "Accord", hybrid: true, price: 12_345, miles: 181_749, state: "MN" });
  });
  it("PrivateAuto's private sellers, from AutoTempest's other sources, are read as private", () => {
    const u = "https://privateauto.com/listing/2022-toyota-corolla-vcswdyuiepc?utm_source=autotempest&utm_medium=referral";
    expect(new RegExp(LISTING_LINK, "i").test(u)).toBe(true);
    expect(new RegExp(LISTING_LINK, "i").test("https://privateauto.com/search?make=toyota")).toBe(false);
    const c = cardToCar({ u, t: "2022 Toyota Corolla LE\n$19,000\n39,050 mi.\n9 days ago\n Wilson, NC\nOne owner" }, "privateauto.com")!;
    expect(c).toMatchObject({ year: 2022, make: "Toyota", model: "Corolla", price: 19_000, miles: 39_050, state: "NC", seller: "private" });
  });
  it("joins the same car's CarGurus card from AutoTempest (no VIN there): one car, with the VIN", () => {
    const al = cardToCar({ u: "https://www.autolist.com/listings/1HGCR6F75EA007880", t: card }, "www.autolist.com")!;
    const cg = cardToCar({ u: "https://www.cargurus.com/Cars/listing/463347531", t: "2014 Honda Accord Hybrid Touring\n$6,390\n Good Deal\n246,003 mi.\nNov 4th\n Columbus, OH (447 mi. from 08540)\nUrban Auto Outlet\n14 Honda Accord Hybrid - 246,003 miles 47.7 mpg for $6,390 Good Deal\n Share" }, "www.cargurus.com")!;
    expect(cg.vin).toBeNull();
    const r = (c: MarketCar) => ({ vin: c.vin, price: c.price, car: c, url: c.url! });
    expect(sameCar(r(al), r(cg)) && sameSeller(r(al), r(cg))).toBe(true);
  });
  it("a VIN is taken from an Autolist link only, and only with a right check digit", () => {
    expect(linkVin("https://www.autolist.com/listings/1HGCR6F75EA007880")).toBe("1HGCR6F75EA007880");
    expect(linkVin("https://www.autolist.com/listings/1HGCR6F75EA007881")).toBeNull();
    // TrueCar's own address is its car's VIN (8 of 29 stored on Dec 25 had it only there).
    expect(linkVin("https://www.truecar.com/used-cars-for-sale/listing/1HGCR6F75EA007880/")).toBe("1HGCR6F75EA007880");
    expect(linkVin("https://www.truecar.com/used-cars-for-sale/listing/1HGCR6F75EA007880/2014-honda-accord/")).toBe("1HGCR6F75EA007880");
    expect(linkVin("https://www.truecar.com/used-cars-for-sale/listing/1HGCR6F75EA007881/2014-honda-accord/")).toBeNull();
    expect(linkVin("https://www.truecar.com/used-cars-for-sale/listings/?ref=1HGCR6F75EA007880")).toBeNull();
    expect(linkVin("https://evil.example/www.truecar.com/used-cars-for-sale/listing/1HGCR6F75EA007880/")).toBeNull();
    expect(linkVin("https://www.autolist.com/listings")).toBeNull();
  });
});

describe("real CarMax 'Price drop' cards", () => {
  it("new and old price together: the lower one is the price now", () => {
    const c = cardToCar({ u: "https://www.carmax.com/car/27000000", t: "Price drop\nView more\nCompare\n2021 Toyota Camry Hybrid\nLE\n27K mi\n$149 shipping · Dec 7-10\nEst. $386/mo\n$24,998\n$25,998" }, "carmax.com")!;
    expect(c).toMatchObject({ year: 2021, model: "Camry", hybrid: true, price: 24_998, miles: 27_000, trim: "LE" });
  });
});

describe("fees included in the price, dealer sites' wording (real pages, Dec 2026)", () => {
  it("a price's '*Includes Dealer Fees' footnote counts; Autotrader's payment estimate doesn't", () => {
    expect(feesIncluded("$21,099 *\n*Includes Dealer Fees\nPayment Calculator")).toBe(true);
    expect(feesIncluded("Estimate includes dealer fees: $799 Dealer… See more details")).toBe(false);
  });
});

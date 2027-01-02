import { deepOk, withReport } from "./fixtures/deep-ok";
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { keepPageReads, matches, readSearchForm, sourceOf, toRow, whyNot, type SearchInput } from "./match";
import { cleanTitleFrom, reviewFound, type Reviewed } from "./review";
import type { PriceModel } from "./price-model";
import { cardToCar, pageWordsFixed } from "@/lib/deal/collect";
import type { FoundListing } from "./store";

const NOW = new Date("2026-12-06T12:00:00Z");
const form = (o: Record<string, string>) => (k: string) => o[k] ?? null;

describe("saved search form", () => {
  it("reads Amogh's example: Camry Hybrid 2020–2024 up to $15k, 15,000 miles a year", () => {
    const r = readSearchForm(form({ make: "Toyota", model: "Camry Hybrid", minYear: "2020", maxYear: "2024", maxPrice: "$15,000", maxPerYear: "15000" }), NOW);
    expect(r).toEqual({ ok: true, value: expect.objectContaining({ make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2024, maxPrice: 15_000, maxPerYear: 15_000, seller: "all", name: "Toyota Camry Hybrid 2020–2024" }) });
  });
  it("refuses what it can't search", () => {
    expect(readSearchForm(form({ make: "T", model: "Camry" }), NOW).ok).toBe(false);
    expect(readSearchForm(form({ make: "Toyota", model: "<script>" }), NOW).ok).toBe(false);
    expect(readSearchForm(form({ make: "Toyota", model: "Camry", minYear: "2024", maxYear: "2020" }), NOW).ok).toBe(false);
    expect(readSearchForm(form({ make: "Toyota", model: "Camry", zip: "1234" }), NOW).ok).toBe(false);
  });
});

const car = (o: Partial<MarketCar> = {}): MarketCar => ({
  id: "x", source: "marketcheck", vin: null, year: 2022, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: 14_500, miles: 40_000,
  feesIncluded: null, color: null, dealer: "D", city: "Edison", state: "NJ", lat: null, lng: null, url: "https://d.example.com/1", carfaxUrl: null,
  cleanTitle: null, accident: null, daysListed: 20, seller: "dealer", ...o,
});
const search: SearchInput = { name: "s", make: "Toyota", model: "Camry", hybrid: true, minYear: 2020, maxYear: 2024, maxPrice: 15_000, maxMiles: null, maxPerYear: 15_000, seller: "all", cleanTitle: false, zip: null };

describe("does a found car fit the search?", () => {
  it("keeps a fit, drops what's outside the limits", () => {
    expect(matches(car(), search, NOW)).toBe(true);
    expect(matches(car({ price: 15_500 }), search, NOW)).toBe(false);
    expect(matches(car({ year: 2019 }), search, NOW)).toBe(false);
    expect(matches(car({ hybrid: null }), search, NOW)).toBe(false);
    expect(matches(car({ model: "Corolla" }), search, NOW)).toBe(false);
    expect(matches(car({ miles: 90_000 }), search, NOW)).toBe(false); // about 18,300 a year on a 2022
    // A reported accident is no longer outside the search (Dec 24 Best so far fix): the car is kept with its report and
    // the shared rule (lib/searches/eligibility) puts it under Needs history review, never a pick.
    expect(matches(car({ accident: "reported" }), search, NOW)).toBe(true);
    // A Facebook card without miles is kept: its page is read for them.
    expect(matches(car({ miles: null }), search, NOW)).toBe(true);
    expect(matches(car({ model: "Camry Hybrid" }), search, NOW)).toBe(true);
  });
  it("the daily dealer search never overwrites what a listing's own page said (run of Dec 15, 7:48 PM)", () => {
    // The feed said few miles; Queensboro Toyota's own page, opened by the collector, said 131,782: over the miles a year.
    const url = "https://www.queensborotoyota.com/vehicle/Used/2022/Toyota/Camry/4T1S31AK3NU599302/";
    const feed = toRow(car({ url, miles: 31_782, price: 14_900, vin: "4T1S31AK3NU599302" }), "queensborotoyota.com")!;
    const page = car({ url, miles: 131_782, price: 14_900, vin: "4T1S31AK3NU599302", adText: "2022 Toyota Camry Hybrid SE\nMileage: 131782" });
    const [kept] = keepPageReads([{ ...feed, price: 14_500 }], [{ url, car: page }]);
    expect(kept.car.miles).toBe(131_782);
    expect(kept.car.adText).toContain("Mileage");
    expect(kept.price).toBe(14_500); // the feed's newer price stays
    expect(whyNot({ ...kept.car, price: kept.price }, search, NOW)).toBe("perYear");
    // A car never opened keeps the feed's copy as it is.
    const other = toRow(car({ url: "https://dealer.example/2", miles: 30_000 }), "dealer.example")!;
    // (a copy since the Dec 24 Best so far fix, which keeps bad news an older read found: the same contents)
    expect(keepPageReads([other], [{ url: "https://dealer.example/2", car: car({ miles: 99_000 }) }])[0]).toEqual(other);
  });
  it("a car whose ad names no make or model the reader knows never fits (run of Dec 16, 1:34 PM: a Lincoln MKZ Hybrid in the Camry search)", () => {
    const camry = { ...search, minYear: 2013, maxYear: 2020, maxPerYear: null };
    const fb = (t: string) => cardToCar({ u: "https://www.facebook.com/marketplace/item/1234567890/", t }, "www.facebook.com", NOW)!;
    // The real card's words.
    const mkz = fb("$9,500\n2014 Lincoln mkz Hybrid Sedan 4D\nSan Francisco, CA\n120K miles");
    expect([mkz.make, mkz.model]).toEqual(["Lincoln", "MKZ"]);
    expect(whyNot(mkz, camry, NOW)).toBe("model");
    // A make the reader doesn't know at all: nothing named, so not a Camry either.
    expect(whyNot(car({ make: null, model: null, year: 2015 }), camry, NOW)).toBe("model");
    // A Camry Hybrid card still fits, with or without the make.
    expect(whyNot(fb("$9,500\n2015 Toyota camry hybrid LE Sedan 4D\nChicago, IL\n120K miles"), camry, NOW)).toBeNull();
    expect(whyNot(car({ make: null, model: "Camry", year: 2015 }), camry, NOW)).toBeNull();
  });
  it("a plug-in hybrid isn't one of a hybrid search's cars: its own car, with its own prices (run of Dec 11, 7:48 PM)", () => {
    const accord = { ...search, make: "Honda", model: "Accord", minYear: 2014, maxYear: 2027, maxPerYear: null };
    // The real post, opened: the title says Plug-in; Craigslist's own fields say only "hybrid".
    const page = ["CL", "washington, DC >", "northern virginia >", "for sale by dealer >", "cars+trucks", "Posted 15 days ago", "print",
      "2014 Honda Accord Plug-in Hybrid Sedan 4D - GUARANTEED APPROVAL FOR EVERYONE!!! - $11,450 (+ Prime Motors)", "2014 HONDA ACCORD",
      "VIN: JHMCR5F70EC000492", "fuel: hybrid", "odometer: 122,855", "title status: clean", "transmission: automatic", "type: sedan",
      "✅ Prime & Subprime Lending Available! We Finance Everyone!"].join("\n");
    const url = "https://www.craigslist.org/view/d/alexandria-2014-honda-accord-plug-in/fLdxSuLp8RGjecijNg2M1w";
    const phev = cardToCar({ u: url, t: page }, "craigslist", NOW)!;
    expect(phev.hybrid).toBe(true);
    expect(matches(phev, accord, NOW)).toBe(false);
    expect(whyNot(phev, accord, NOW)).toBe("plugIn");
    // Saved before this check, as a plain Accord: the Craigslist address still says plug-in.
    expect(whyNot(car({ make: "Honda", model: "Accord", year: 2014, url, adText: undefined }), accord, NOW)).toBe("plugIn");
    // A plain hybrid still fits, also when its ad says it needs no plugging in.
    expect(whyNot(car({ make: "Honda", model: "Accord", year: 2015, url: "https://www.craigslist.org/view/d/edison-2015-honda-accord-hybrid/skT4hmcmVHPqfMyqZ7L6Na", adText: "2015 Honda Accord Hybrid - $9,000\nNo need to plug in, 47 mpg" }), accord, NOW)).toBeNull();
  });
  it("'clean title only' keeps a card that doesn't state the title, drops one that says branded (live run 2026-12-11)", () => {
    const strict = { ...search, cleanTitle: true };
    // A Craigslist card as it was read: no title on it. Kept, so the collector opens it and reads the listing.
    const card = cardToCar({ u: "https://newyork.craigslist.org/view/d/west-babylon-2014-toyota-camry-hybri/1", t: "2022 Toyota Camry HYBRID LE\n8h ago\n28k mi\nWest Babylon\n$13,999" }, "craigslist", NOW)!;
    expect(matches(card, strict, NOW)).toBe(true);
    const branded = cardToCar({ u: "https://newyork.craigslist.org/view/d/x/2", t: "2022 Toyota Camry HYBRID LE REBUILT TITLE\n8h ago\n28k mi\nWest Babylon\n$9,999" }, "craigslist", NOW)!;
    expect(branded.titleBranded).toBe(true);
    expect(matches(branded, strict, NOW)).toBe(false);
    // Kept but never recommended: no clean title on record means no Worth a look, no alert.
    const r = reviewFound([found(1, { cleanTitle: null })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(cleanTitleFrom(r)).toBeNull();
    // A branded card under a search without the filter is a serious warning.
    const b = reviewFound([found(2, { titleBranded: true })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(b.stop).toBe(true);
  });
  it("a listing that sells like a dealer's is said, with what to ask", () => {
    const r = reviewFound([found(3, { seller: "dealer", dealerSigns: "it offers financing" })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(r.flags).toContainEqual({ level: "check", text: expect.stringMatching(/^Sells like a dealer \(it offers financing\): ask for the dealership's name and license/) });
  });
  it("a Facebook seller's reviews are about other cars: never this car's title, but a warning when they name a salvage title (run of Dec 16, 1:34 PM)", () => {
    // The real page's words (Sacramento, $13,700), its description still behind "See more".
    const page = ["2018 Honda Accord Hybrid", "$13,700", "Listed about an hour ago in Sacramento, CA", "Message", "About this vehicle", "Driven 136,000 miles",
      "Automatic transmission", "47.0 MPG city · 47.0 MPG highway · 47.0 MPG combined", "Seller's description", "2018 Honda Accord hybrid… See more",
      "Sacramento, CA · Location is approximate", "Seller information", "Seller details", "Seller reviews", "Sep 9, 2026",
      "Very happy with my purchase of a 2026 Honda Civic Hybrid with salvaged tittle. Seller was very transparent and allowed a professional inspection prior to finalizing the purchase.",
      "Sep 6, 2026", "I asked whether he had records of the repairs, whether aftermarket or OEM parts were used, and whether he had an alignment report.",
      "x".repeat(400)].join("\n");
    const url = "https://www.facebook.com/marketplace/item/1185079920675436/";
    const c = cardToCar({ u: url, t: page }, "www.facebook.com", NOW)!;
    expect(c.titleBranded).toBeUndefined();
    expect(c.reviewsBranded).toBe(true);
    expect(c.adText).not.toMatch(/salvaged/);
    const r = reviewFound([found(7, { ...c, url })], { model: "Accord", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(r.flags).toContainEqual({ level: "stop", text: expect.stringMatching(/^Its seller's reviews say a car they sold had a salvage or rebuilt title: this one's title may be branded too/) });
    expect(r.flags.some((f) => /The listing says the title is branded/.test(f.text))).toBe(false);
    // Saved before this fix (its words with the reviews, marked branded): read again the same way.
    const old = pageWordsFixed({ ...c, adText: page, titleBranded: true, reviewsBranded: undefined }, url);
    expect(old.titleBranded).toBeUndefined();
    expect(old.reviewsBranded).toBe(true);
    // A seller whose own description says salvage is still branded; plain reviews add nothing.
    const own = cardToCar({ u: url, t: page.replace("2018 Honda Accord hybrid… See more", "2018 Honda Accord hybrid, salvage title, runs great") }, "www.facebook.com", NOW)!;
    expect(own.titleBranded).toBe(true);
    const kind = cardToCar({ u: url, t: page.replace(/Very happy[^\n]+/, "Great seller, smooth sale.") }, "www.facebook.com", NOW)!;
    expect(kind.reviewsBranded).toBeUndefined();
  });
  it("a seller whose website name says it sells salvage cars is a stop, whatever the price (audit, Dec 14: asalvagecar.com)", () => {
    const url = "https://asalvagecar.com/vdp/24483835/Used-2014-Toyota-Camry-Hybrid-20145-4dr-Sdn-SE-Limited-Edition-Natl-for-sale-in-Denver-CO-80219";
    const r = reviewFound([found(6, { url, seller: "dealer" })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(r.flags).toContainEqual({ level: "stop", text: expect.stringMatching(/^Sold by asalvagecar\.com, whose name says it sells salvage or wrecked cars/) });
    expect(r.stop).toBe(true);
    const plain = reviewFound([found(7, { seller: "dealer" })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(plain.flags.some((f) => /^Sold by /.test(f.text))).toBe(false);
  });
  it("an ad that says to buy through eBay is a check, not a stop (a real Craigslist dealer post, Dec 11)", () => {
    const adText = "2013 Toyota Camry XLE Hybrid - $7,300 (San Diego)\nPrice is Firm\nPurchased through Ebay Motors secure checkout the price for this car is $7,300\nhttps://www.ebay.com/itm/237181806159\nClean Title\n195,500 miles\nSold by Dealer";
    const r = reviewFound([found(4, { seller: "dealer", adText })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(r.flags).toContainEqual({ level: "check", text: expect.stringMatching(/^Asks you to buy through eBay: open its eBay page yourself/) });
    expect(r.stop).toBe(false);
  });
  it("a private post's 'title status: missing' or 'lien' is said before paying, not silent", () => {
    const post = (ts: string) => ["2014 Toyota Camry Hybrid LE - $9,500 (austin)", "fuel: hybrid", "odometer: 120,345", `title status: ${ts}`, "Runs great, see it anytime."].join("\n");
    const review = (ts: string) => reviewFound([found(5, { seller: "private", adText: post(ts) })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(review("missing").flags).toContainEqual({ level: "check", text: expect.stringMatching(/^Title not in seller's name: /) });
    expect(review("lien").flags).toContainEqual({ level: "check", text: expect.stringMatching(/^Lien on the title: A lender still owns part of the car/) });
    expect(review("missing").stop).toBe(false);
    expect(review("clean").flags.some((f) => /^(Title not in|Lien on)/.test(f.text))).toBe(false);
  });
  it("a dealer who won't send the Carfax is a check on the board, not a stop", () => {
    const ad = "2015 Honda Accord Hybrid Touring $8,849 191,807 miles. Carfax is only available at our dealership, we are unable to provide it over the phone or through email.";
    const r = reviewFound([found(5, { adText: ad })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })[0];
    expect(r.flags).toContainEqual({ level: "check", text: expect.stringMatching(/^The seller won't send the history report: /) });
    expect(r.stop).toBe(false);
  });
  it("stores only http(s) links and names the source", () => {
    expect(toRow(car({ url: "javascript:alert(1)" }), "x")).toBeNull();
    expect(sourceOf("https://www.facebook.com/marketplace/item/1/")).toBe("facebook");
    expect(sourceOf("https://newjersey.craigslist.org/cto/d/x/1.html")).toBe("craigslist");
  });
});

const found = (i: number, o: Partial<MarketCar> = {}, extra: Partial<FoundListing> = {}): FoundListing => {
  const c = car({ id: `f${i}`, url: `https://d${i}.example.com/car`, price: 14_000 + i * 100, miles: 30_000 + i * 2_000, ...o });
  return { id: i, searchId: 1, url: c.url!, source: "marketcheck", car: c, price: c.price, vin: c.vin, prices: [{ p: c.price, at: "2026-12-01T00:00:00Z" }], firstSeen: "2026-12-01T00:00:00Z", lastSeen: "2026-12-06T00:00:00Z", track: null, ...extra };
};

describe("genuine? and best value first", () => {
  it("gives no deal label to a car far past the miles of the cars it's compared with (audit, Dec 13: a 231,149-mile Accord was a Good deal)", () => {
    const pool = Array.from({ length: 12 }, (_, i) => found(i, { price: 14_000 + ((i * 7) % 5) * 150, miles: 30_000 + i * 6_000 }));
    const r = reviewFound([...pool, found(50, { miles: 200_000, price: 13_200 })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW });
    const far = r.find((x) => x.id === 50)!;
    expect(far.typical).toBeNull();
    expect(far.tier).toBeNull();
    // A car within reach of the others is still judged.
    const near = reviewFound([...pool, found(51, { miles: 110_000, price: 13_200 })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW }).find((x) => x.id === 51)!;
    expect(near.typical).not.toBeNull();
  });

  it("flags a bad VIN, a VIN for another car, scam words, and a bait price; puts them last", () => {
    const list = [
      ...Array.from({ length: 10 }, (_, i) => found(i)),
      found(20, { vin: "4T1C31AK8RU067425" }),
      found(21, { vin: "1HGCV1F30LA000001", year: 2022 }),
      found(22, { adText: "2022 Toyota Camry Hybrid LE $9,000. I'm deployed overseas, the car is with a shipping company. Pay the deposit by gift card." }, { price: 9_000 }),
    ];
    const r = reviewFound(list, search, {
      vins: { "4T1C31AK8RU067425": { valid: true, year: 2024, make: "TOYOTA", model: "Camry" }, "1HGCV1F30LA000001": { valid: false } },
      sightings: [],
      now: NOW,
    });
    const by = (id: number) => r.find((x) => x.id === id)!;
    expect(by(20).flags.find((f) => f.level === "stop")?.text).toMatch(/decodes to a different car \(year 2024/);
    expect(by(21).flags[0].text).toMatch(/fails its check digit/);
    expect(by(22).stop).toBe(true);
    expect(r.slice(-3).every((x) => x.stop)).toBe(true);
    expect(by(3).flags.some((f) => f.text.startsWith("No VIN"))).toBe(true);
  });
  it("says when the same VIN is listed elsewhere at another price, and when a price dropped", () => {
    const f = found(1, { vin: "4T1C31AK8RU067425", year: 2024 }, { prices: [{ p: 15_000, at: "2026-11-20T00:00:00Z" }, { p: 14_100, at: "2026-12-05T00:00:00Z" }] });
    const r = reviewFound([f], search, { vins: { "4T1C31AK8RU067425": { valid: true, year: 2024, make: "TOYOTA", model: "Camry" } }, sightings: [{ vin: "4T1C31AK8RU067425", url: "https://fb.example/2", price: 12_500, source: "facebook" }], now: NOW });
    expect(r[0].flags.map((x) => x.text)).toEqual(expect.arrayContaining(["The VIN matches the ad (NHTSA)", expect.stringMatching(/also listed at \$12,500 \(facebook\)/), "Price down $900 since first seen"]));
  });
});


describe("Facebook bait without miles (real run, Dec 2026)", () => {
  it("a $1,000 '2024 Camry Hybrid' is too cheap to trust next to the dealer prices the search found", () => {
    const dealers = Array.from({ length: 8 }, (_, i) => found(10 + i, { price: 13_000 + i * 300 }));
    const bait = found(1, { price: 1_000, miles: null, url: "https://www.facebook.com/marketplace/item/1/", seller: "private" }, { source: "facebook", url: "https://www.facebook.com/marketplace/item/1/" });
    const r = reviewFound([...dealers, bait], search, { vins: {}, sightings: [], now: NOW });
    const b = r.find((x) => x.id === 1)!;
    expect(b.stop).toBe(true);
    expect(b.flags.find((f) => f.level === "stop")!.text).toMatch(/can.t be what this car costs/);
    expect(r[r.length - 1].id).toBe(1);
  });
});

describe("the same car on several sites", () => {
  it("is one row, with the other sites as links, and a lower price elsewhere is said", () => {
    const a = found(1, { miles: 52_000, price: 15_900 }, { source: "autotrader.com", url: "https://www.autotrader.com/cars-for-sale/vehicle/1", price: 15_900 });
    const b = found(2, { miles: 52_000, price: 15_700 }, { source: "www.cargurus.com", url: "https://www.cargurus.com/x/2", price: 15_700 });
    const r = reviewFound([a, b, found(3)], search, { vins: {}, sightings: [], now: NOW });
    expect(r).toHaveLength(2);
    const merged = r.find((x) => x.alsoOn.length)!;
    expect(merged.alsoOn).toHaveLength(1);
    expect(merged.flags.some((f) => /Also listed on .* at \$15,[79]00/.test(f.text))).toBe(true);
  });
});

describe("deal labels, may be sold, and the message to the seller", () => {
  const many = Array.from({ length: 24 }, (_, i) => found(100 + i, { price: 12_000 + i * 250, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3) }));
  it("labels every judged car by Amogh's lines among what the search found", () => {
    const wide = { ...search, maxPrice: 20_000 };
    const r = reviewFound(many, wide, { vins: {}, sightings: [], now: NOW });
    const tiers = r.map((x) => x.tier);
    expect(tiers.filter((t) => t === "great")).toHaveLength(1);
    expect(tiers.filter((t) => t === "good").length).toBeGreaterThanOrEqual(4);
    expect(tiers).toContain("overpay");
    // Fewer than 20 cars: never Great.
    expect(reviewFound(many.slice(0, 10), wide, { vins: {}, sightings: [], now: NOW }).some((x) => x.tier === "great")).toBe(false);
  });
  it("flags a listing gone from the latest searches", () => {
    const old = found(1, {}, { lastSeen: "2026-11-30T00:00:00Z" });
    const r = reviewFound([old, found(2, { miles: 60_000 })], search, { vins: {}, sightings: [], now: NOW, lastDealerRun: "2026-12-06T08:00:00Z" });
    expect(r.find((x) => x.id === 1)!.maybeSold).toBe(true);
    expect(r.find((x) => x.id === 2)!.maybeSold).toBe(false);
  });
  it("a dealer gets an out-the-door offer with cheaper comparable cars; a private seller is asked for the VIN and title first", async () => {
    const { sellerMessage } = await import("./review");
    const r = reviewFound(many, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const priciest = [...r].sort((a, b) => b.cost - a.cost)[0];
    const m = sellerMessage(priciest, r, (p) => p + 1_000);
    expect(m).toMatch(/I can do \$[\d,]+ out the door \(\$[\d,]+ for the car/);
    expect(m).toMatch(/Similar cars listed for less:\n- .+https:\/\/d\d+\.example\.com\/car/);
    const priv = { ...priciest, car: { ...priciest.car, seller: "private" as const }, vin: null };
    const pm = sellerMessage(priv, r, () => null);
    expect(pm).toMatch(/send the VIN and a photo of the title/);
    expect(pm).toMatch(/at a bank, after seeing it with my mechanic/);
    expect(pm).not.toMatch(/out the door/);
  });
});

describe("the PC's notice names new good deals only", () => {
  it("priced well: new since the run started, good or great, no warning, fits the search; a deal only once the board names it", async () => {
    const { leadsOf, newGoodDeals } = await import("./review");
    const many = Array.from({ length: 24 }, (_, i) => found(200 + i, { price: 12_000 + i * 250, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3), cleanTitle: true }, { firstSeen: i < 3 ? "2026-12-06T11:00:00Z" : "2026-12-01T00:00:00Z" }));
    const r = reviewFound(many, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const deals = leadsOf(r, "2026-12-06T10:00:00Z");
    expect(deals.length).toBeGreaterThan(0);
    expect(deals.every((d) => d.tier === "great" || d.tier === "good")).toBe(true);
    // Each says how far under typical it is (the reason it's a deal), in whole dollars.
    expect(deals.every((d) => d.under == null || (Number.isInteger(d.under) && d.under >= 100))).toBe(true);
    expect(deals.some((d) => d.under != null)).toBe(true);
    expect(deals.every((d) => ["https://d200.example.com/car", "https://d201.example.com/car", "https://d202.example.com/car"].includes(d.url))).toBe(true);
    expect(leadsOf(r, "2026-12-06T11:30:00Z")).toEqual([]);
    // None has a history, a VIN match or a deep check: to open first, never announced.
    expect(newGoodDeals(r, "2026-12-06T10:00:00Z")).toEqual([]);
    // Each says where its clean title comes from: here the listings' own words, which the phone alert must not call a record.
    expect(deals.every((d) => d.titleFrom === "listing")).toBe(true);
  });
});

describe("phone alerts: Great only, real VIN, clean title stated, no accident", () => {
  it("alerts only when every part of the rule holds", async () => {
    const { phoneWorthy } = await import("./review");
    const [base] = reviewFound([found(1)], search, { vins: {}, sightings: [], now: NOW });
    // Since the Dec 24 Best so far fix a phone alert is also a pick: a typical price, the fee basis and a named, dated
    // "no accidents, clean title" summary on record.
    const ok = { ...base, tier: "great" as const, typical: 16_000, vin: "1HGCM82633A004352", stop: false, flags: [{ level: "good" as const, text: "The VIN matches the ad (NHTSA)" }],
      car: { ...base.car, cleanTitle: true as const, feesIncluded: true, history: { accidents: 0, title: "clean" as const, provider: "AutoCheck" as const, asOf: "2026-12-05", channel: "history-section" as const } } };
    // And a complete deep check since Dec 25.
    const worthy = (r: Reviewed) => phoneWorthy(r, { deep: deepOk(r, NOW) });
    expect(worthy(ok)).toBe(true);
    expect(worthy({ ...ok, flags: [] })).toBe(false); // NHTSA hasn't confirmed the VIN is this car
    expect(worthy({ ...ok, tier: "good" })).toBe(true); // a verified Good deal alerts too (a narrow search never has a Great one)
    expect(worthy({ ...ok, tier: "fair" })).toBe(false);
    expect(worthy({ ...ok, vin: null })).toBe(false); // no VIN in the listing
    expect(worthy({ ...ok, vin: "1HGCM82643A004352" })).toBe(false); // check digit wrong
    expect(worthy({ ...ok, car: { ...ok.car, cleanTitle: null } })).toBe(false); // title not stated
    expect(worthy({ ...ok, car: { ...ok.car, accident: "reported" } })).toBe(false);
    expect(worthy({ ...ok, flags: [{ level: "check", text: "The listing mentions an accident" }] })).toBe(false);
    expect(worthy({ ...ok, check: { level: "stop", text: "Serious: salvage", recalls: null } })).toBe(false);
  });
});

describe("negotiation tracker", () => {
  it("keeps known statuses, a sane quote and a plain-text note", async () => {
    const { readTrack } = await import("./match");
    expect(readTrack({ status: "offer", quote: "$17,450", note: "Doc fee $699" }, NOW)).toEqual({ status: "offer", quote: 17_450, note: "Doc fee $699", at: NOW.toISOString(), history: null, nicb: null });
    expect(readTrack({ status: "hacked", quote: "12", note: 5, history: "trust me" }, NOW)).toEqual({ status: null, quote: null, note: "", at: NOW.toISOString(), history: null, nicb: null });
    expect(readTrack({ history: "clean" }, NOW).history).toBe("clean");
    expect(readTrack({ history: "problem" }, NOW).history).toBe("problem");
    expect(readTrack({ quote: 900_000 }, NOW).quote).toBeNull();
    expect(readTrack({ note: "a\u0000b\u0007c" + "x".repeat(600) }, NOW).note).toHaveLength(500);
    expect(readTrack({ note: "line one\nline two" }, NOW).note).toBe("line one\nline two");
  });
});

describe("miles that went down", () => {
  const VIN = "4T1C31AK8RU067425";
  it("doubts an ad when the same VIN is listed elsewhere with clearly more miles, and keeps it off phone alerts", async () => {
    const { phoneWorthy } = await import("./review");
    const f = found(1, { vin: VIN, year: 2024, miles: 18_000, cleanTitle: true });
    const r = reviewFound([f], search, { vins: {}, sightings: [{ vin: VIN, url: "https://fb.example/9", price: 14_000, source: "facebook", miles: 41_500, firstSeen: "2026-11-15T00:00:00Z" }], now: NOW });
    const flag = r[0].flags.find((x) => x.text.startsWith("Miles went down"));
    expect(flag?.text).toMatch(/41,500 miles \(facebook\), 23,500 more than this ad/);
    expect(phoneWorthy({ ...r[0], tier: "great", vin: "1HGCM82633A004352" })).toBe(false);
  });
  it("stays quiet for small differences, more miles later, unknown miles, or the same listing", () => {
    const f = found(1, { vin: VIN, year: 2024, miles: 18_000 });
    const quiet = (s: { url: string; miles: number | null; firstSeen?: string }) =>
      reviewFound([f], search, { vins: {}, sightings: [{ vin: VIN, price: f.price, source: "cars.com", ...s }], now: NOW })[0].flags.some((x) => x.text.startsWith("Miles went down"));
    expect(quiet({ url: "https://x.example/1", miles: 19_500 })).toBe(false); // under 3,000 more: odometer read at different times
    expect(quiet({ url: "https://x.example/1", miles: 12_000 })).toBe(false); // fewer elsewhere: this ad is the later, higher one
    expect(quiet({ url: "https://x.example/1", miles: null })).toBe(false);
    expect(quiet({ url: f.url, miles: 60_000 })).toBe(false); // its own row
    // A NEWER listing with more miles is the car driven since (and relisted), not a rollback; no date, no claim.
    expect(quiet({ url: "https://x.example/2", miles: 60_000, firstSeen: "2026-12-05T00:00:00Z" })).toBe(false);
    expect(quiet({ url: "https://x.example/3", miles: 60_000 })).toBe(false);
    expect(quiet({ url: "https://x.example/4", miles: 60_000, firstSeen: "2026-11-01T00:00:00Z" })).toBe(true);
    expect(quiet({ url: "https://x.example/5", miles: 20_500, firstSeen: "2026-11-01T00:00:00Z" })).toBe(false); // older, but only 2,500 more
  });
});

describe("the message asks what this car's own findings say to ask", () => {
  it("the same car cheaper elsewhere, odometer doubt, missing miles, recalls, and a long listing", async () => {
    const { sellerMessage, sellerAsks } = await import("./review");
    const [base] = reviewFound([found(1, { daysListed: 70 })], search, { vins: {}, sightings: [], now: NOW });
    const dealer = {
      ...base,
      alsoOn: [{ source: "Cars.com", url: "https://cars.example/9", price: base.price - 600 }, { source: "CarMax", url: "https://carmax.example/1", price: base.price + 500 }],
      flags: [...base.flags, { level: "check" as const, text: "Miles went down: the same VIN is listed with 60,000 miles (facebook)" }],
      check: { level: "ok" as const, text: "", recalls: 2 },
    };
    const m = sellerMessage(dealer, [dealer], (p) => p + 1_200);
    expect(m).toContain(`listed on Cars.com for $${(base.price - 600).toLocaleString("en-US")} (https://cars.example/9). Can you match that price?`);
    expect(m).toContain(`that's $${(base.price - 600 + 1_200).toLocaleString("en-US")} out the door`);
    expect(m).toContain("clear photo of the odometer");
    expect(m).toContain("NHTSA lists 2 recalls for the 2022 model year: please confirm they're done");
    expect(m).toContain("listed for 70 days");
    expect(m).not.toContain("CarMax"); // a pricier listing isn't quoted
    const priv = { ...dealer, car: { ...dealer.car, seller: "private" as const, miles: null } };
    const pm = sellerMessage(priv, [priv], () => null);
    expect(pm).toContain("How many miles does it have?");
    expect(pm).toContain("A dealer does recall repairs free");
    expect(sellerAsks({ ...base, alsoOn: [], check: undefined }).lines).toEqual([]);
  });

  it("asks what owners of its model year most report (What breaks next), when the server worked it out", async () => {
    const { sellerMessage } = await import("./review");
    const ask = "Owners of the 2022 Camry Hybrid most often report problems with the brakes. Has it had any trouble or repairs there, and do you have the records?";
    const [r] = reviewFound([found(1)], search, { vins: {}, sightings: [], now: NOW, breaks: () => ask });
    expect(r.breaksAsk).toBe(ask);
    expect(sellerMessage(r, [r], () => null)).toContain(ask);
    const [none] = reviewFound([found(1)], search, { vins: {}, sightings: [], now: NOW });
    expect(none.breaksAsk).toBeUndefined();
  });
});

describe("a private seller whose VIN a dealer also lists", () => {
  it("is flagged (curbstoning or a borrowed car), kept off phone alerts, and a dealer listing reads 'by a dealer'", async () => {
    const { phoneWorthy, sellerAsks } = await import("./review");
    const VIN = "4T1C31AK8RU067425";
    const f = found(1, { vin: VIN, year: 2024, seller: "private", cleanTitle: true }, { source: "facebook" });
    const [r] = reviewFound([f], search, { vins: {}, sightings: [{ vin: VIN, url: "https://dealer.example/7", price: 15_900, source: "dealer", miles: 30_000 }], now: NOW });
    expect(r.flags.find((x) => x.text.startsWith("A dealer lists this same VIN"))?.text).toMatch(/at \$15,900: the "private seller" may be the dealer/);
    expect(phoneWorthy({ ...r, tier: "great", vin: "1HGCM82633A004352" })).toBe(false);
    // A dealer car seen at another dealer isn't flagged; nor a private car seen only on Facebook again.
    const d = reviewFound([found(2, { vin: VIN, year: 2024 })], search, { vins: {}, sightings: [{ vin: VIN, url: "https://dealer.example/8", price: 15_900, source: "dealer" }], now: NOW })[0];
    expect(d.flags.some((x) => x.text.startsWith("A dealer lists"))).toBe(false);
    expect(sellerAsks({ ...r, alsoOn: [{ source: "Dealer (via MarketCheck)", url: "https://dealer.example/7", price: 10_000 }] }).lines[0]).toMatch(/listed by a dealer for \$10,000/);
  });

  // Dec 24, 19:48 run: a 2014 Accord Touring, "private" on Facebook, on Autotrader with "price includes dealer fees".
  it("also when a big site's listing of the VIN says it's a dealer's; the site's name alone doesn't count", () => {
    const VIN = "1HGCR6F79EA007218";
    const fb = found(1, { vin: VIN, year: 2014, seller: "private", cleanTitle: true }, { source: "facebook" });
    const said = (car: Parameters<typeof found>[1]) => reviewFound([fb, found(2, { vin: VIN, year: 2014, seller: "dealer", ...car }, { source: "autotrader.com" })], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW })
      .find((r) => r.url === fb.url)!.flags.some((x) => x.text.startsWith("A dealer lists this same VIN"));
    expect(said({ feesIncluded: true })).toBe(true);
    expect(said({ dealerSigns: "it offers financing" })).toBe(true);
    expect(said({})).toBe(false);
    expect(said({ feesIncluded: true, vin: "1HGCR6F79EA007219" })).toBe(false);
  });
});

describe("counter to a dealer's quote", () => {
  it("targets the listing's own out the door, or a cheaper comparable's, and asks what was added", async () => {
    const { counterOffer } = await import("./review");
    const otdAt = (p: number) => Math.round(p * 1.07 + 400);
    const [car] = reviewFound([found(1, { price: 18_000, miles: 40_000, year: 2022 })], { ...search, maxPrice: 25_000 }, { vins: {}, sightings: [], now: NOW });
    // Quote above the listing's out the door, no cheaper car: the target is the listing's out the door.
    const a = counterOffer(car, [car], 21_000, otdAt)!;
    expect(a).toMatchObject({ target: otdAt(18_000), basis: "listing", over: 21_000 - otdAt(18_000) });
    // Its dealer fee isn't known: the gap may include a doc fee, so a documented one is accepted.
    expect(a.message).toContain(`before any doc fee, so the quote is $${(21_000 - otdAt(18_000)).toLocaleString("en-US")} more`);
    expect(a.message).toContain("plus your documented doc fee");
    const withFee = { ...car, car: { ...car.car, fee: { amount: 499, source: "ad" } as never } };
    const f = counterOffer(withFee, [withFee], 21_000, otdAt)!;
    expect(f.message).toContain("with the $499 fee");
    expect(f.message).toContain("has been added");
    expect(f.message).not.toContain("documented doc fee");
    // A comparable car for less: the target is its out the door, with its link.
    const cheap = reviewFound([found(1, { price: 18_000, miles: 40_000, year: 2022 }), found(2, { price: 16_500, miles: 45_000, year: 2022 })], { ...search, maxPrice: 25_000 }, { vins: {}, sightings: [], now: NOW });
    const me = cheap.find((x) => x.id === 1)!;
    const b = counterOffer(me, cheap, 20_000, otdAt)!;
    expect(b).toMatchObject({ target: otdAt(16_500), basis: "comparable" });
    expect(b.message).toContain("https://d2.example.com/car");
    // At or under the target: nothing to counter. No out the door: nothing said.
    expect(counterOffer(car, [car], otdAt(18_000), otdAt)).toBeNull();
    expect(counterOffer(car, [car], 21_000, () => null)).toBeNull();
  });
});


describe("price drops on the cars you're working on", () => {
  it("names a drop since the run started on an active tracked car only", async () => {
    const { trackedDrops } = await import("./review");
    const since = "2026-12-06T10:00:00Z";
    const prices = [{ p: 15_000, at: "2026-12-01T00:00:00Z" }, { p: 14_400, at: "2026-12-06T11:00:00Z" }];
    const mk = (i: number, status: string | null, o: Partial<FoundListing> = {}) => found(i, { price: 14_400, miles: 30_000 }, { prices, track: status ? ({ status, quote: null, note: "", at: since } as never) : null, ...o });
    const r = reviewFound([mk(1, "offer"), mk(2, null), mk(3, "passed"), mk(4, "contacted", { prices: [{ p: 15_000, at: "2026-12-01T00:00:00Z" }, { p: 14_400, at: "2026-12-05T00:00:00Z" }] })], search, { vins: {}, sightings: [], now: NOW });
    const d = trackedDrops(r, since);
    expect(d.map((x) => [x.url, x.drop])).toEqual([["https://d1.example.com/car", 600]]); // not untracked, not passed, not a drop before the run
  });
});

describe("a car with a fraud doubt is never recommended", () => {
  it("leaves new-deal notices; the doubt is either flag", async () => {
    const { fraudDoubt, pricedWell } = await import("./review");
    const many = Array.from({ length: 24 }, (_, i) => found(400 + i, { price: 12_000 + i * 250, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3) }, { firstSeen: "2026-12-06T11:00:00Z" }));
    const r = reviewFound(many, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const best = r.find((x) => x.tier === "great" || x.tier === "good")!;
    expect(pricedWell(r, "2026-12-06T10:00:00Z").some((d) => d.url === best.url)).toBe(true);
    best.flags.push({ level: "check", text: "A dealer lists this same VIN at $15,900: ..." });
    expect(fraudDoubt(best)).toBe(true);
    expect(pricedWell(r, "2026-12-06T10:00:00Z").some((d) => d.url === best.url)).toBe(false);
    expect(fraudDoubt({ flags: [{ level: "check", text: "Miles went down: ..." }] })).toBe(true);
    expect(fraudDoubt({ flags: [{ level: "check", text: "Heavy use: about 20,000 miles a year" }] })).toBe(false);
  });
});

describe("the same car on two sites is one row", () => {
  it("joins a dealer's listing and an aggregator's (exact odometer, or rounded miles at the same price), not different cars", async () => {
    const { sameCar } = await import("./review");
    const c = (o: Partial<MarketCar>, price: number, vin: string | null = null) => ({ vin, price, car: { ...car(), ...o } });
    // Real pairs from the test account's spreadsheet.
    expect(sameCar(c({ year: 2022, trim: "LE", miles: 122_903 }, 15_495, "4T1C31AK3NU577272"), c({ year: 2022, trim: "LE", miles: 122_903 }, 16_315))).toBe(true);
    expect(sameCar(c({ year: 2023, trim: "LE", miles: 85_000 }, 18_790), c({ year: 2023, trim: "LE", miles: 85_515 }, 18_790))).toBe(true);
    expect(sameCar(c({ year: 2020, trim: "LE", miles: 135_000 }, 15_769), c({ year: 2020, trim: "LE", miles: 135_477 }, 15_769, "4T1C31AK9LU545441"))).toBe(true);
    // Different cars: two VINs; another year; another trim; round miles at different prices; just similar miles.
    expect(sameCar(c({ year: 2021, miles: 94_561 }, 14_500, "4T1C31AK1MU023856"), c({ year: 2021, miles: 94_561 }, 14_500, "4T1C31AK3MU022434"))).toBe(false);
    expect(sameCar(c({ year: 2021, miles: 122_903 }, 15_000), c({ year: 2022, miles: 122_903 }, 15_000))).toBe(false);
    expect(sameCar(c({ year: 2022, trim: "LE", miles: 122_903 }, 15_000), c({ year: 2022, trim: "SE", miles: 122_903 }, 15_000))).toBe(false);
    expect(sameCar(c({ year: 2022, miles: 120_000 }, 18_510), c({ year: 2022, miles: 120_000 }, 19_400))).toBe(false);
    expect(sameCar(c({ year: 2022, miles: 122_903 }, 15_495), c({ year: 2022, miles: 122_950 }, 15_495))).toBe(false); // two exact readings 47 apart: two cars
  });
  it("a company ending doesn't make two dealers (run audit 2026-12-22: one Accord Hybrid notified twice)", async () => {
    const { sameSeller } = await import("./review");
    const d = (dealer: string | null, seller: "dealer" | "private" | null = "dealer") => ({ car: { ...car(), dealer, seller } });
    expect(sameSeller(d("Austin Auto Assistance LLC"), d("Austin Auto Assistance"))).toBe(true);
    expect(sameSeller(d("Autohaus Expo, Inc."), d("AUTOHAUS EXPO"))).toBe(true);
    // Still two sellers: different names, or a dealer and a private seller.
    expect(sameSeller(d("Austin Auto Assistance LLC"), d("Austin Auto Group LLC"))).toBe(false);
    expect(sameSeller(d("Austin Auto Assistance"), d(null, "private"))).toBe(false);
  });
  it("a Craigslist repost is the same car until something says otherwise (live run 2026-12-11)", async () => {
    const { sameCar } = await import("./review");
    const B = "https://www.craigslist.org/view/d/";
    const c = (url: string, o: Partial<MarketCar>, price: number, vin: string | null = null) => ({ url, vin, price, car: { ...car(), ...o } });
    // One Las Vegas dealer's 2016 Camry Hybrid, posted eight times: an opened post (VIN, miles) and a card (neither).
    const opened = c(B + "las-vegas-16-camry-xle-hybrid-lamotors/g3PVeCiSTcfVVubJR411ek", { year: 2016, miles: 110_000 }, 10_999, "4T1BD1FK0GU186259");
    const card = c(B + "las-vegas-16-camry-xle-hybrid-lamotors/kZGNodWZ8Z4nAWH9Tnguof", { year: 2016, miles: null }, 10_999);
    expect(sameCar(opened, card)).toBe(true);
    // The same title words but another price, another year, other miles or another VIN: another car.
    expect(sameCar(opened, { ...card, price: 11_499 })).toBe(false);
    expect(sameCar(opened, { ...card, car: { ...card.car, year: 2015 } })).toBe(false);
    expect(sameCar(opened, { ...card, car: { ...card.car, miles: 96_512 } })).toBe(false);
    expect(sameCar(opened, { ...card, vin: "4T1BD1FK1GU190000" })).toBe(false);
    expect(sameCar(opened, c(B + "las-vegas-2016-toyota-camry-hybrid/x", { year: 2016, miles: null }, 10_999))).toBe(false);
  });
  it("a reposted car is one row: first seen when it was first found, not 'may have sold' while a repost is up", () => {
    const B = "https://www.craigslist.org/view/d/las-vegas-16-camry-xle-hybrid-lamotors/";
    const old = found(1, { year: 2022, miles: 50_123, vin: "4T1C31AK3NU577272", url: B + "old", price: 14_000 }, { source: "craigslist", url: B + "old", price: 14_000, firstSeen: "2026-11-20T00:00:00Z", lastSeen: "2026-11-28T00:00:00Z" });
    const fresh = found(2, { year: 2022, miles: null, url: B + "new", price: 14_000 }, { source: "craigslist", url: B + "new", price: 14_000, firstSeen: "2026-12-06T08:00:00Z", lastSeen: "2026-12-06T08:00:00Z" });
    const rows = reviewFound([old, fresh], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ url: B + "old", firstSeen: "2026-11-20T00:00:00Z", isNew: false, maybeSold: false });
    expect(rows[0].alsoOn.map((a) => a.url)).toEqual([B + "new"]);
    expect(rows[0].flags.some((f) => /may have sold/.test(f.text))).toBe(false);
  });
});

/** These tests are about the order among cars the board names (`recommend`'s `cleared`); one below is about the gate itself. */
const any = () => true;

describe("the Excel workbook", () => {
  const SITE = "https://vinverdict.vercel.app";
  const asRows = (r: ReturnType<typeof reviewFound>) => r.map((x) => ({ ...x, otd: x.price + 1_000, distance: 42 }));
  const text = (b: Uint8Array) => new TextDecoder().decode(b);

  it("has Our pick, Dealers and Private sellers; links; a listing's words stay text, never a formula", async () => {
    const { searchWorkbook } = await import("./workbook");
    const { writeXlsx } = await import("@/lib/xlsx");
    const many = Array.from({ length: 24 }, (_, i) =>
      found(500 + i, { price: 12_000 + i * 250, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3), seller: i % 4 === 0 ? "private" : "dealer", trim: i === 1 ? "=cmd|' /C calc'!A0" : "LE" }),
    );
    const r = reviewFound(many, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const sheets = searchWorkbook({ searchName: "Camry Hybrid", rows: asRows(r), site: SITE, state: "New Jersey", when: NOW });
    expect(sheets.map((x) => x.name)).toEqual(["Our pick", "Dealers", "Private sellers"]);
    expect(sheets[1].rows.length - 1 + sheets[2].rows.length - 1).toBe(r.length);
    expect(sheets[2].rows.slice(1).length).toBe(r.filter((x) => x.car.seller === "private").length);
    const file = text(writeXlsx(sheets));
    expect(file).toContain("xl/worksheets/sheet3.xml");
    expect(file).toContain('Target="https://d500.example.com/car" TargetMode="External"');
    expect(file).toMatch(/Target="https:\/\/vinverdict\.vercel\.app\/#check=/);
    expect(file).toContain("=cmd|&apos;".replace("&apos;", "'")); // the words are there as text
    expect(file).not.toMatch(/<f>/); // and nothing is a formula
  });

  it("recommends a Great deal (top 1%) when there is one, else says it's the best deal in the sheet", async () => {
    const { recommend, searchWorkbook } = await import("./workbook");
    const many = Array.from({ length: 24 }, (_, i) => found(600 + i, { price: 12_000 + i * 250, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3), cleanTitle: true }));
    const r = reviewFound(many, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const rec = recommend(r, any);
    expect(rec.kind).toBe("great");
    expect(rec.pick?.tier).toBe("great");
    expect(rec.also.length).toBeGreaterThan(0);
    const pick = searchWorkbook({ searchName: "s", rows: asRows(r), site: SITE, state: null, when: NOW, cleared: any })[0];
    expect(JSON.stringify(pick.rows)).toContain("Our pick: a Great deal (top 1%");
    expect(JSON.stringify(pick.rows)).toContain("with a clean title on record");
    // Only the board says which cars may be named: without its word there's no pick, whatever the price label.
    expect(recommend(r)).toMatchObject({ pick: null, kind: null, lightUse: null, also: [] });
    expect(recommend(r, (x) => x === rec.also[0]).pick).toBe(rec.also[0]);
    expect(JSON.stringify(searchWorkbook({ searchName: "s", rows: asRows(r), site: SITE, state: null, when: NOW })[0].rows)).toContain("No pick yet");
    // Fewer than 20 cars: no Great label, so the pick is the best in the sheet.
    const few = reviewFound(many.slice(0, 10), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    expect(recommend(few, any).kind).toBe("best");
    expect(JSON.stringify(searchWorkbook({ searchName: "s", rows: asRows(few), site: SITE, state: null, when: NOW, cleared: any })[0].rows)).toContain("the best deal in this sheet");
  });

  it("never recommends a car with a serious warning or a fraud doubt; prefers a checked VIN and light use", async () => {
    const { recommend } = await import("./workbook");
    const many = Array.from({ length: 24 }, (_, i) => found(700 + i, { price: 12_000 + i * 250, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3), cleanTitle: true }));
    const r = reviewFound(many, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const first = recommend(r, any).pick!;
    first.flags.push({ level: "check", text: "Miles went down: ..." });
    expect(recommend(r, any).pick).not.toBe(first);
  });

  it("recommends only a car with a clean title on record; with none, no pick, and the best deals to title-check first", async () => {
    const { recommend, searchWorkbook } = await import("./workbook");
    const { writeXlsx } = await import("@/lib/xlsx");
    // Nothing on record: Amogh's case (dealer feed rows with no Carfax clean-title flag).
    const bare = Array.from({ length: 24 }, (_, i) => found(800 + i, { price: 14_000 + (i % 8) * 150, miles: 40_000 + (i % 6) * 3_000, year: 2021 + (i % 3), vin: null }));
    const r = reviewFound(bare, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const rec = recommend(r, any);
    expect(rec.pick).toBeNull();
    expect(rec.kind).toBeNull();
    expect(rec.checkFirst.length).toBeGreaterThan(0);
    const sheets = searchWorkbook({ searchName: "s", rows: asRows(r), site: SITE, state: null, when: NOW });
    const words = JSON.stringify(sheets[0].rows);
    expect(words).toContain("No pick yet: no car here has passed every check");
    expect(words).toContain("Closest to verified");
    expect(text(writeXlsx(sheets))).not.toMatch(/<f>/);
    // One car checked clean by the owner becomes the pick; one checked "problem" never is.
    const best = rec.checkFirst[0];
    const checked = reviewFound(bare.map((f) => (f.url === best.url ? { ...f, track: { status: null, quote: null, note: "", at: NOW.toISOString(), history: "clean" as const } } : f)), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    expect(recommend(checked, any).pick?.url).toBe(best.url);
    const bad = reviewFound(bare.map((f) => (f.url === best.url ? { ...f, car: { ...f.car, cleanTitle: true }, track: { status: null, quote: null, note: "", at: NOW.toISOString(), history: "problem" as const } } : f)), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const badRow = bad.find((x) => x.url === best.url)!;
    expect(badRow.stop).toBe(true);
    expect(recommend(bad, any).pick?.url).not.toBe(best.url);
  });
});

describe("priced like a rebuilt or salvage car (Amogh's three branded Accords)", () => {
  // 23 cars near $15,000 and one at about 25% under: the shape of the Accord search where the cheapest were branded.
  const cars = (o: Partial<MarketCar> = {}, track: FoundListing["track"] = null) => [
    ...Array.from({ length: 23 }, (_, i) => found(900 + i, { price: 15_000 + (i % 5) * 200, miles: 40_013 + i * 397, year: 2022 })),
    found(950, { price: 11_300, miles: 42_000, year: 2022, vin: "1HGCV3F56MA000119", ...o }, { track }),
  ];
  const cheap = (list: ReturnType<typeof reviewFound>) => list.find((x) => x.url === "https://d950.example.com/car")!;

  it("gets no deal label, a title warning with the free checks, and is never a notice, a phone alert or a pick", async () => {
    const { phoneWorthy, pricedWell, TITLE_RISK_FLAG } = await import("./review");
    const { recommend } = await import("./workbook");
    const r = reviewFound(cars(), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const c = cheap(r);
    expect(c.titleRisk).toBe(true);
    expect(c.tier).toBeNull();
    expect(c.stop).toBe(false); // not "too risky": the owner can still check it
    expect(c.flags.find((f) => f.text.startsWith(TITLE_RISK_FLAG))?.text).toMatch(/about \d+% \(\$[\d,]+\) under a typical price\..*so do real bargains.*NICB VINCheck/);
    expect(pricedWell(r, "2026-11-01T00:00:00Z").some((d) => d.url === c.url)).toBe(false);
    expect(phoneWorthy({ ...c, tier: "great" })).toBe(false);
    expect(recommend(r, any).pick?.url).not.toBe(c.url);
    // Listed after the cars that can be judged.
    expect(r.indexOf(c)).toBeGreaterThan(r.findIndex((x) => x.tier != null));
  });

  it("is judged normally with a clean title on record (Carfax via the feed, the listing, or the owner's check)", () => {
    const viaFeed = cheap(reviewFound(cars({ cleanTitle: true }), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW }));
    expect(viaFeed.titleRisk).toBe(false);
    expect(viaFeed.tier).toBe("great");
    const yours = cheap(reviewFound(cars({}, { status: null, quote: null, note: "", at: NOW.toISOString(), history: "clean" }), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW }));
    expect(yours.titleRisk).toBe(false);
    expect(yours.flags.some((f) => f.level === "good" && f.text.startsWith("Your history check: clean"))).toBe(true);
  });

  it("a new Facebook account selling far under typical is questioned even when the ad says clean title (run of Dec 15, 7:48 PM)", async () => {
    const { NEW_ACCOUNT_FLAG, phoneWorthy } = await import("./review");
    const ad = (joined: number) => ["2022 Toyota Camry Hybrid LE", "$11,300", "Listed 8 hours ago in Princeton, MN", "Driven 42,000 miles", "Fuel type: Hybrid", "Clean title",
      "Seller's description", "2022 Toyota Camry Hybrid LE, runs great", "Seller information", "Ed", `Joined Facebook in ${joined}`].join("\n");
    const fb = (joined: number) => cheap(reviewFound(cars({ cleanTitle: true, seller: "private", url: "https://d950.example.com/car", adText: ad(joined) }), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW }));
    const fresh = fb(2026);
    const flag = fresh.flags.find((f) => f.text.startsWith(NEW_ACCOUNT_FLAG));
    expect(flag?.level).toBe("check");
    expect(flag?.text).toMatch(/about \d+% under\).*seller's ID matching the name on the title.*never pay a deposit/);
    expect(fresh.stop).toBe(false); // a question, not a verdict: people do join to sell one car
    const verified = { ...fresh, tier: "great" as const, vin: "1HGCM82633A004352", flags: [...fresh.flags, { level: "good" as const, text: "The VIN matches the ad (NHTSA)" }] };
    expect(phoneWorthy(verified)).toBe(false);
    // An older account, or the same new account at a normal price, gets no such question.
    expect(fb(2015).flags.some((f) => f.text.startsWith(NEW_ACCOUNT_FLAG))).toBe(false);
    const normal = cheap(reviewFound(cars({ cleanTitle: true, seller: "private", price: 15_100, adText: ad(2026) }), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW }));
    expect(normal.flags.some((f) => f.text.startsWith(NEW_ACCOUNT_FLAG))).toBe(false);
  });

  it("names where the title stands, and links a web search only for a real VIN", async () => {
    const { titleText, vinSearchLink } = await import("./export");
    const r = reviewFound(cars(), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    expect(titleText(cheap(r))).toBe("Check first: title question");
    expect(titleText({ ...cheap(r), titleRisk: false, source: "dealer", car: { ...cheap(r).car, cleanTitle: true } })).toBe("Clean (Carfax, via feed)");
    expect(titleText({ ...cheap(r), source: "cargurus.com", car: { ...cheap(r).car, cleanTitle: true } })).toBe("Clean (listing says)");
    expect(vinSearchLink("1hgcv3f56ma000119")).toBe("https://www.google.com/search?q=%221HGCV3F56MA000119%22");
    expect(vinSearchLink("NOT A VIN")).toBeNull();
    expect(vinSearchLink(null)).toBeNull();
  });

  it("a record found online for the VIN takes a car out of every pick; finding nothing clears nothing", async () => {
    const { recommend } = await import("./workbook");
    const { noAccidentSeen } = await import("./review");
    const at = NOW.toISOString();
    const vin = "1HGCV3F56MA000119";
    const clean = () => cars({ cleanTitle: true }); // the cheap car with Carfax's clean-title flag: normally the pick
    const run = (research: Record<string, { verdict: "problem" | "damage" | "none"; headline: string; at: string }>) => reviewFound(clean(), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW, research });
    expect(recommend(run({}), any).pick?.url).toBe("https://d950.example.com/car");
    const bad = run({ [vin]: { verdict: "problem", headline: "Online record for this VIN (bid.cars): Sale document: AL - Salvage Certificate.", at } });
    expect(cheap(bad).stop).toBe(true);
    expect(cheap(bad).flags.some((f) => f.level === "stop" && /Salvage Certificate/.test(f.text))).toBe(true);
    expect(recommend(bad, any).pick?.url).not.toBe("https://d950.example.com/car");
    const dented = run({ [vin]: { verdict: "damage", headline: "Online record of damage for this VIN (bid.cars): Primary damage: Rear end.", at } });
    expect(noAccidentSeen(cheap(dented))).toBe(false);
    expect(recommend(dented, any).pick?.url).not.toBe("https://d950.example.com/car");
    const nothing = run({ [vin]: { verdict: "none", headline: "No auction, salvage or damage record found online", at } });
    expect(cheap(nothing).flags.some((f) => /found online/.test(f.text))).toBe(false); // no flag: not proof of anything
    expect(cheap(nothing).research?.verdict).toBe("none");
    // And it never clears a car priced like a rebuilt one.
    const risky = reviewFound(cars(), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW, research: { [vin]: { verdict: "none", headline: "x", at } } });
    expect(cheap(risky).titleRisk).toBe(true);
  });

  it("reads the auction record's facts: the flip, miles that went down, and a title from another state", async () => {
    const { fraudDoubt } = await import("./review");
    const at = NOW.toISOString();
    const vin = "1HGCV3F56MA000119";
    const record = (o: object) => ({ site: "bid.cars", auction: true, miles: null, date: "2026-09-14", doc: null, ...o });
    const run = (records: object[], verdict: "problem" | "none" = "problem") =>
      cheap(reviewFound(cars({ cleanTitle: true }), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW, research: { [vin]: { verdict, headline: "Online record for this VIN: This VIN has a sale record on bid.cars", at, records: records as never } } }));
    // Sold at auction, now at a dealer (the test car is a dealer's, 42,000 miles, in NJ).
    expect(run([record({})]).flags.some((f) => f.level === "stop" && /Sold at auction \(2026-09-14\) and now on a dealer's lot: the usual rebuilt flip/.test(f.text))).toBe(true);
    // The auction recorded more miles than the ad shows.
    const rolled = run([record({ miles: 68_126 })]);
    expect(rolled.flags.find((f) => f.text.startsWith("Miles went down"))?.text).toMatch(/bid\.cars recorded 68,126 miles \(2026-09-14\), 26,126 more than this ad/);
    expect(fraudDoubt(rolled)).toBe(true);
    // A miles figure on an ordinary page (it could be another car's) is only a check.
    expect(run([record({ auction: false, site: "dealer.example", miles: 68_126 })], "none").flags.find((f) => f.text.startsWith("Miles went down"))?.level).toBe("check");
    // An Alabama salvage certificate, the car now for sale in New Jersey.
    expect(run([record({ doc: { state: "AL", kind: "salvage certificate" } })]).flags.some((f) => /^Title washing risk: bid\.cars shows a AL salvage certificate for this VIN, and it's now for sale in NJ/.test(f.text))).toBe(true);
    expect(run([record({ doc: { state: "NJ", kind: "salvage certificate" } })]).flags.some((f) => f.text.startsWith("Title washing"))).toBe(false);
  });

  it("the owner's NICB result: a record is serious and cancels any clean-title claim; none found clears nothing", async () => {
    const { cleanTitleFrom } = await import("./review");
    const track = (nicb: "record" | "none") => ({ status: null, quote: null, note: "", at: NOW.toISOString(), nicb });
    const bad = cheap(reviewFound(cars({ cleanTitle: true }, track("record")), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW }));
    expect(bad.stop).toBe(true);
    expect(cleanTitleFrom(bad)).toBeNull();
    const none = cheap(reviewFound(cars({}, track("none")), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW }));
    expect(none.titleRisk).toBe(true); // still priced like a rebuilt car with no clean title on record
    const { readTrack } = await import("./match");
    expect(readTrack({ nicb: "record" }, NOW).nicb).toBe("record");
    expect(readTrack({ nicb: "maybe" }, NOW).nicb).toBeNull();
  });

  it("picks one random car a day for research, and scores how often each group had records", async () => {
    const { randomPick, scorecard } = await import("@/lib/ai/research-facts");
    const many = reviewFound(Array.from({ length: 9 }, (_, i) => found(1 + i, { vin: `1HGCV3F5${i}MA00011${i}`, miles: 30_013 + i * 911 })), search, { vins: {}, sightings: [], now: NOW });
    const a = randomPick(many, new Map(), NOW);
    expect(a).not.toBeNull();
    expect(randomPick(many, new Map(), NOW)?.url).toBe(a!.url); // the same all day
    expect(randomPick(many, new Map(), NOW, [a!])?.url).not.toBe(a!.url);
    const s = scorecard([
      { verdict: "problem", listing: { titleRisk: true } },
      { verdict: "none", listing: { titleRisk: true } },
      { verdict: "none", listing: { sample: "random" } },
      { verdict: "damage", listing: { tier: "good" } },
    ]);
    expect(s.total).toBe(4);
    expect(s.records).toBe(2);
    expect(s.rows.find((r) => r.group.startsWith("Flagged"))).toMatchObject({ researched: 2, records: 1 });
    expect(s.rows.find((r) => r.group.startsWith("Random"))).toMatchObject({ researched: 1, records: 0 });
  });

  it("researches deals and title questions first, once a month at most", async () => {
    const { toResearch } = await import("@/lib/ai/research-facts");
    const r = reviewFound(cars(), { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
    const first = toResearch(r, new Map(), NOW);
    expect(first[0]?.vin).toBe("1HGCV3F56MA000119"); // the title question (the others have no VIN)
    expect(toResearch(r, new Map([["1HGCV3F56MA000119", { searchedAt: "2026-12-01T00:00:00Z" }]]), NOW)).toHaveLength(0);
    expect(toResearch(r, new Map([["1HGCV3F56MA000119", { searchedAt: "2026-10-01T00:00:00Z" }]]), NOW)).toHaveLength(1);
  });

  it("the message asks for the history report, never for a VIN the ad already gives", async () => {
    const { sellerMessage } = await import("./review");
    const withVin = reviewFound([found(1, { vin: "1HGCV3F56MA000119" })], search, { vins: {}, sightings: [], now: NOW });
    const msg = sellerMessage(withVin[0], withVin, () => null);
    expect(msg).not.toMatch(/send the VIN|and the VIN\?|could you send the VIN/i);
    expect(msg).toContain("Carfax or AutoCheck report for this VIN (1HGCV3F56MA000119)");
    const noVin = reviewFound([found(2)], search, { vins: {}, sightings: [], now: NOW });
    expect(sellerMessage(noVin[0], noVin, () => null)).toContain("send the VIN and its Carfax or AutoCheck report");
    const priv = reviewFound([found(3, { vin: "1HGCV3F56MA000119", seller: "private" })], search, { vins: {}, sightings: [], now: NOW });
    expect(sellerMessage(priv[0], priv, () => null)).toContain("Is the title clean");
  });

  it("an owner's clean history check isn't read as an accident by the phone rule", async () => {
    const { phoneWorthy } = await import("./review");
    const [base] = reviewFound([found(1)], search, { vins: {}, sightings: [], now: NOW });
    // (with the check itself on the tracker and what a pick needs since the Dec 24 Best so far fix: a typical price, the fee basis)
    const ok = withReport({ ...base, tier: "great" as const, typical: 16_000, vin: "1HGCM82633A004352", stop: false, titleRisk: false, car: { ...base.car, cleanTitle: true as const, feesIncluded: true },
      track: { status: null, quote: null, note: "", at: "2026-12-05T00:00:00Z", history: "clean" as const },
      flags: [{ level: "good" as const, text: "The VIN matches the ad (NHTSA)" }, { level: "good" as const, text: "Your history check: clean title, no accidents" }] });
    expect(phoneWorthy(ok, { deep: deepOk(ok, NOW) })).toBe(true);
  });

  it("writes each model year's NHTSA record", async () => {
    const { yearRecordText } = await import("./export");
    const rec = yearRecordText({ year: 2021, cars: 6, middle: null, cheapest: null, recalls: 2, parkIt: true, complaints: 516, crashOrFire: 21, topProblem: "Engine", stars: "5-star" });
    expect(rec).toBe("2021: 2 recalls (one says park it until fixed), 516 owner complaints (21 crash or fire), most about engine, 5-star crash rating (NHTSA)");
    expect(yearRecordText(undefined)).toBe("");
  });
});

describe("closest to verified: what's done and what's left", () => {
  it("lists the free checks done and left, never a clean title until the owner's history check", async () => {
    const { freeChecks } = await import("./review");
    const at = "2026-12-07T12:00:00Z";
    const base = { vin: "4T1G11AKXLU911981", car: { vin: "4T1G11AKXLU911981" } as never, track: null, dealerReport: null, research: null, flags: [] };
    const fresh = freeChecks(base);
    expect(fresh.done).toEqual([]);
    expect(fresh.left).toEqual(["Web search of the VIN (VinVerdict does it by itself)", "NICB VINCheck (free, about a minute)", "Ask the dealer for the free Carfax or AutoCheck"]);
    const searched = freeChecks({ ...base, research: { verdict: "none", headline: "x", at, seen: 5 }, flags: [{ level: "good", text: "The VIN matches the ad (NHTSA)" }], dealerReport: { url: "https://www.carfax.com/vehiclehistory/ar20/x", label: "Carfax" } });
    expect(searched.done).toEqual(["Web search: no auction or salvage record (5 pages show this VIN)", "VIN matches NHTSA's record"]);
    expect(searched.left).toEqual(["NICB VINCheck (free, about a minute)", "Open the dealer's free Carfax (clean title, no accidents?)"]);
    // A search that never saw the car isn't counted as done.
    expect(freeChecks({ ...base, research: { verdict: "none", headline: "x", at, seen: 0 } }).done).toEqual([]);
    expect(freeChecks({ ...base, vin: null, car: { vin: null } as never }).left[0]).toBe("Ask for the VIN");
  });
});

describe("a dealer whose cars are all priced far under typical (the Dec 13 run: one lot, 13 of 57 good deals)", () => {
  // 20 cars near $15,000 from 20 dealers, and one lot with 4 cars about 25% under, each "clean" in the feed.
  const lot = (n: number, price: number, o: Partial<MarketCar> = {}) =>
    Array.from({ length: n }, (_, i) => found(950 + i, { price: price + i * 150, miles: 38_000 + i * 4_000, year: 2022, dealer: "Allstate Auto Deals", cleanTitle: true, ...o }));
  const market = Array.from({ length: 20 }, (_, i) => found(900 + i, { price: 15_000 + (i % 5) * 200, miles: 40_013 + i * 397, year: 2022, dealer: `Dealer ${i}` }));
  const run = (list: FoundListing[]) => reviewFound(list, { ...search, maxPrice: 20_000 }, { vins: {}, sightings: [], now: NOW });
  const ofLot = (r: ReturnType<typeof reviewFound>) => r.filter((x) => x.car.dealer === "Allstate Auto Deals");

  it("warns on each of its cars and gives none a deal label, even with a clean title in the feed", async () => {
    const { DEALER_PATTERN_FLAG, phoneWorthy, pricedWell } = await import("./review");
    const r = ofLot(run([...market, ...lot(4, 11_300)]));
    expect(r).toHaveLength(4);
    for (const c of r) {
      expect(c.titleRisk).toBe(true);
      expect(c.tier).toBeNull();
      expect(c.stop).toBe(false);
      expect(c.flags.find((f) => f.text.startsWith(DEALER_PATTERN_FLAG))?.text).toMatch(/\(4 cars, typically \d+% under\).*NICB VINCheck/);
      expect(phoneWorthy({ ...c, tier: "great" })).toBe(false);
    }
    expect(pricedWell(run([...market, ...lot(4, 11_300)]), "2026-11-01T00:00:00Z").some((d) => d.url.startsWith("https://d95"))).toBe(false);
  });

  it("isn't a pattern with 3 cars, with normal prices, or after the owner's own clean history check", async () => {
    const { DEALER_PATTERN_FLAG } = await import("./review");
    const has = (r: ReturnType<typeof reviewFound>) => ofLot(r).some((c) => c.flags.some((f) => f.text.startsWith(DEALER_PATTERN_FLAG)));
    expect(has(run([...market, ...lot(3, 11_300)]))).toBe(false);
    expect(has(run([...market, ...lot(4, 15_100)]))).toBe(false);
    const checked = lot(4, 11_300).map((f) => ({ ...f, track: { status: null, quote: null, note: "", at: NOW.toISOString(), history: "clean" as const } }));
    expect(ofLot(run([...market, ...checked])).every((c) => !c.flags.some((f) => f.text.startsWith(DEALER_PATTERN_FLAG)))).toBe(true);
  });

  it("knows a dealer by name, else by its own website; never a private seller or a marketplace", async () => {
    const { dealerOf } = await import("./review");
    expect(dealerOf({ url: "https://x.example.com/1", car: car({ dealer: " Allstate  Auto-Deals " }) })).toBe("allstate auto deals");
    expect(dealerOf({ url: "https://www.allstateautodeals.com/inventory/1", car: car({ dealer: null }) })).toBe("allstateautodeals.com");
    expect(dealerOf({ url: "https://www.cars.com/vehicledetail/abc/", car: car({ dealer: null }) })).toBeNull();
    expect(dealerOf({ url: "https://www.facebook.com/marketplace/item/1/", car: car({ dealer: null }) })).toBeNull();
    expect(dealerOf({ url: "https://x.example.com/1", car: car({ seller: "private" }) })).toBeNull();
  });
});

describe("the trained model, like for like: an unknown dealer fee is never read as a discount", () => {
  // Frozen models, so only the review's rule is tested (fitting is tested in price-model.test.ts): the market's typical
  // 2022 Camry Hybrid asks $15,000 and costs $16,000 with its dealer's fee.
  const frozen = (base: number): PriceModel => ({
    n: 400, left: 0, errorPct: 8, trims: [], coef: [Math.log(base), 0, 0, 0, 0, 0, 0], features: ["base", "per year of age", "per 10,000 miles", "Northeast", "Midwest", "West", "private seller"],
    trainedAt: "2026-12-06T00:00:00Z", coverage: { years: { 2021: 100, 2022: 100, 2023: 100 }, miles: [10_000, 140_000] },
  });
  const withFee = frozen(16_000);
  const asking = frozen(15_000);
  const fee = (amount: number | null) => ({ amount, source: amount == null ? ("unknown" as const) : ("ad" as const) });
  // Miles all differ (the model here ignores them), so no two rows read as one car listed twice.
  // 24 cars with a known $1,000 fee, $15,200 to $17,040 with it (5% under to 6.5% over the typical $16,000).
  const pool = Array.from({ length: 24 }, (_, i) => found(i, { price: 14_200 + i * 80, miles: 40_013 + i * 1_117, fee: fee(1_000) }));
  const judge = (target: FoundListing, askModel: PriceModel | null = asking) =>
    reviewFound([...pool, target], { model: "Camry", hybrid: true }, { vins: {}, sightings: [], now: NOW, model: withFee, askModel }).find((x) => x.id === target.id)!;

  it("its fee known: price plus fee against the typical with fees (unchanged)", () => {
    const r = judge(found(90, { price: 14_000, miles: 41_234, fee: fee(1_000) }));
    expect(r).toMatchObject({ cost: 15_000, typical: 16_000, below: 1_000, tier: "great" });
  });

  it("its fee not known, at the typical asking price: Fair, not a deal (its bare price used to read $1,000 under and rank Great)", () => {
    const r = judge(found(91, { price: 15_000, miles: 41_234, fee: fee(null) }));
    expect(r).toMatchObject({ cost: 15_000, typical: 15_000, below: 0, tier: "fair" });
    // The old comparison, its bare price against the typical with fees, called the same car the top 1%.
    expect(judge(found(91, { price: 15_000, miles: 41_234, fee: fee(null) }), withFee)).toMatchObject({ below: 1_000, tier: "great" });
    // A fee that was never looked up counts as not known.
    expect(judge(found(92, { price: 15_000, miles: 41_234, fee: undefined }))).toMatchObject({ typical: 15_000, tier: "fair" });
  });

  it("its fee not known, clearly under the typical asking price: still a deal, asking against asking", () => {
    const r = judge(found(93, { price: 14_000, miles: 41_234, fee: fee(null) }));
    expect(r).toMatchObject({ typical: 15_000, below: 1_000, tier: "great" });
  });

  it("its fee not known, over the typical asking price: the price alone already proves an overpay", () => {
    const r = judge(found(94, { price: 16_400, miles: 41_234, fee: fee(null) }));
    expect(r).toMatchObject({ typical: 15_000, tier: "overpay" });
  });

  it("no usable asking-price model: the simpler yardstick, like for like too (the middle asking price, not the middle with fees)", () => {
    const r = judge(found(95, { price: 15_000, miles: 41_234, fee: fee(null) }), null);
    // The middle of the 25 asking prices is $15,080 (with the 24 known fees it would be $16,080, and the car Great).
    expect(r).toMatchObject({ typical: 15_080, below: 80, tier: "fair" });
  });
});

describe("a page's price box and the cards read after it", () => {
  const url = "https://www.autotrader.com/cars-for-sale/vehicle/1";
  const page = cardToCar({ u: url, t: `2014 Toyota Camry LE\nListing Price\n$8,500\nDealer Fee\n+ $895\nTotal Price\n$9,395\n98,000 miles\n${"One owner car, runs well. ".repeat(30)}` }, "x")!;
  const next = (price: number, o: Partial<MarketCar> = {}) => keepPageReads([toRow(car({ url, year: 2014, price, miles: 98_000, fee: { amount: null, source: "unknown" }, ...o }), "autotrader.com")!], [{ url, car: page }])[0];
  it("a card's price without the fees isn't a price drop, and the fees stay", () => {
    expect([page.price, page.feesIncluded]).toEqual([9_395, true]);
    const again = next(8_500);
    expect([again.price, again.car.price, again.car.feesIncluded]).toEqual([9_395, 9_395, true]);
    // And the card after that one.
    expect(keepPageReads([toRow(car({ url, price: 8_500 }), "autotrader.com")!], [{ url, car: again.car }])[0].price).toBe(9_395);
  });
  it("a real cut is still one; a price that has the fees in it takes none", () => {
    expect(next(8_000).price).toBe(8_895);
    expect(next(9_395).price).toBe(9_395);
    expect(next(9_000, { feesIncluded: true }).price).toBe(9_000);
  });
});

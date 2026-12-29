import { describe, expect, it } from "vitest";
import { carriesVin, findingsFrom, levelOf, researchHeadline, researchQuery, verdictOf, type Page } from "./vin-research";

// Synthetic search results in the shape a web search returns (title, address, text), not live data. The wording
// follows what the archive and dealer pages showed for the cases Amogh found, so the rules are tested on real phrasing.
const VIN = "1HGCV3F48MA020931";
const pages: Page[] = [
  {
    title: `2021 Honda Accord, Hybrid Ex | ${VIN}`,
    url: `https://bid.cars/en/lot/0-123/2021-Honda-Accord-${VIN}`,
    text: "2021 Honda Accord, Hybrid Ex. Primary damage: Rear end. Secondary damage: Minor dent/scratches. Seller: Progressive Insurance. Sale document: AL - Salvage Certificate. Odometer: 68,126 mi.",
  },
  { title: "Used 2021 Honda Accord Hybrid EX for sale", url: "https://dealer.example/inventory/130662172", text: `One owner car please call or text. VIN ${VIN}. $15,950. 80,382 miles.` },
  // A page about another car of the same model: never this car, whatever it says.
  { title: "2021 Honda Accord Hybrid EX | 1HGCV3F48MA020932", url: "https://bid.cars/en/lot/0-999/2021-Honda-Accord-1HGCV3F48MA020932", text: "Primary damage: Flood. Sale document: Salvage Certificate." },
];

describe("Research this VIN online", () => {
  it("searches the exact VIN", () => {
    expect(researchQuery(VIN)).toBe(`"${VIN}"`);
  });

  it("reports only what pages carrying this exact VIN say, in their own words", () => {
    const { sources, findings } = findingsFrom(VIN, pages);
    expect(sources.map((s) => s.vinTied)).toEqual([true, true, false]);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.source.vinTied)).toBe(true);
    expect(findings.some((f) => /Salvage Certificate/.test(f.text) && f.level === "stop")).toBe(true);
    expect(findings.some((f) => /Flood/.test(f.text))).toBe(false); // the neighbouring VIN's page
    expect(findings.some((f) => /One owner car/.test(f.text))).toBe(false); // a dealer's claim isn't a finding
    for (const f of findings.filter((x) => x.quote)) expect(pages[0].text + pages[0].title + pages[1].text + pages[1].title).toContain(f.text); // quotes are never paraphrased
    expect(verdictOf(findings)).toBe("problem");
    expect(researchHeadline({ verdict: "problem", findings, sources })).toMatch(/^Online record for this VIN \(bid\.cars\): /);
  });

  it("never reads 'no salvage record' or 'clean title' as a finding against the car", () => {
    expect(levelOf("No salvage or total loss records were found for this VIN.")).toBe("info");
    expect(levelOf("Clean title, no accidents reported.")).toBe("info");
    expect(levelOf("Rebuilt title due to previous theft recovery.")).toBe("stop");
    expect(levelOf("Primary damage: Front end.")).toBe("check");
  });

  it("finding nothing is never called clean", () => {
    const { sources, findings } = findingsFrom(VIN, [pages[1]]);
    expect(findings).toEqual([]);
    expect(verdictOf(findings)).toBe("none");
    expect(researchHeadline({ verdict: "none", findings, sources })).toMatch(/1 page showing it checked\)\. That isn't proof it's clean/);
    expect(findingsFrom(VIN, []).findings).toEqual([]);
  });

  it("ties a page to the VIN by its address, title or text, ignoring case; never a neighbouring VIN", () => {
    expect(carriesVin(VIN, `https://x.example/lot/${VIN.toLowerCase()}`)).toBe(true);
    expect(carriesVin(VIN, "https://x.example/lot/123", `2021 Honda Accord | ${VIN}`)).toBe(true);
    expect(carriesVin(VIN, "https://x.example/lot/1HGCV3F48MA020932")).toBe(false);
  });
});

describe("auction-sale records (sites that keep Copart and IAA sales)", () => {
  it("counts a VIN on an auction-record site even when its snippet names no damage (the live miss, 2026-12-06)", async () => {
    const { isAuctionRecordSite } = await import("./vin-research");
    // What the live search returned for the salvage Accord: titles only, no damage words.
    const live: Page[] = [
      { title: `2021 Honda Accord, Hybrid Ex | ${VIN} | Bid History`, url: `https://bid.cars/en/lot/1-41234567/2021-Honda-Accord-${VIN}`, text: `2021 Honda Accord Hybrid Ex ${VIN} bid history and photos.` },
      { title: `Honda Accord 2021 ${VIN} из США`, url: "https://carfast.express/lot/9", text: `VIN ${VIN}, пробег 129 000 км` },
    ];
    const { findings, records } = findingsFrom(VIN, live);
    expect(isAuctionRecordSite("https://en.bid.cars/x")).toBe(true);
    expect(isAuctionRecordSite("https://notbid.cars.example.com/x")).toBe(false);
    expect(verdictOf(findings)).toBe("problem");
    expect(findings[0]).toMatchObject({ kind: "salvage auction", quote: false, level: "stop" });
    expect(findings[0].text).toMatch(/^This VIN has a sale record on bid\.cars, a site that keeps Copart and IAA/);
    expect(records.every((r) => r.auction)).toBe(true);
    expect(records[1].miles).toBeNull(); // kilometres are never read as miles
  });

  it("an ordinary page carrying the VIN isn't an auction record", () => {
    const { findings } = findingsFrom(VIN, [{ title: "Used 2021 Honda Accord Hybrid", url: "https://dealer.example/1", text: `VIN ${VIN}. 80,382 miles.` }]);
    expect(findings).toEqual([]);
  });

  it("reads miles, dates and the title document's state", async () => {
    const { milesIn, dateIn, docIn } = await import("./vin-research");
    expect(milesIn("Odometer: 68,126 mi (actual)")).toBe(68_126);
    expect(milesIn("auctioned again at 80,362 miles")).toBe(80_362);
    expect(milesIn("пробег 129 000 км")).toBeNull();
    expect(milesIn("Lot 41234567")).toBeNull();
    expect(dateIn("Sale date: 2026-09-14")).toBe("2026-09-14");
    expect(dateIn("sold 9/14/2026")).toBe("2026-09-14");
    expect(dateIn("auctioned in September 2026")).toBe("2026-09");
    expect(docIn("Sale document: AL - Salvage Certificate")).toEqual({ state: "AL", kind: "salvage certificate" });
    expect(docIn("Title: NY MV-907A")).toEqual({ state: "NY", kind: "salvage certificate" });
    expect(docIn("Engine: 2.0L - Clean and runs")).toBeNull(); // "2.0L" isn't a state
    expect(docIn("ZZ - Salvage")).toBeNull();
  });
});

describe("the Brothers Auto Mart Camry (Amogh, 2026-12-07: shown as a Good deal; a Copart side-damage flip)", () => {
  // The pages one search returned for its VIN (titles and snippets as the search gave them).
  const V = "4T1C31AK2LU519652";
  const pages: Page[] = [
    { title: `2020 Toyota Camry VIN ${V} | Auction history`, url: `https://opendatacar.com/en/auction/toyota/camry/2020/2020-toyota-camry-${V.toLowerCase()}`, text: `2020 Toyota Camry • VIN ${V} • Auction COPART lot 68139136 • 183 344 km • $3850 USD. Auction history, Car from USA.` },
    { title: `${V} | TOYOTA CAMRY 2020 SILVER Inline-4 ...`, url: `https://stat.vin/cars/${V.toLowerCase()}-toyota-camry-2020-le-hybrid-silver-inline-4`, text: `Vehicle TOYOTA CAMRY 2020 SILVER Inline-4 (VIN: ${V}) was sold on at COPART auction, lot number 68139136, with Side damage.` },
    { title: "Used 2020 Toyota Camry Hybrid LE in Bowling Green, KY", url: "https://www.cruz.com/vehicle/used-2020-toyota-camry-hybrid-le-for-sale/bowling-green-ky-42101/6b0e36", text: `VIN ${V} Final Assembly Point Georgetown, Kentucky` },
    { title: `2020 TOYOTA CAMRY SEDAN | ${V}`, url: `https://bidexport.com/vehicle/2-68139136/2020-toyota-camry-${V.toLowerCase()}`, text: `sold / Final bid: $5800. Bidding has ended on this TOYOTA CAMRY. Auction date and time 11/02/2026 12:00:00 PM` },
  ];

  it("is caught: a Copart sale with side damage, on sites that keep auction records", () => {
    const { findings, records } = findingsFrom(V, pages);
    expect(verdictOf(findings)).toBe("problem");
    expect(findings.some((f) => f.quote && /COPART auction, lot number 68139136, with Side damage/.test(f.text) && f.level === "stop")).toBe(true);
    expect(records.filter((r) => r.auction).map((r) => r.site).sort()).toEqual(["bidexport.com", "opendatacar.com", "stat.vin"]);
    expect(records.find((r) => r.site === "bidexport.com")?.date).toBe("2026-11-02");
    expect(records.find((r) => r.site === "opendatacar.com")?.miles).toBeNull(); // 183 344 km is never read as miles
    expect(records.find((r) => r.site === "cruz.com")?.auction).toBe(false); // a retail listing site
  });
});

describe("the auction's own sale price", () => {
  it("reads a stated final bid on an auction-record page, never an estimate or an average", async () => {
    const { auctionPriceIn } = await import("./vin-research");
    expect(auctionPriceIn("sold / Final bid: $5800. Bidding has ended on this TOYOTA CAMRY.")).toBe(5800);
    expect(auctionPriceIn("Winning bid $5,450.00 on 11/02/2026")).toBe(5450);
    expect(auctionPriceIn("The average price is $5728 Free bid.")).toBeNull();
    expect(auctionPriceIn("Estimated repair cost $18,439, estimated retail value $16,647")).toBeNull();
    const { findingsFrom } = await import("./vin-research");
    const V = "4T1C31AK2LU519652";
    const { records } = findingsFrom(V, [{ title: `2020 TOYOTA CAMRY SEDAN | ${V}`, url: `https://bidexport.com/vehicle/2-68139136/2020-toyota-camry-${V.toLowerCase()}`, text: "sold / Final bid: $5800. Auction date and time 11/02/2026 12:00:00 PM" }]);
    expect(records[0]).toMatchObject({ auction: true, price: 5800, date: "2026-11-02" });
  });
});

describe("a bid isn't a sale", () => {
  it.each<[string, number | null]>([
    ["High bid $5,800. Lot 68139136", null],
    ["High bid: $5,200. Sold for $5,800", 5_800],
    ["Final bid: $5,800. Not sold", null],
    ["Final bid: $5,800. Sold status: reserve not met", null],
    ["Winning bid $5,800. Status: no sale", null],
    ["Final bid: $5,800", null], // nothing says it sold
    ["Status: sold. Final bid: $5,800", 5_800],
  ])("%s", async (text, price) => {
    const { auctionPriceIn } = await import("./vin-research");
    expect(auctionPriceIn(text)).toBe(price);
  });
});

describe("a record found once stays found", () => {
  it("a later search that misses it never erases it; new findings are added", async () => {
    const { mergeResearch } = await import("./vin-research");
    const V = "4T1C31AK2LU519652";
    const src = (url: string, vinTied = true) => ({ label: new URL(url).hostname, url, title: V, vinTied });
    const found = { vin: V, at: "2026-12-07T10:00:00Z", engine: "Tavily", query: `"${V}"`, verdict: "problem" as const, sources: [src("https://stat.vin/x")], records: [], findings: [{ text: "sold on at COPART auction, lot number 68139136, with Side damage.", level: "stop" as const, kind: "salvage auction", source: src("https://stat.vin/x"), quote: true }] };
    const missed = { vin: V, at: "2026-12-07T16:00:00Z", engine: "Tavily", query: `"${V}"`, verdict: "none" as const, sources: [], records: [], findings: [] };
    const m = mergeResearch(found, missed);
    expect(m.verdict).toBe("problem");
    expect(m.findings).toHaveLength(1);
    expect(m.at).toBe("2026-12-07T16:00:00Z"); // searched again: the date moves, the record stays
    const more = mergeResearch(found, { ...missed, verdict: "problem", sources: [src("https://bid.cars/y")], findings: [{ ...found.findings[0], text: "Primary damage: Side", source: src("https://bid.cars/y") }] });
    expect(more.findings.map((f) => f.source.url).sort()).toEqual(["https://bid.cars/y", "https://stat.vin/x"]);
    expect(mergeResearch(null, missed)).toBe(missed);
  });
});

describe("never spend money on web search", () => {
  it("searches only on the free plan with pay-as-you-go off, under 95% of the plan's own count", async () => {
    const { tavilyBlock } = await import("./vin-research-call");
    const free = { plan: "Researcher", used: 352, limit: 1000, paygoUsage: 0, paygoLimit: null };
    expect(tavilyBlock(free, 3)).toBeNull();
    expect(tavilyBlock(null, 3)).toMatch(/never risks a paid search/); // can't read it: refuse
    expect(tavilyBlock({ ...free, plan: "Project" }, 3)).toMatch(/isn't on the free plan/);
    expect(tavilyBlock({ ...free, paygoLimit: 50 }, 3)).toMatch(/pay-as-you-go is on/);
    expect(tavilyBlock({ ...free, paygoUsage: 1 }, 3)).toMatch(/pay-as-you-go is on/);
    expect(tavilyBlock({ ...free, used: 948 }, 3)).toMatch(/used up \(948 of 1000\)/);
  });
});

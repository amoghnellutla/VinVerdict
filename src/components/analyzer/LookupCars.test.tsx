import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import type { RankedCar } from "@/lib/deal/rank";
import { rankResults, type SearchResult } from "@/lib/search/rank";

vi.mock("@/app/actions/search", () => ({ searchAction: async () => ({ status: "idle" }) }));
const { LowMilesCars, PricesOnly, ProofCard, SameMoneyCars } = await import("./LookupCars");
const { Results } = await import("../search/SearchForm");

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const PRAISE = /\b(great|good|best|better|fair|bargain|deals?|picks?|recommend\w*|worth)\b|(text|bg|border)-good/i;
const ONLY = "Prices only: none of these cars has been checked.";

const car = { id: "1", url: "https://dealer.example/1", year: 2021, make: "Toyota", model: "Camry", trim: "LE", hybrid: true, price: 14_000, miles: 60_000, vin: null, city: "Trenton", state: "NJ", dealer: "A", seller: "dealer", fee: null, daysListed: 12, oneOwner: true, cleanTitle: true, photo: null, color: null, cost: 14_000, below: 1_500, adjusted: 13_500 } as unknown as MarketCar & RankedCar & { cost: number; below: number };
const otdOf = () => ({ total: 15_200 });

describe("live lookup results are prices, never praise", () => {
  it("the Deal finder's three lists keep the facts and say who states the title", () => {
    const low = renderToStaticMarkup(<LowMilesCars cars={[car]} otdOf={otdOf} away={() => 40} />);
    const same = renderToStaticMarkup(<SameMoneyCars cars={[car]} year={2020} miles={90_000} mine={15_000} cost={14_500} otdOf={otdOf} away={() => 40} />);
    const proof = renderToStaticMarkup(<ProofCard c={car} otd={15_200} away={40} sameColor={false} myColor={null} />);
    for (const html of [low, same, proof]) {
      expect(html.match(PRAISE)?.[0]).toBeUndefined();
      expect(text(html)).toContain("60,000 mi");
      expect(html).toContain("#listing=");
    }
    expect(text(low)).toContain("listed as one owner · listed as clean title · about $1,500 under typical for its year and miles");
    expect(text(low)).toContain("$15,200 out the door");
    expect(text(same)).toContain("$200 more out the door");
    expect(text(same)).toContain("(1 year newer) (30,000 mi fewer)");
    expect(text(proof)).toContain("listed as clean title");
  });

  it("the in-app search: the amount under or over typical, no label, a far-too-cheap one still questioned", () => {
    const row = (id: number, price: number): SearchResult => ({ vin: null, title: `2020 Toyota Camry number ${id}`, year: 2020, make: "Toyota", model: "Camry", trim: null, price, miles: 60_000, sellerType: "dealer", sellerName: "A", city: "Trenton", state: "NJ", distance: 12, daysOnMarket: 5, color: null, transmission: null, oneOwnerCarfax: false, source: null, url: `https://dealer.example/${id}`, fair: null, pctUnder: null, label: null, suspicious: false, pricePerRemainingMile: 0.1 });
    const results = rankResults([17_000, 20_000, 20_100, 20_200, 19_900, 24_000, 9_000].map((p, i) => row(i, p)), { automaticOnly: false });
    // Both ends of the old labels are here, so their absence means something.
    expect(results.map((r) => r.label)).toEqual(expect.arrayContaining(["great", "over"]));
    const html = renderToStaticMarkup(<Results state={{ status: "done", results, filters: { make: "Toyota", model: "Camry", zip: "08540", radius: 100, minYear: null, maxYear: null, maxPrice: null } as never, notes: [], total: 7 }} />);
    expect(html.match(PRAISE)?.[0]).toBeUndefined();
    expect(text(html)).toContain("7 Toyota Camrys near 08540, lowest price for its year and miles first");
    expect(text(html).split(ONLY)).toHaveLength(2);
    expect(text(html)).toMatch(/\$[\d,]+ \(\d+%\) under typical/);
    expect(text(html)).toMatch(/\$[\d,]+ \(\d+%\) over typical/);
    expect(text(html).match(/Unusually cheap: find out why/g)).toHaveLength(1);
  });

  it("the line above each list says prices only, and what the car's own button does", () => {
    expect(text(renderToStaticMarkup(<PricesOnly />))).toContain(`${ONLY} “Paste in VinVerdict” on a car puts it in the checker for the full check.`);
  });
});

import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { cheaperFound, type FoundSimilar } from "./similar";

const NOW = new Date("2026-12-07T06:00:00Z");
const row = (i: number, o: Partial<MarketCar> & { price: number; last_seen?: string; vin?: string | null; site?: string }): FoundSimilar => ({
  url: `https://x.example/${i}`, source: o.site ?? "dealer", price: o.price, vin: o.vin ?? null, last_seen: o.last_seen ?? "2026-12-06T12:00:00Z",
  car: { year: 2021, miles: 40_000, hybrid: true, model: "Accord", trim: "EX", state: "FL", fee: undefined, ...o } as MarketCar,
});
const me = { year: 2021, miles: 45_000, cost: 18_000, hybrid: true, urls: ["https://x.example/10?ref=fb", "https://x.example/10"], vin: "1HGCV3F1XMA000001" };

describe("cheaper similar cars the searches already found", () => {
  it("keeps cheaper, similar, still-listed cars, cheapest first, with what each saves", () => {
    const r = cheaperFound(
      [
        row(1, { price: 16_000 }),
        row(2, { price: 15_000, fee: { amount: 500, source: "ad" } as never }), // 15,500 with its fee
        row(3, { price: 17_900 }), // saves only $100
        row(4, { price: 14_000, year: 2019 }), // two years older
        row(5, { price: 14_000, miles: 80_000 }), // far more miles
        row(6, { price: 14_000, hybrid: null }), // not a hybrid
        row(7, { price: 14_000, last_seen: "2026-11-20T00:00:00Z" }), // gone
        row(8, { price: 14_000, vin: me.vin }), // this same car elsewhere
        row(9, { price: 16_000, site: "facebook" }), // same year, miles and price as #1: one row
        row(10, { price: 12_000 }), // the car being checked, its link without tracking
      ],
      me,
      NOW,
    );
    expect(r.map((x) => [x.url, x.cost, x.saves])).toEqual([["https://x.example/2", 15_500, 2_500], ["https://x.example/1", 16_000, 2_000]]);
    expect(r[0]).toMatchObject({ where: "by a dealer", title: "2021 Accord Hybrid EX" });
  });
});

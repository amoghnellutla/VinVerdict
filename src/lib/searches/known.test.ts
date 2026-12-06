import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { knownCar, linkForms, type KnownRow } from "./known";

const row = (o: Partial<KnownRow> & { miles?: number | null }): KnownRow => ({
  url: "https://dealer.example/1", source: "dealer", price: 18_200, prices: [], first_seen: "2026-11-20T00:00:00Z", last_seen: "2026-12-06T00:00:00Z",
  car: { miles: o.miles === undefined ? 40_000 : o.miles, seller: "dealer" } as MarketCar, ...o,
});

describe("what the searches already know about this exact car", () => {
  it("first seen, its price changes, the drop, and every site cheapest first", () => {
    const k = knownCar([
      row({ prices: [{ p: 19_500, at: "2026-11-20T00:00:00Z" }, { p: 19_500, at: "2026-11-25T00:00:00Z" }, { p: 18_900, at: "2026-11-28T00:00:00Z" }, { p: 18_200, at: "2026-12-04T00:00:00Z" }] }),
      row({ url: "https://www.facebook.com/marketplace/item/9/", source: "facebook", price: 17_900, prices: [{ p: 17_900, at: "2026-12-01T00:00:00Z" }], first_seen: "2026-12-01T00:00:00Z", miles: 44_000 }),
    ])!;
    expect(k).toMatchObject({ firstSeen: "2026-11-20T00:00:00Z", firstPrice: 19_500, firstWhere: "by a dealer", days: 16, dropped: 1_300, milesSpread: { low: 40_000, high: 44_000 } });
    expect(k.history.map((x) => x.p)).toEqual([19_500, 18_900, 18_200]);
    expect(k.listings.map((l) => [l.site, l.price])).toEqual([["Facebook Marketplace", 17_900], ["Dealer (via MarketCheck)", 18_200]]);
  });
  it("knows which listing is the one being checked, with or without its tracking", () => {
    const k = knownCar([row({ url: "https://www.facebook.com/marketplace/item/9/", price: 15_000 }), row({ url: "https://d.example/2", price: 16_000 })], linkForms("https://www.facebook.com/marketplace/item/9/?ref=search"))!;
    expect(k.listings.map((l) => l.self)).toEqual([true, false]);
  });
  it("two sites asking different prices isn't a price drop", () => {
    const k = knownCar([row({ price: 15_900 }), row({ url: "https://x.example/2", source: "private seller", price: 17_400 })])!;
    expect(k.dropped).toBeNull();
    expect(k.listings.map((l) => l.where)).toEqual(["by a dealer", "by a private seller"]);
  });
  it("says nothing it doesn't know", () => {
    expect(knownCar([])).toBeNull();
    const k = knownCar([row({ prices: [{ p: 18_200, at: "2026-12-01T00:00:00Z" }] })])!;
    expect(k).toMatchObject({ history: [], dropped: null, milesSpread: null });
  });
  it("matches a link with or without its tracking", () => {
    expect(linkForms("https://www.facebook.com/marketplace/item/9/?ref=search&tracking=x")).toEqual(
      expect.arrayContaining(["https://www.facebook.com/marketplace/item/9/", "https://www.facebook.com/marketplace/item/9"]),
    );
    expect(linkForms("javascript:alert(1)")).toEqual([]);
    expect(linkForms("not a url")).toEqual([]);
  });
});

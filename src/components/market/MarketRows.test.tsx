import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MarketCar } from "@/lib/deal/market";
import { MarketRows } from "./MarketRows";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const car = (o: Partial<MarketCar>): MarketCar =>
  ({ id: "x", source: "collect", vin: null, year: 2016, make: "Toyota", model: "Camry", trim: "SE", hybrid: true, price: 13_900, miles: 98_000, feesIncluded: null, color: null, dealer: null, city: "Edison", state: "NJ", lat: null, lng: null, url: "https://www.example.com/car/1", carfaxUrl: null, cleanTitle: null, accident: null, daysListed: null, seller: "dealer", ...o }) as MarketCar;

describe("the market data page: every stored listing, linked so it can be cross-checked", () => {
  const rows = [
    {
      url: "https://www.autotrader.com/cars-for-sale/vehicle/111",
      source: "autotrader.com",
      vin: "4T1BD1FK5GU123456",
      price: 13_400,
      miles: 98_412,
      car: car({ dealer: "Route 1 Toyota", cleanTitle: true }),
      prices: [
        { price: 13_900, at: "2026-12-01T15:00:00Z" },
        { price: 13_400, at: "2026-12-08T15:00:00Z" },
      ],
      firstSeen: "2026-12-01T15:00:00Z",
      lastSeen: "2026-12-09T15:00:00Z",
    },
    {
      url: "https://philadelphia.craigslist.org/cto/d/x/222.html",
      source: "craigslist.org",
      vin: null,
      price: 7_500,
      miles: null,
      car: car({ make: "Honda", model: "Accord", trim: "EX-L", year: 2015, seller: "private", city: null, state: "PA", adText: "Rebuilt title, runs great" }),
      prices: [{ price: 7_500, at: "2026-12-09T15:00:00Z" }],
      firstSeen: "2026-12-09T15:00:00Z",
      lastSeen: "2026-12-09T16:00:00Z",
    },
  ];
  const html = renderToStaticMarkup(<MarketRows rows={rows} />);
  const t = text(html);

  it("links each listing to its own page, opened safely", () => {
    expect(html).toContain('href="https://www.autotrader.com/cars-for-sale/vehicle/111"');
    expect(html).toContain('href="https://philadelphia.craigslist.org/cto/d/x/222.html"');
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
  });

  it("says the price, its first price, miles, seller, place, VIN and dates", () => {
    expect(t).toContain("$13,400 (first seen at $13,900), 98,412 mi");
    expect(t).toContain("Route 1 Toyota, Edison, NJ, autotrader.com. Clean title stated. VIN 4T1BD1FK5GU123456. Seen Dec 1 to Dec 9.");
  });

  it("calls out brand words, and doesn't invent what it doesn't have", () => {
    expect(t).toContain("2015 Honda Accord Hybrid EX-L $7,500, miles not stated");
    expect(t).toContain("Private seller, PA, craigslist.org. Brand or accident words. No VIN. Seen Dec 9.");
  });
});

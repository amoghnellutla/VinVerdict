import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cardToCar } from "@/lib/deal/collect";
import type { SavedSearch } from "./match";
import { CL_SITES, clSearchUrl, fastPlan, isClListing, NEAR_MILES, titleWords } from "./fast-lane";

const ROOT = join(__dirname, "..", "..", "..");
const search = (o: Partial<SavedSearch> = {}): SavedSearch => ({
  id: 7, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2024, maxPrice: 15_000, maxMiles: null, maxPerYear: null,
  seller: "all", cleanTitle: true, zip: "27601", active: true, lastDealerRun: null, lastCollectorRun: null, market: { n: 40, p10: 11_000 } as SavedSearch["market"], ...o,
});

describe("the Craigslist fast lane: which pages, how often", () => {
  it("reads the same areas as the PC collector (tools/auto_collect.py CL_SITES)", () => {
    const py = readFileSync(join(ROOT, "tools", "auto_collect.py"), "utf8");
    const list = /CL_SITES = \[([\s\S]*?)\]/.exec(py)![1].match(/"([a-z]+)"/g)!.map((x) => x.slice(1, -1));
    expect(CL_SITES.map((c) => c.site)).toEqual(list);
  });
  it("a search's page: newest first, its years, from its believable-price floor to its most", () => {
    const u = new URL(clSearchUrl(search(), "raleigh"));
    expect(u.origin + u.pathname).toBe("https://www.craigslist.org/search/area/raleigh");
    expect(Object.fromEntries(u.searchParams)).toEqual({ cat: "cta", query: "Camry hybrid", min_auto_year: "2013", max_auto_year: "2024", min_price: "5500", sort: "date", max_price: "15000" });
    expect(new URL(clSearchUrl(search({ market: null, seller: "private", maxMiles: 120_000 }), "boston")).searchParams.toString()).toContain("min_price=1000");
    expect(clSearchUrl(search({ seller: "private" }), "boston")).toContain("purveyor=owner");
  });
  it(`areas within ${NEAR_MILES} miles of the search's ZIP are read every round, first`, () => {
    const p = fastPlan([search()]);
    const near = p.pages.filter((x) => x.near).map((x) => x.site);
    expect(near).toEqual(expect.arrayContaining(["raleigh", "charlotte"]));
    expect(near).not.toContain("losangeles");
    expect(p.pages.slice(0, near.length).every((x) => x.near)).toBe(true);
    expect(p.pages).toHaveLength(CL_SITES.length);
    expect(fastPlan([search({ zip: null })]).pages.some((x) => x.near)).toBe(false);
  });
  it("a card is opened only when its title names the model", () => {
    expect(titleWords("Camry")).toEqual(["camry"]);
    expect(titleWords("CR-V")).toEqual(["crv"]);
    expect(titleWords("Grand Cherokee L")).toEqual(["grand", "cherokee"]);
    expect(fastPlan([search()]).pages[0].words).toEqual(["camry"]);
  });
  it("only a Craigslist listing's own address is taken", () => {
    expect(isClListing("https://www.craigslist.org/view/d/raleigh-2014-toyota-camry-hybrid-le/r74h5Wfp64pTjgAwS3ymHX")).toBe(true);
    expect(isClListing("https://raleigh.craigslist.org/cto/d/raleigh-2014-camry/7801234567.html")).toBe(true);
    for (const bad of ["http://www.craigslist.org/view/d/a/b", "https://craigslist.org.evil.example/view/d/a/b", "https://www.craigslist.org/search/area/raleigh", "https://evil.example/view/d/a/b"]) expect(isClListing(bad)).toBe(false);
  });
});

describe("the Go agent's Craigslist reader and VinVerdict's agree (agent/testdata/cl-post.txt)", () => {
  it("a real post's text reads as the car it is: a 2014 Camry Hybrid, 97,327 miles, a rebuilt title, by owner", () => {
    const text = readFileSync(join(ROOT, "agent", "testdata", "cl-post.txt"), "utf8");
    const c = cardToCar({ u: "https://www.craigslist.org/view/d/raleigh-2014-toyota-camry-hybrid-le/r74h5Wfp64pTjgAwS3ymHX", t: text }, "craigslist.org", new Date("2026-12-13T06:00:00Z"))!;
    expect(c).toMatchObject({ year: 2014, make: "Toyota", model: "Camry", hybrid: true, price: 8_999, miles: 97_327, seller: "private", city: "Raleigh", titleBranded: true, cleanTitle: null });
    expect(c.color?.toLowerCase()).toBe("gray");
    expect(c.adText).toContain("Rebuilt Title");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { hybridForPricing } from "@/lib/nhtsa/parse";

// No real calls: fetch is a stub that records each URL and answers with no listings.
vi.mock("next/cache", () => ({ cacheLife: () => {} }));
// NHTSA's batch decode, controlled per test (VIN -> hybrid, gas or can't say; null = NHTSA didn't answer).
const nhtsa = vi.hoisted(() => ({ by: {} as Record<string, boolean | null> | null }));
vi.mock("@/lib/nhtsa/client", () => ({
  powertrainBatch: async () => {
    if (!nhtsa.by) throw new Error("down");
    return nhtsa.by;
  },
}));
const urls: string[] = [];
vi.stubGlobal("fetch", async (u: string) => {
  urls.push(u);
  return new Response(JSON.stringify({ listings: [], data: [] }), { status: 200 });
});

import { fetchPriceSources, sameKindOnly } from "./client";
import type { Comp } from "./comps";

describe("a price check compares a hybrid with hybrids only (Dec 16: a 2015 Accord Hybrid Touring was priced against gas Accords)", () => {
  // NHTSA's decode of 1HGCR6F70FA001521, read 2026-12-16: a hybrid's primary fuel is "Gasoline".
  const accordHybrid = { model: "Accord", trim: "Hybrid Touring", fuel: "Gasoline", electrification: "Strong HEV (Hybrid Electric Vehicle)" };
  const gasAccord = { model: "Accord", trim: "EX-L", fuel: "Gasoline", electrification: null };

  it("decides hybrid or not from the VIN first, the ad second, and leaves plug-ins and disagreements unfiltered", () => {
    expect(hybridForPricing(accordHybrid, null)).toBe(true);
    expect(hybridForPricing(gasAccord, null)).toBe(false);
    // An older decode without an electrification level, but "Hybrid" in the trim.
    expect(hybridForPricing({ model: "Camry", trim: "Hybrid LE", fuel: "Gasoline", electrification: null }, null)).toBe(true);
    expect(hybridForPricing({ model: "Accord", trim: "Plug-In Hybrid", fuel: "Gasoline", electrification: "PHEV (Plug-in Hybrid Electric Vehicle)" }, true)).toBeNull();
    // No decode: the ad's own word, else nothing.
    expect(hybridForPricing(null, true)).toBe(true);
    expect(hybridForPricing(null, null)).toBeNull();
    // NHTSA says gas, the ad says hybrid: not known, so either kind is compared (as before).
    expect(hybridForPricing(gasAccord, true)).toBeNull();
    // NHTSA couldn't say (no model, no fuel).
    expect(hybridForPricing({ model: null, trim: null, fuel: null, electrification: null }, null)).toBeNull();
  });

  afterEach(() => {
    urls.length = 0;
  });

  it("asks MarketCheck's sold listings for hybrids (HEV) and Auto.dev for hybrid fuel", async () => {
    process.env.MARKETCHECK_API_KEY = "test";
    process.env.AUTODEV_API_KEY = "test";
    await fetchPriceSources(async () => null, { vin: null, year: 2015, make: "Honda", model: "Accord", trim: "Touring", miles: 101_797, zip: "08831", hybrid: true });
    const mc = new URL(urls.find((u) => u.includes("marketcheck"))!);
    const ad = new URL(urls.find((u) => u.includes("auto.dev"))!);
    expect(mc.searchParams.get("powertrain_type")).toBe("HEV");
    expect(mc.searchParams.get("model")).toBe("accord");
    expect(ad.searchParams.get("vehicle.fuel")).toBe("Hybrid");
  });

  it("a gas car against gas cars; unknown asks for either, as before", async () => {
    await fetchPriceSources(async () => null, { vin: null, year: 2014, make: "Honda", model: "Accord", trim: "EX-L", miles: 90_000, zip: "08831", hybrid: false });
    expect(new URL(urls.find((u) => u.includes("marketcheck"))!).searchParams.get("powertrain_type")).toBe("Combustion");
    expect(new URL(urls.find((u) => u.includes("auto.dev"))!).searchParams.get("vehicle.fuel")).toBeNull();
    urls.length = 0;
    await fetchPriceSources(async () => null, { vin: null, year: 2013, make: "Honda", model: "Accord", trim: null, miles: 90_000, zip: "08831" });
    expect(new URL(urls.find((u) => u.includes("marketcheck"))!).searchParams.get("powertrain_type")).toBeNull();
    expect(new URL(urls.find((u) => u.includes("auto.dev"))!).searchParams.get("vehicle.fuel")).toBeNull();
  });
});

describe("the similar cars' powertrain is checked by VIN (the searches' filter isn't always applied)", () => {
  const comp = (vin: string | null, trim: string): Comp => ({ vin, price: 13_000, miles: 100_000, year: 2015, trim, sellerType: "dealer", sold: true, url: null, city: null, state: null, daysOnMarket: null, seen: null });
  // The Dec 16 case: MarketCheck's "similar" ended listings for a 2015 Accord Hybrid Touring held gas Accords.
  const sold = [comp("1HGCR2F30FA000001", "LX"), comp("1HGCR2F50FA000002", "Sport"), comp("1HGCR6F55FA000003", "Hybrid EX-L"), comp("1HGCR6F75FA000004", "Touring"), comp(null, "EX-L")];

  it("a hybrid keeps hybrids, cars NHTSA can't place and cars with no VIN; the gas cars are left out and said", async () => {
    nhtsa.by = { "1HGCR2F30FA000001": false, "1HGCR2F50FA000002": false, "1HGCR6F55FA000003": true, "1HGCR6F75FA000004": null };
    const r = await sameKindOnly([sold, []], true);
    expect(r.lists[0].map((c) => c.trim)).toEqual(["Hybrid EX-L", "Touring", "EX-L"]);
    expect(r.note).toBe("2 similar cars were gas cars by their VIN (NHTSA): left out of the price.");
    // A gas car leaves out the hybrid.
    const g = await sameKindOnly([sold, []], false);
    expect(g.lists[0].map((c) => c.trim)).toEqual(["LX", "Sport", "Touring", "EX-L"]);
    expect(g.note).toBe("1 similar car was a hybrid by its VIN (NHTSA): left out of the price.");
  });

  it("not known: nothing is filtered; NHTSA down: nothing is filtered, and that's said", async () => {
    expect(await sameKindOnly([sold], null)).toEqual({ lists: [sold], note: null });
    nhtsa.by = null;
    const r = await sameKindOnly([sold], true);
    expect(r.lists[0]).toHaveLength(5);
    expect(r.note).toMatch(/didn't confirm the similar cars' powertrains in time, so some may be gas cars/);
  });
});

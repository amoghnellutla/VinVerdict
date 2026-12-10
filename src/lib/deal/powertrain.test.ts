import { describe, expect, it } from "vitest";
import batch from "@/lib/nhtsa/fixtures/batch-powertrain.json";
import { parsePowertrainBatch } from "@/lib/nhtsa/parse";
import { withVinPowertrain, type MarketCar } from "./market";

const car = (id: string, vin: string | null, hybrid: boolean | null): MarketCar =>
  ({ id, source: "marketcheck", vin, year: 2015, make: "Toyota", model: "Camry", trim: "SE", hybrid, price: 12_000, miles: 150_000, feesIncluded: null, color: null, dealer: null, city: null, state: null, lat: null, lng: null, url: null, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: null, seller: "dealer" }) as MarketCar;

describe("a similar car's powertrain comes from its VIN, not the listing site's label (2026-12-10)", () => {
  // NHTSA's batch decode, recorded 2026-12-10: a Camry Hybrid, a gas Camry, an Accord Hybrid and a Tesla.
  const byVin = parsePowertrainBatch(batch);

  it("reads NHTSA's batch decode", () => {
    expect(byVin).toEqual({
      "4T1BD1FK2FU143654": true,
      "4T1BF1FK5FU000000": false,
      "1HGCR6F35EA000000": true,
      "5YJ3E1EA7KF000000": true,
    });
  });

  it("corrects a gas car labelled hybrid, and a hybrid labelled gas", () => {
    const r = withVinPowertrain([[car("a", "4T1BF1FK5FU000000", true), car("b", "4T1BD1FK2FU143654", false)], [car("a2", "4T1BF1FK5FU000000", true)]], byVin);
    expect(r.lists[0].map((c) => c.hybrid)).toEqual([false, true]);
    expect(r.lists[1][0].hybrid).toBe(false);
    // The same car in two lists is counted once.
    expect(r.toGas).toBe(1);
    expect(r.toHybrid).toBe(1);
  });

  it("keeps the label when there's no VIN or NHTSA couldn't say", () => {
    const r = withVinPowertrain([[car("a", null, true), car("b", "4T1BK1FK0FU999999", true)]], { "4T1BK1FK0FU999999": null });
    expect(r.lists[0].map((c) => c.hybrid)).toEqual([true, true]);
    expect(r.toGas + r.toHybrid).toBe(0);
  });
});

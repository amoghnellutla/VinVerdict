import { describe, expect, it, vi } from "vitest";

// NHTSA mocked as it answered on 2026-12-11: a 2016 "Camry Hybrid" has its own recall (17V462000), and the gas
// "Camry"'s two (16V420000, 16V215000) aren't the hybrid's. A 2016 "Corolla Hybrid" doesn't exist at NHTSA.
const recall = (n: string) => ({ campaign: n, component: "X", summary: "s", consequence: "c", remedy: "r", reportDate: "2016-01-01", parkIt: false, parkOutside: false });
const RECALLS: Record<string, string[]> = { "2016 Camry": ["16V420000", "16V215000"], "2016 Camry Hybrid": ["17V462000"], "2016 Corolla": ["16V100000"] };
vi.mock("next/cache", () => ({ cacheLife: () => {} }));
vi.mock("@/lib/nhtsa/client", () => ({
  decodeVin: async () => null,
  getRecalls: async (v: { year: number; model: string }) => (RECALLS[`${v.year} ${v.model}`] ?? []).map(recall),
  getSafetyRatings: async () => [],
  getComplaintSummary: async () => ({ total: 0, crashes: 0, fires: 0, injuries: 0, deaths: 0, topComponents: [], byPrefix: {} }),
  getYearRows: async () => [],
}));
vi.mock("@/lib/fuel/client", () => ({ findFuelEconomy: async () => null }));

describe("a hybrid's recalls come from its own NHTSA name (live audit 2026-12-11)", async () => {
  const { analyzeListing } = await import("./analyze");
  it("a 2016 Camry Hybrid gets the hybrid's recall, not the gas Camry's", async () => {
    const a = await analyzeListing("2016 Toyota Camry Hybrid XLE - $12,900\n90,000 miles");
    expect(a.nhtsaVehicle?.model).toBe("Camry Hybrid");
    expect(a.recalls?.map((r) => r.campaign)).toEqual(["17V462000"]);
  });
  it("a gas Camry keeps the Camry's", async () => {
    const a = await analyzeListing("2016 Toyota Camry SE - $11,900\n90,000 miles");
    expect(a.nhtsaVehicle?.model).toBe("Camry");
    expect(a.recalls?.length).toBe(2);
  });
  it("a hybrid NHTSA has no separate name for keeps the plain name", async () => {
    const a = await analyzeListing("2016 Toyota Corolla Hybrid - $9,900\n90,000 miles");
    expect(a.nhtsaVehicle?.model).toBe("Corolla");
  });
});

/**
 * The target line on the board, from stored rows to the row he reads: worked out by the car's own search's rule on the very
 * rows it was judged on, and checked here by storing the car at that price and at a dollar more. Everything outside is faked
 * at its module; made-up cars; no network.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NO_PREFS } from "@/lib/patient/prefs";
import { profileSearchInput } from "@/lib/profile/policy";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import type { SavedSearch } from "@/lib/searches/match";
import type { Reviewed } from "@/lib/searches/review";
import type { FoundListing } from "@/lib/searches/store";
import { vinCheckDigit } from "@/lib/vin";

const st = vi.hoisted(() => ({ rows: [] as unknown[], deep: [] as unknown[], fees: new Map<number, unknown>(), made: 0 }));
vi.mock("react", async (orig) => ({ ...(await orig<object>()), cache: <T,>(f: T) => f }));
vi.mock("@/lib/fuel/client", () => ({ getFuelPrices: async () => ({ regular: 3.1 }) }));
vi.mock("@/app/actions/rules", () => ({ myRulesAction: async () => ({ rules: { maxAsking: null, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, patient: NO_PREFS, saved: true }) }));
vi.mock("@/lib/ai/researchers", () => ({ researcher: async () => null }));
vi.mock("@/lib/ai/research-store", () => ({ allResearch: async () => [], getResearch: async () => new Map() }));
vi.mock("@/lib/market/store", () => ({ listGenRows: async () => ({ ok: false, reason: "error" }), marketCounts: async () => ({ ok: true, value: [] }) }));
vi.mock("@/lib/searches/dealer-pages", async (orig) => ({ ...(await orig<object>()), dealerFindings: async () => new Map([...st.fees].map(([id, fee]) => [id, { fee }])) }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2016, make: "TOYOTA", model: "Camry", decoded: { vin: v, year: 2016, make: "TOYOTA", model: "Camry", trim: "Hybrid XLE", body: "Sedan/Saloon", doors: 4, driveType: "4x2", transmission: "CVT", fuel: "Gasoline", electrification: "Strong HEV (Hybrid Electric Vehicle)", displacementL: 2.5, cylinders: 4, curbWeightLb: null, errorCode: "0", errorText: "", clean: true } }])) }));
vi.mock("@/lib/searches/target", async (orig) => {
  const real = await orig<typeof import("@/lib/searches/target")>();
  const counted = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A) => { st.made++; return f(...a); };
  return { ...real, searchRule: counted(real.searchRule), profileRule: counted(real.profileRule) };
});
vi.mock("@/lib/searches/store", async (orig) => ({
  ...(await orig<object>()),
  listSearches: async () => ({ ok: true, value: [] }),
  listFound: async () => ({ ok: true, value: st.rows }),
  listTraining: async () => ({ ok: true, value: (st.rows as FoundListing[]).map((r) => ({ car: r.car, price: r.price })) }),
  vinSightings: async () => ({ ok: true, value: [] }),
  listCollectorRuns: async () => ({ ok: true, value: [{ ranAt: new Date().toISOString(), report: { kind: "run", fits: [], pages: [{ url: "https://x.example", read: 40, kept: 5, error: null }], deep: st.deep } }] }),
}));
const { loadBoard, lookOf } = await import("./load");

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const vinAt = (n: number) => { const v = `4T1BD1FK0GU${300_000 + n}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const row = (n: number, price: number, o: object = {}, more: object = {}): FoundListing =>
  ({
    id: n, searchId: 1, url: `https://www.dealer${n}.example.com/inventory/${vinAt(n)}`, source: "cars.com", price, vin: vinAt(n), prices: [], firstSeen: ago(2), lastSeen: ago(0.1), track: null,
    car: { year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 90_000 + n * 137, seller: "dealer", dealer: `Dealer ${n} Motors`, feesIncluded: true, cleanTitle: null, accident: null, city: "Trenton", state: "NJ", lat: 40.35, lng: -74.66, vin: vinAt(n), history: { title: "clean", provider: "Carfax", asOf: ago(3).slice(0, 10), channel: "history-section", detail: { rows: 12, lien: { state: "none", date: null }, previousOwners: 1 } }, ...o }, ...more,
  }) as unknown as FoundListing;
const OLDER = [{ id: 1, name: "S1", make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2017, maxPrice: 25_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: "08540", active: true, lastDealerRun: null }] as unknown as SavedSearch[];
const NATION = [{ ...profileSearchInput("08540"), id: 1, active: true, lastDealerRun: null, market: null }] as unknown as SavedSearch[];
const LIKE = Array.from({ length: 12 }, (_, k) => row(k + 10, 12_000 + k * 150));

/** The page as he gets it, every car deep-checked at its price. */
async function page(searches: SavedSearch[], rows: FoundListing[]) {
  st.rows = rows;
  st.deep = rows.map((r) => ({ ...deepOk({ ...r, alsoOn: [] } as unknown as Reviewed, new Date(Date.now() - 3_600_000)), rev: undefined }));
  st.made = 0;
  const b = await loadBoard(searches);
  const x = b.view.groups.every.find((y) => y.r.id === 1);
  const look = lookOf(b);
  return { b, x, look, line: look.rows.find((r) => r.key === vinAt(1)), made: st.made };
}
const passes = async (searches: SavedSearch[], rows: FoundListing[]) => {
  const { x } = await page(searches, rows);
  const gate = x!.decision.gates?.find((g) => g.id === "value");
  return gate ? gate.state === "pass" : x!.r.tier !== "overpay";
};
beforeEach(() => { st.fees = new Map(); });

describe.each([["an older search", OLDER], ["the nationwide profile", NATION]])("%s", (_, searches) => {
  // No fee in the ad: the dealer's own page states it, and only the second review knows.
  const mine = (price: number) => row(1, price, { feesIncluded: null });
  const FEE = { amount: 185, source: "site", quote: "Dealer fee $185" };

  it("a car that asks too much shows the price that passes, its page's fee counted", async () => {
    st.fees = new Map([[1, FEE]]);
    const p = await page(searches, [mine(17_500), ...LIKE]);
    expect(p.line).toMatchObject({ section: "waiting", price: 17_500 });
    const t = p.line!.target!;
    expect(t.text).toBe(`Its asking price would need to fall by $${(17_500 - t.price).toLocaleString("en-US")}, to $${t.price.toLocaleString("en-US")}, and that would settle only its price, not its other checks.`);
    expect(p.x!.r.car.fee?.amount).toBe(185);
    expect(p.made).toBe(1);
    // Stored at that price it passes, and a dollar more doesn't.
    expect([await passes(searches, [mine(t.price), ...LIKE]), await passes(searches, [mine(t.price + 1), ...LIKE])]).toEqual([true, false]);
  });
  it("another seller's listing of the same car keeps its own price", async () => {
    const other = row(2, 17_500, { dealer: "Someone Else", vin: vinAt(1), miles: 90_137 }, { vin: vinAt(1), url: `https://www.other.example.com/inventory/${vinAt(1)}` });
    const p = await page(searches, [row(1, 17_500), other, ...LIKE]);
    const t = p.line!.target!.price;
    // Worked out with the other listing still at its own price: moved along, it would have changed what this one is compared with.
    expect([await passes(searches, [row(1, t), other, ...LIKE]), await passes(searches, [row(1, t + 1), other, ...LIKE])]).toEqual([true, false]);
    expect([p.line!.price, ...p.line!.others.map((o) => o.money)]).toEqual([17_500, "$17,500"]);
    expect(p.b.items[0].reviewed.filter((r) => r.vin === vinAt(1)).every((r) => r.price === 17_500)).toBe(true);
  });
  it("too few cars like it: no price, and why", async () => {
    st.fees = new Map([[1, FEE]]);
    const p = await page(searches, [mine(17_500), ...LIKE.slice(0, 3)]);
    expect(p.line).toMatchObject({ section: "waiting", target: null });
    expect(p.line!.answers[1].a).toContain("No target price: too few similar cars to compare it with.");
  });
  it("nothing is worked out when no car waits for a better price", async () => {
    const p = await page(searches, [row(1, 12_700), ...LIKE.map((r) => ({ ...r, price: 12_700, car: { ...r.car, price: 12_700 } }))]);
    expect(p.look.counts.waiting).toBe(0);
    expect(p.made).toBe(0);
  });
});

/** What the board is worked out from: a read that fails is never "nothing found". Everything faked at its module; no network. */
import { beforeEach, expect, it, vi } from "vitest";
import { decideAll } from "@/lib/searches/best";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import type { SavedSearch } from "@/lib/searches/match";
import type { Reviewed } from "@/lib/searches/review";
import type { FoundListing } from "@/lib/searches/store";
import { vinCheckDigit } from "@/lib/vin";

const st = vi.hoisted(() => ({ found: new Map<number, unknown[] | null>(), sightings: true, research: true, rules: true, deep: [] as unknown[] }));
vi.mock("react", async (orig) => ({ ...(await orig<object>()), cache: <T,>(f: T) => f }));
vi.mock("@/app/actions/rules", () => ({ myRulesAction: async () => (st.rules ? { rules: { maxAsking: null, cleanTitle: true, noAccidents: true, models: [], preferColor: null }, saved: true } : null) }));
vi.mock("@/lib/ai/researchers", () => ({ researcher: async () => ({}) }));
vi.mock("@/lib/ai/research-store", () => ({ allResearch: async () => [], getResearch: async () => (st.research ? new Map() : null) }));
vi.mock("@/lib/market/store", () => ({ listGenRows: async () => ({ ok: false, reason: "error" }) }));
vi.mock("@/lib/searches/dealer-pages", async (orig) => ({ ...(await orig<object>()), dealerFindings: async () => new Map() }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2016, make: "TOYOTA", model: "Camry" }])) }));
vi.mock("@/lib/searches/store", async (orig) => ({
  ...(await orig<object>()),
  listSearches: async () => ({ ok: true, value: [] }),
  listFound: async (id: number) => { const f = st.found.get(id); return f ? { ok: true, value: f } : { ok: false, reason: "error" }; },
  listTraining: async () => ({ ok: true, value: [] }),
  vinSightings: async () => (st.sightings ? { ok: true, value: [] } : { ok: false, reason: "error" }),
  listCollectorRuns: async () => ({ ok: true, value: [{ ranAt: new Date().toISOString(), report: { deep: st.deep } }] }),
}));
const { reviewActive, deepAnswers } = await import("./board-data");

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const vinAt = (n: number) => {
  const v = `4T1BD1FK0GU${300_000 + n}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const row = (n: number, searchId = 1, o: object = {}): FoundListing =>
  ({
    id: n + searchId * 100, searchId, url: `https://site${n}-${searchId}.example.com/car`, source: "cars.com", price: 12_000 + n * 50, vin: vinAt(n), prices: [], firstSeen: ago(2), lastSeen: ago(0.1), track: null,
    car: { year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, miles: 90_000 + n * 100, seller: "dealer", dealer: `Dealer ${n} Motors`, feesIncluded: true, cleanTitle: null, accident: null, vin: vinAt(n), history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: ago(3).slice(0, 10), channel: "history-section" }, ...o },
  }) as unknown as FoundListing;
const search = (id: number, active: boolean, o: object = {}) => ({ id, name: `S${id}`, make: "Toyota", model: "Camry", hybrid: true, minYear: 2013, maxYear: 2017, maxPrice: 15_000, maxMiles: null, maxPerYear: null, seller: "all", cleanTitle: false, zip: null, active, lastDealerRun: null, ...o }) as unknown as SavedSearch;
const SEARCHES = [search(1, true), search(2, false)];
const codeOf = async (searches = SEARCHES) => {
  const items = await reviewActive(searches);
  return decideAll(items, (r: Reviewed) => deepOk(r, new Date())).find((x) => x.r.vin === vinAt(1))?.decision.code;
};
beforeEach(() => Object.assign(st, { found: new Map([[1, Array.from({ length: 12 }, (_, k) => row(k + 1))], [2, []]]), sightings: true, research: true, rules: true, deep: [] }));

it("control: with everything read, the car is a pick", async () => expect(await codeOf()).toBe("best"));
it.each([
  ["the VINs' other listings", () => { st.sightings = false; }],
  ["the web research on them", () => { st.research = false; }],
  ["a paused search", () => { st.found.set(2, null); }],
])("%s couldn't be read: no pick", async (_, fail) => {
  fail();
  expect(await codeOf()).toBe("records-unread");
});
it("another active search that couldn't be read, or more searches than are read: no pick", async () => {
  expect(await codeOf([...SEARCHES, search(3, true)])).toBe("records-unread");
  expect(await codeOf([SEARCHES[0], ...Array.from({ length: 11 }, (_, k) => { st.found.set(10 + k, []); return search(10 + k, false); })])).toBe("records-unread");
});
it("the car's listing in a paused search, over every limit of the active one, still tells its accident", async () => {
  st.found.set(2, [{ ...row(1, 2, { history: undefined, accident: "reported" }), price: 19_000 }]);
  expect(await codeOf()).toBe("accident");
});
it("his rules couldn't be read: no deep check counts", async () => {
  const r = { ...row(1), alsoOn: [] } as unknown as Reviewed;
  st.deep = [deepOk(r, new Date())];
  expect((await deepAnswers()).size).toBe(1);
  st.rules = false;
  expect((await deepAnswers()).size).toBe(0);
});

/** A model's review used again must be the very answer it would get now: the same cars judged with an empty memory are the reference. Made-up cars. */
import { beforeEach, describe, expect, it } from "vitest";
import { stampFor } from "@/lib/profile/stamp";
import { forget, held, remembered } from "./model-memory";
import { classifyListingPage, listedKey, type Ledger } from "./listed";
import { base, fakeDecode, synthVin, at } from "./replay/harness";
import { apply, arrival } from "./replay/harness";
import { obs } from "./replay/fixtures";
import { reviewFound, sightingsOf } from "./review";
import { foundFrom, type FoundListing } from "./store";
import type { SavedSearch } from "./match";

const NOW = new Date(at("09:00"));
const marker = { id: 17, name: "Nationwide", make: "Any", model: "Nationwide sedan", active: true, minYear: 2012, maxYear: 2027, maxPrice: 60_000, maxMiles: null, maxPerYear: null, seller: "all", zip: "08540", radius: 500, hybrid: null, cleanTitle: false, lastDealerRun: null, lastCollectorRun: null } as unknown as SavedSearch;
/** Three of his own models: two hybrids and one gas car. */
const MODELS = [{ make: "Toyota", model: "Camry", hybrid: true }, { make: "Toyota", model: "Corolla", hybrid: false }, { make: "Honda", model: "Accord", hybrid: true }];
const rows: FoundListing[] = [...apply(arrival(Array.from({ length: 36 }, (_, k) => obs(base({
  id: `M${k}`, url: `https://dealer-${k % 7}.example.com/car/${k}`, source: "dealer", price: 11_000 + (k * 373) % 4_000, observed: at("08:30"),
  car: { vin: synthVin(600 + (k % 30)), miles: 60_000 + k * 1_500, feesIncluded: true, dealer: `Dealer ${k % 7}` } as never,
}))))).rows.get(1)!.values()].map(foundFrom).map((f, k) => ({ ...f, car: { ...f.car, ...MODELS[k % 3] } }));
const buyer = stampFor([marker]);
/** Each VIN decodes to the car its ad names. */
const decoded = (rs: FoundListing[]) => { const d = fakeDecode(rs.map((r) => r.vin!).filter(Boolean)); return Object.fromEntries(rs.filter((r) => r.vin).map((r) => [r.vin!, { ...d[r.vin!], make: r.car.make!.toUpperCase(), model: r.car.model }])) as typeof d; };
type O = Partial<Parameters<typeof reviewFound>[2]>;
const review = (rs: FoundListing[], o: O = {}) => reviewFound(rs, marker, { vins: decoded(rs), sightings: sightingsOf(rs), now: NOW, strict: true, buyer: stampFor([marker]), ...o });
/** With nothing remembered. */
const fresh = (rs: FoundListing[], o: O = {}) => { forget(); return JSON.stringify(review(rs, o)); };
const change = (k: number, o: Partial<FoundListing>) => rows.map((r, j) => (j === k ? { ...r, ...o } : r));

beforeEach(forget);

describe("a model's review used again", () => {
  it("there are cars of three models, and the second time nothing is judged again", () => {
    const first = review(rows);
    expect(first.length).toBeGreaterThan(10);
    const n = held();
    expect(n.models).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(review(rows))).toBe(JSON.stringify(first));
    expect(held()).toEqual(n);
  });

  const gone: Ledger = new Map([[listedKey(rows[10].url), { key: listedKey(rows[10].url), url: rows[10].url, state: "gone", at: NOW.toISOString(), goneAt: NOW.toISOString(), signal: classifyListingPage({ url: rows[10].url, status: 404, final: rows[10].url, n: 0, expect: { year: 2020, model: "Camry", vin: null } } as never).signal }]]) as Ledger;
  const vinOf = (k: number) => rows[k].vin!;
  it.each<[string, FoundListing[], O]>([
    ["a price", change(10, { price: 6_000 }), {}],
    ["a branded title in one ad", change(10, { car: { ...rows[10].car, titleBranded: true, adText: "Rebuilt title" } }), {}],
    ["a reported accident", change(10, { car: { ...rows[10].car, accident: "reported" } as never }), {}],
    ["his own accident note", change(10, { track: { status: null, quote: null, note: "", at: NOW.toISOString(), history: "problem", nicb: null } as never }), {}],
    ["its listing taken down", rows, { listed: gone }],
    ["NHTSA's answer", rows, { vins: { ...decoded(rows), [vinOf(10)]: { valid: true, status: "decoded", year: 2011, make: "FORD", model: "Focus" } } }],
    ["what was researched about its VIN", rows, { research: { [vinOf(10)]: { verdict: "branded", text: "x" } } as never }],
    ["words on the dealer's page", rows, { pages: { [rows[10].url]: { quote: "salvage", level: "stop" } } }],
    ["a list that couldn't be read whole", rows, { unread: true }],
    ["another listing of its VIN", rows, { sightings: [...sightingsOf(rows), { ...sightingsOf(rows).find((x) => x.vin === vinOf(10))!, url: "https://other.example.com/x", price: 3_000, miles: 190_000 }] }],
    ["one car more", [...rows, { ...rows[10], id: 999, url: "https://new.example.com/1", vin: null, car: { ...rows[10].car, vin: null }, price: 9_000 }], {}],
    ["the next day", rows, { now: new Date(NOW.getTime() + 30 * 3_600_000) }],
  ])("%s changed: the answer is the one it would get with nothing remembered", (_, rs, o) => {
    const want = fresh(rs, o);
    const before = fresh(rows);
    // Now `rows` is remembered: the changed list is asked about over it.
    expect(JSON.stringify(review(rs, o))).toBe(want);
    expect(want).not.toBe(before);
    expect(JSON.stringify(review(rows))).toBe(before);
  });

  it("only the model that changed is judged again", () => {
    review(rows);
    const n = held().models;
    review(change(10, { price: 10_999 }));
    expect(held().models - n).toBeLessThanOrEqual(1);
  });

  it("what a caller writes on a row stays with that caller", () => {
    const a = review(rows);
    a[0].dealerReport = "https://x.example.com" as never;
    a[0].stop = true;
    expect(review(rows)[0].dealerReport ?? null).toBeNull();
    expect(JSON.stringify(review(rows))).toBe(fresh(rows));
  });

  it("keeps a bounded number of cars", () => {
    for (let k = 0; k < 30; k++) remembered([k], NOW, () => Array.from({ length: 1_000 }, () => ({ k })));
    expect(held().cars).toBeLessThanOrEqual(20_000);
    expect(buyer).toBe(stampFor([marker]));
  });
});

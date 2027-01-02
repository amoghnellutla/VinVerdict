/** Pages a site asks automated visitors not to open, and the lower-mileage cars' place in the deep-check line (2027-01-01). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closedSite } from "./closed-pages";
import { canOpen, deepTurns, leadOffer, LEADS_A_DAY, stubPrice, type DeepPlanInput } from "./deep-plan";
import type { DeepResult } from "./deep-result";
import { decide } from "./eligibility";
import { deepOk } from "./fixtures/deep-ok";
import { historyReads, readsHistory, recheckPlan } from "./listed-plan";
import { VIN_MATCH_TEXT, type Reviewed } from "./review";
import { listingKey } from "./run-view";
import { reconcile } from "./work";

const NOW = new Date("2027-01-02T04:00:00Z");
const at = "2027-01-02T00:30:00Z";
const TC = "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0GU186259/2016-toyota-camry/";
const V = (id: number) => `TSTVN000000000${String(id).padStart(3, "0")}`;
/** A car with a VIN, a fair price and nothing against it: no history and no title on record yet. */
const car = (id: number, o: Partial<Omit<Reviewed, "car">> & { car?: object } = {}): Reviewed =>
  ({
    id, searchId: 1, url: `https://d${id}.example.com/car`, vin: V(id), price: 12_000, cost: 12_000, below: 100, perYear: 8_000, stop: false, titleRisk: false, maybeSold: false, tier: "fair",
    flags: [{ level: "good", text: VIN_MATCH_TEXT }], typical: 12_100, research: null, dealerReport: null, source: "dealer", alsoOn: [], lastSeen: at, firstSeen: at, checkedAt: NOW.toISOString(), track: null,
    ...o,
    car: { vin: V(id), year: 2015, make: "Toyota", model: "Camry", miles: 90_000, feesIncluded: true, cleanTitle: null, accident: null, seller: "dealer", ...(o.car ?? {}) },
  }) as unknown as Reviewed;
const plan = (board: Reviewed[], o: Partial<DeepPlanInput> = {}) => deepTurns({ board, run: [], done: new Map(), answers: [], paid: false, now: NOW, ...o });
const miles = (ts: ReturnType<typeof plan>) => ts.filter((t) => t.why === "miles").map((t) => t.r.id);

describe("pages closed to automated visitors", () => {
  it.each([
    [TC, "TrueCar"],
    ["https://truecar.com/used-cars-for-sale/listing/X/", "TrueCar"],
    ["https://www.truecar.com/used-cars-for-sale/listings/toyota/camry-hybrid/year-2013-2020/?sort[]=price_asc", null],
    ["https://nottruecar.com/used-cars-for-sale/listing/X/", null],
    ["https://www.cargurus.com/Cars/listing/466324035", null],
    ["not an address", null],
  ])("%s", (url, site) => expect(closedSite(url)).toBe(site));

  it("is the same list the PC holds", () => {
    const py = readFileSync("tools/auto_collect.py", "utf8");
    expect(py).toContain('CLOSED_PAGES = [("truecar.com", re.compile(r"^/(?:used|new)-cars-for-sale/listing/"), "2027-01-01")]');
  });

  it("are never in a plan, whatever the car lacks", () => {
    const only = car(1, { url: TC, tier: "good", below: 900 });
    expect(canOpen(TC, NOW)).toBe(false);
    expect(readsHistory(TC)).toBe(false);
    const items = [{ search: { id: 1, name: "s" }, reviewed: [only, car(2, { alsoOn: [{ source: "truecar", url: TC, price: 12_000 }] as never })] }];
    expect(recheckPlan(items, new Map(), 12, NOW).map((x) => x.url)).not.toContain(TC);
    expect(historyReads(items, Infinity)).toEqual([]);
    expect(plan([only]).map((t) => t.r.url)).not.toContain(TC);
  });

  it("the car says why, and what he can do", () => {
    const r = car(1, { url: TC, tier: "good", below: 900 });
    const { items, missing } = reconcile({ board: [r], deepOf: () => undefined, answers: [], turns: plan([r]), reads: [], cut: false, paid: false, now: NOW, items: [], tried: new Set() } as never);
    expect(missing).toEqual([]);
    expect(items[0]).toMatchObject({ state: "blocked", why: "TrueCar asks automated visitors not to open its car pages" });
  });
});

describe("lower-mileage cars have a place in the line", () => {
  it("a fair price is enough, and it's only a free check", () => {
    const [t] = plan([car(1)]);
    expect(t).toMatchObject({ why: "miles", free: true });
    expect(decide(t.r, { now: NOW }).outcome).toBe("checking");
  });

  it.each<[string, Parameters<typeof car>[1]]>([
    ["over 130,000 miles", { car: { miles: 130_001 } }],
    ["miles not stated", { car: { miles: null } }],
    ["zero miles is a mistake, not a low figure", { car: { miles: 0 } }],
    ["asks too much", { tier: "overpay" }],
    ["no VIN", { vin: null, car: { vin: null } }],
    ["an accident reported", { car: { accident: "reported" } }],
    ["a branded title", { car: { titleBranded: true } }],
    ["a stop in its checks", { flags: [{ level: "stop", text: "Salvage" }] as never, stop: true }],
    ["its title is in doubt", { titleRisk: true }],
    ["not seen lately", { maybeSold: true }],
  ])("not one with: %s", (_n, o) => {
    const r = car(1, o);
    expect(leadOffer(r, decide(r, { now: NOW }))).toBe(false);
    expect(miles(plan([r]))).toEqual([]);
  });

  it("fewer miles first, then the better price among those alike", () => {
    const xs = [car(1, { car: { miles: 126_000 } }), car(2, { car: { miles: 61_000 } }), car(3, { car: { miles: 60_000 }, below: 600 }), car(4, { car: { miles: 88_000 } })];
    expect(miles(plan(xs))).toEqual([3, 2, 4, 1]);
  });

  it("one place a VIN, and the day's places come before the run's own finds", () => {
    const own = Array.from({ length: LEADS_A_DAY + 3 }, (_, k) => car(k + 1));
    const copy = { ...car(1), id: 50, url: "https://other.example.com/car" } as Reviewed;
    const found = car(90, { tier: "good", below: 900, car: { miles: 180_000 } });
    const ts = plan([...own, copy, found], { run: [found] });
    expect(miles(ts).filter((id) => id === 1 || id === 50)).toHaveLength(1);
    expect(ts.findIndex((t) => t.r.id === 90)).toBe(LEADS_A_DAY);
    expect(miles(ts)).toHaveLength(LEADS_A_DAY + 3);
  });

  it("a car checked today has used its place, and isn't asked for again", () => {
    const xs = Array.from({ length: LEADS_A_DAY + 2 }, (_, k) => car(k + 1));
    const found = car(90, { tier: "good", below: 900, car: { miles: 180_000 } });
    const answers = xs.slice(0, 4).map((r) => deepOk(r, at) as DeepResult);
    const ts = plan([...xs, found], { run: [found], answers, done: new Map(answers.map((a) => [a.key, a.price])) });
    expect(miles(ts)).not.toEqual(expect.arrayContaining([1]));
    expect(ts.findIndex((t) => t.r.id === 90)).toBe(LEADS_A_DAY - 4);
    expect(new Set(ts.map((t) => listingKey(t.r.url))).size).toBe(ts.length);
  });

  it("a car its check settled used its place too, so the run's own finds keep theirs", () => {
    const xs = Array.from({ length: LEADS_A_DAY + 2 }, (_, k) => car(k + 1));
    const found = car(90, { tier: "good", below: 900, car: { miles: 180_000 } });
    // Checked today as leads, and no longer on the board's list of them.
    const answers = [60, 61, 62].map((id) => ({ ...(deepOk(car(id), at) as DeepResult), lane: "miles" as const }));
    const ts = plan([...xs, found], { run: [found], answers, done: new Map() });
    expect(ts.findIndex((t) => t.r.id === 90)).toBe(LEADS_A_DAY - 3);
  });
});

describe("a price that can't be the car's price", () => {
  const stub = car(1, { price: 500, cost: 500, typical: 21_000, below: 20_500, tier: "good", car: { year: 2024, model: "Civic", make: "Honda" } });
  const real = [2, 3, 4].map((n) => car(n, { tier: "good", below: 900 }));
  it("waits behind every believable one, and stays in line", () => {
    const ids = plan([stub, ...real]).map((t) => t.r.id);
    expect(ids).toHaveLength(4);
    expect(ids.at(-1)).toBe(1);
  });
  it.each([
    [500, 21_000, 2024, true], [800, null, 2018, true], [2_600, null, 2018, false], [900, null, 2008, true], [1_500, null, 2008, false],
    [7_000, 10_900, 2013, false], // the friend's Accord, 36% under: exactly the kind of find he wants
  ])("$%s against %s, a %s: %s", (price, typical, year, is) => expect(stubPrice(car(9, { price, typical, car: { year } }), NOW)).toBe(is));
});

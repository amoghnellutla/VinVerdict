import { describe, expect, it, vi } from "vitest";
import { cleanLedger, ledgerOf, listedKey, nextEntry, resting, type ListedEntry } from "./listed";
import { recheckPlan } from "./listed-plan";
import { obs } from "./replay/fixtures";
import { apply, arrival, at, base, fakeDecode, REFERENCE, SEARCHES, synthVin, type Obs } from "./replay/harness";
import { reviewFound } from "./review";
import { foundFrom } from "./store";
// These tests are about how a page that shows a history is re-read. TrueCar's were the only ones, and its robots.txt closes them
// (./closed-pages, 2027-01-01): the rule is lifted here so the re-reading stays tested. closed-pages.test.ts tests the rule.
vi.mock("./closed-pages", () => ({ closedSite: () => null }));

const NOW = new Date(at("09:00"));
const tc = (n: number) => `https://www.truecar.com/used-cars-for-sale/listing/${synthVin(n)}/`;
const autotrader = (n: number) => `https://www.autotrader.com/cars-for-sale/vehicle/${n}`;
const history = { accidents: 0, title: "clean" as const, provider: "AutoCheck" as const, asOf: "2026-12-16", channel: "history-section" as const };
const car = (n: number, url: string, o: Partial<Obs["car"]> = {}): Obs => base({ id: `T${n}`, url, source: url.includes("truecar") ? "truecar" : "autotrader", price: 13_600 + (n % 10) * 10, observed: at("08:30"), car: { vin: synthVin(n), miles: 90_000 + n, feesIncluded: true, history, ...o } });

/** Three picks on TrueCar, the first also on Autotrader, a car whose TrueCar page never answered, and a dearer one. */
const cars = [car(201, tc(201)), car(201, autotrader(201)), car(202, tc(202)), car(203, tc(203)), car(200, tc(200), { history: undefined, accident: null, miles: 84_000 }), car(209, autotrader(209), { history: undefined, accident: null })];
function plan(seen: [string, string][], unread: ListedEntry[] = []) {
  const found = [...apply(arrival(cars.map(obs))).rows.get(1)!.values()].map(foundFrom);
  const reviewed = reviewFound(found, SEARCHES.A, { vins: fakeDecode(found.map((f) => f.vin!)), sightings: [], now: NOW, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} });
  const listed = seen.map(([url, time]): ListedEntry => ({ key: listedKey(url), url, state: "listed", at: time, listedAt: time }));
  return recheckPlan([{ search: { id: 1, name: "A" }, reviewed }], ledgerOf([listed, unread]), 6, NOW).map((x) => x.url);
}

/** Dec 26, 2026, the browser test: a pick with a good note waiting had a new accident on its page, and the run didn't open it. */
describe("every pick is re-read before a page that could close its site", () => {
  it("one car on two sites takes one place, on the page that shows its history", () => {
    const got = plan([[tc(201), "2026-12-14T07:00:00Z"], [tc(202), "2026-12-14T08:00:00Z"], [tc(203), "2026-12-14T08:10:00Z"]]);
    expect(got.slice(0, 3)).toEqual([tc(201), tc(202), tc(203)]);
    expect(got.indexOf(tc(200))).toBe(3);
    expect(got).toContain(autotrader(201));
  });

  it("the one read longest ago first", () => {
    expect(plan([[tc(201), "2026-12-14T08:10:00Z"], [tc(202), "2026-12-14T07:00:00Z"], [tc(203), "2026-12-14T08:00:00Z"]]).slice(0, 3)).toEqual([tc(202), tc(203), tc(201)]);
  });
});

/** Dec 26, 2026: a quarter of all re-visits had read nothing; two pages had met a bot check five times each. */
describe("a page that couldn't be read is left alone longer each time", () => {
  const url = tc(201);
  const no = { state: "unknown", why: "a bot check" } as const;
  const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
  const missed = (n: number, from = NOW) => {
    let e: ListedEntry | null = null;
    for (let i = 0; i < n; i++) e = nextEntry(e, url, no, from.toISOString());
    return e!;
  };

  it("a day, then 2, 4 and at most 8", () => {
    for (const [misses, days] of [[1, 1], [2, 2], [3, 4], [4, 8], [5, 8], [40, 8]]) {
      const e = missed(misses);
      expect([resting(e, day(days - 0.01)), resting(e, day(days))], `${misses} misses`).toEqual([true, false]);
    }
  });

  it("one read page starts it over, and a page that was read never waits", () => {
    const read = nextEntry(missed(5), url, { state: "listed" }, NOW.toISOString());
    expect(resting(read, NOW)).toBe(false);
    expect(nextEntry(read, url, no, NOW.toISOString())).toMatchObject({ misses: 1 });
    expect(resting(undefined, NOW)).toBe(false);
  });

  it("the count survives the trip to the PC and back; an entry from before there was one counts as one miss", () => {
    expect(cleanLedger(JSON.parse(JSON.stringify([missed(3)])))[0].misses).toBe(3);
    for (const bad of [-1, 1.5, "7", null]) expect(cleanLedger([{ ...missed(3), misses: bad }])[0].misses).toBeUndefined();
    const old = { ...missed(3), misses: undefined };
    expect([resting(old, day(0.9)), resting(old, day(1))]).toEqual([true, false]);
  });

  it("its place in the run goes to the next page, and it comes back when its wait is over", () => {
    const seen: [string, string][] = [[tc(202), "2026-12-14T08:00:00Z"], [tc(203), "2026-12-14T08:10:00Z"]];
    const at = (days: number) => plan(seen, [missed(3, day(-days))]);
    expect(at(3)).not.toContain(url);
    expect(at(3)).toContain(autotrader(201));
    expect(at(4.1)).toContain(url);
  });
});

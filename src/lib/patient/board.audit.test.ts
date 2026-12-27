/** Patient Buyer on the real board: what a pick's row says, in which order, and what may never change it. Made-up cars. */
import { describe, expect, it } from "vitest";
import { boardView, type BoardInput, type BoardItem } from "@/lib/searches/board-view";
import { cleanRun } from "@/lib/searches/collector-run";
import { deepTurns, NEAR_MISSES_A_DAY, nearMissOffer, type DeepPlanInput } from "@/lib/searches/deep-plan";
import type { DeepResult } from "@/lib/searches/deep-result";
import { decide } from "@/lib/searches/eligibility";
import { allDeep, deepOk } from "@/lib/searches/fixtures/deep-ok";
import { obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, base, fakeDecode, REFERENCE, SEARCHES, synthVin, type Obs } from "@/lib/searches/replay/harness";
import { baitFloor, reviewFound, TOO_CHEAP, type Reviewed } from "@/lib/searches/review";
import { foundFrom } from "@/lib/searches/store";
import { listingKey } from "@/lib/searches/run-view";
import { toldGuide } from "@/lib/assistant/apply";
import { factsFromSentence } from "@/lib/assistant/facts";
import type { ChoiceDay } from "./history";
import { NO_PREFS, type PatientPrefs } from "./prefs";
import { replay, STRATEGIES, type ReplayDay } from "./replay/strategies";

const NOW = new Date(at("09:00"));
const HOME = { lat: 40.35, lng: -74.66 };
const car = (serial: number, trim: string, price: number, o: Partial<Obs> = {}) => base({ id: `P${serial}`, price, observed: at("08:30"), ...o, car: { vin: synthVin(serial), trim, ...HOME, ...o.car } });
function board(cars: Obs[], patient: { prefs?: Partial<PatientPrefs>; choices?: ChoiceDay[] } | null = {}, change: (r: Reviewed) => Reviewed = (r) => r, zip = "08540") {
  const st = apply(arrival(cars.map(obs)));
  const found = [...st.rows.get(1)!.values()].map(foundFrom);
  const vins = fakeDecode(found.map((f) => f.vin ?? f.car.vin).filter((v): v is string => !!v));
  const reviewed = reviewFound(found, SEARCHES.A, { vins, sightings: [], now: NOW, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} }).map(change);
  const items: BoardItem[] = [{ search: { id: 1, name: "A" }, reviewed, zip }];
  const input: BoardInput = { searches: [SEARCHES.A], items, deepOf: allDeep(NOW), deepRead: true, rules: null, now: NOW, ...(patient ? { patient: { prefs: { ...NO_PREFS, ...patient.prefs }, choices: patient.choices ?? [] } } : {}) };
  return { reviewed, view: boardView(input) };
}
const NEARBY = car(201, "Near", 14_000);
const CHICAGO = { lat: 41.88, lng: -87.63 };
const quote = { perMile: { low: 150, high: 150 } };

describe("the board's rows", () => {
  it("a cheaper car far away, once its trip is priced, loses to the one nearby; with a cheap trip it wins", () => {
    const far = car(202, "Far", 13_300, { car: { ...CHICAGO } });
    const dear = board([NEARBY, far], { prefs: quote }).view.picks;
    // The nearby car is held for its asking price (the dearest quarter): not a pick, and still what the far one has to beat.
    expect(dear.map((p) => p.name)).toEqual([expect.stringContaining("Far")]);
    expect(dear[0].patient).toMatchObject({ action: "wait", headline: expect.stringMatching(/^The nearby car is \$[\d,]+ cheaper once delivered\.$/), other: expect.stringContaining("It isn't a pick"), change: expect.stringMatching(/^Getting it home for under \$[\d,]+ would make it the cheaper car\.$/) });
    const cheap = board([NEARBY, car(207, "Dear", 14_900), car(203, "Far", 12_600, { car: { ...CHICAGO } })], { prefs: { perMile: { low: 30, high: 40 } } }).view.picks;
    expect(cheap).toHaveLength(2);
    expect(cheap[0].name).toContain("Far");
    expect(cheap[0].patient).toMatchObject({ action: "terms", question: expect.stringContaining("ZIP 08540") });
    expect(cheap[0].lines[0].text).toBe('Ahead of number 2 on what to do now: "Request written terms" against "Keep waiting".');
  });
  it("without a price for the trip, a far car can't be urged, however cheap it is", () => {
    const p = board([NEARBY, car(204, "Far", 12_600, { car: { ...CHICAGO } })]).view.picks.find((x) => x.name.includes("Far"))!;
    expect(p.patient).toMatchObject({ action: "wait", question: null, headline: "Getting it home isn't known, and it decides this one." });
  });
  it("moving to another state works the costs out again", () => {
    const pa = board([NEARBY], {}, (r) => r, "19103").view.picks[0].patient!;
    expect(pa.costs.map((c) => c.label)).toContain("Title and registration");
    expect(pa.action).toBe("wait");
  });
  it("a better total never makes a pick: the same cars are listed with and without it", () => {
    const hurt = car(205, "Hurt", 9_900, { car: { accident: "reported" } });
    const cars = [NEARBY, car(206, "Two", 13_800), hurt];
    const keys = (v: ReturnType<typeof board>) => v.view.picks.map((p) => p.key).sort();
    expect(keys(board(cars, { prefs: { maxHome: 60_000 } }))).toEqual(keys(board(cars, null)));
    expect(JSON.stringify(board(cars).view.picks)).not.toContain("Hurt");
  });
  it("cold start says nothing about the past; a log names the best offer seen without naming a car", () => {
    expect(board([NEARBY]).view).toMatchObject({ seen: null });
    const choices: ChoiceDay[] = [{ day: "2026-12-10", pages: 90, refused: 0, missed: 0, offers: [{ k: "SOLDVIN", c: "toyota camry hybrid 2018", p: 11_000, t: 15_000, a: "2026-12-10T12:00:00Z", f: "2026-12-09T12:00:00Z" }] }];
    const v = board([NEARBY], { choices }).view;
    expect(v.seen).toBe("Strongest offer that has passed every check since Dec 10: $11,000, 27% under a typical price, on Dec 10. It's a yardstick: that one is no longer a pick.");
    expect(v.picks[0].patient!.history).toMatch(/^Not enough history yet/);
  });
});

describe("cars the price estimate may have undervalued", () => {
  const all = board([NEARBY, car(210, "Cheap", 9_300), car(211, "Cheaper", 9_200), car(212, "Third", 9_100)], null).reviewed;
  const cheap = all.filter((r) => r.flags.some((f) => f.text.includes(TOO_CHEAP)));
  const plan = (o: Partial<DeepPlanInput> = {}) => deepTurns({ board: all, run: [], done: new Map(), answers: [], paid: true, now: NOW, ...o }).filter((t) => t.why === "near");
  it("up to two a day get a free check, and are still excluded", () => {
    expect(cheap.length).toBeGreaterThanOrEqual(3);
    expect(plan()).toHaveLength(NEAR_MISSES_A_DAY);
    for (const t of plan()) {
      expect(t).toMatchObject({ free: true, extra: true });
      expect(decide(t.r, { now: NOW, deep: deepOk(t.r, NOW) }).outcome).toBe("excluded");
    }
    const one = { ...deepOk(cheap[0], NOW), at: NOW.toISOString() } as unknown as DeepResult;
    expect(plan({ answers: [one], done: new Map([[listingKey(cheap[0].url), cheap[0].price]]) })).toHaveLength(NEAR_MISSES_A_DAY - 1);
  });
  it("never one with anything else against it", () => {
    const scam = { ...cheap[0], flags: [...cheap[0].flags, { level: "stop" as const, text: "Asks for a wire transfer" }] };
    expect(nearMissOffer(scam, decide(scam, { now: NOW }))).toBe(false);
    const bare = { ...cheap[0], vin: null, car: { ...cheap[0].car, vin: null } } as Reviewed;
    expect(nearMissOffer(bare, decide(bare, { now: NOW }))).toBe(false);
  });
});

describe("where the search starts", () => {
  const market = { n: 1_312, p10: 18_467, p25: 20_000, median: 24_000, at: "2026-12-26" };
  it("never over half of the most he'll pay, so a $7,000 car can be found by a search up to $14,500", () => {
    expect(baitFloor({ market, maxPrice: 14_500 })).toBe(7_000);
    expect(baitFloor({ market, maxPrice: 40_000 })).toBe(9_000);
    expect(baitFloor({ market })).toBe(9_000);
  });
  it("an older car is held to half of its own typical price, not the whole search's cheapest tenth", () => {
    const found = [...apply(arrival([obs(car(220, "Old", 11_000))])).rows.get(1)!.values()].map(foundFrom);
    const said = (price: number) => reviewFound(found.map((f) => ({ ...f, price, car: { ...f.car, price } })), { ...SEARCHES.A, market: { ...market, p10: 24_000 } }, { vins: {}, sightings: [], now: NOW, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} })[0].flags.map((f) => f.text).join(" ");
    expect(said(11_500)).not.toContain("Under half");
    expect(said(4_000)).toContain("Under half");
  });
  it("a Kelley Blue Book value prices nothing", () => {
    expect(toldGuide([{ id: "1", label: "x", facts: factsFromSentence("KBB private party 13,200") }])).toBeNull();
  });
});

describe("the log rides in the run report", () => {
  it("kept clean, and a report without one is as before", () => {
    const pages = [{ search: "s", where: "Cars.com", read: 3, fit: 1, new: 1 }];
    const day = { day: "2026-12-26", pages: 80, refused: 3, missed: 0, offers: [] };
    expect(cleanRun({ pages, choices: [day, { day: "x" }] })!.choices).toEqual([day]);
    expect(cleanRun({ pages })).not.toHaveProperty("choices");
  });
});

describe("four ways to choose, replayed in time order (made-up offers)", () => {
  const o = (id: string, ask: number, under: number, low: number, high: number | null, x: Partial<ReplayDay["offers"][number]> = {}) => ({ id, ask, under, low, high, eligible: true, act: false, truth: "good" as const, ...x });
  const days: ReplayDay[] = Array.from({ length: 40 }, (_, day) => ({
    day, read: day !== 12,
    offers: [
      o("LOCAL", 13_800, 900, 14_400, 14_400),
      ...(day < 10 ? [o("DISTANT", 12_000, 2_600, 14_750, 14_750)] : []),
      ...(day >= 3 && day < 9 ? [{ ...o("FLOOD", 8_700, 6_000, 9_500, null), eligible: false, truth: "bad" as const }] : []),
      ...(day >= 20 && day < 30 ? [o("RARE", 11_900, 2_700, 12_800, 12_900, { act: true })] : []),
    ],
  }));
  const got = Object.fromEntries(Object.entries(STRATEGIES).map(([k, f]) => [k, replay(days, f)]));
  it("the patient one names the one car worth it, and is quiet otherwise", () => {
    expect(got.patient).toMatchObject({ alerts: 1, good: 1, bad: 0, unresolved: 0, quiet: 29 });
    expect(got["largest discount"]).toMatchObject({ bad: 1, unresolved: 1 });
    expect(got["lowest ask"].alerts).toBe(3);
    expect(got["lowest ask"].regret).toBe(1_850);
    expect(got["lowest cost at home"]).toMatchObject({ alerts: 2, bad: 0 });
  });
  it("a day nothing could be read isn't a quiet day", () => {
    expect(got.patient.quiet + 10).toBe(days.filter((d) => d.read).length);
  });
});

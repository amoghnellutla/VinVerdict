/**
 * Ways a car could be recommended wrongly, guessed from reading the code and then tried (2026-12-26, the independent
 * check). A plain test: the guess was wrong, the code holds. `it.fails`: the guess was right, in code this audit may not
 * change; the test says what should happen, and passes (so `it.fails` complains) once it's fixed: then drop `.fails`.
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rows: [] as unknown[] }));
const page = vi.hoisted(() => ({ items: [] as unknown[], deep: new Map<string, unknown>() }));
vi.mock("@/lib/nhtsa/client", () => import("./nhtsa-fake"));
vi.mock("@/lib/fuel/client", () => ({ findFuelEconomy: async () => null }));
vi.mock("next/server", async (real) => ({ ...(await real<object>()), connection: async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/reports/car" }));
vi.mock("@/app/searches/board-data", () => ({ reviewActive: async () => page.items, deepAnswers: async () => page.deep, rulesOnce: async () => null }));
vi.mock("@/app/reports/kept", () => ({ keptReports: async () => ({ reports: [] }) }));
vi.mock("@/app/actions/searches", () => ({}));
vi.mock("@/lib/searches/store", async (real) => ({ ...(await real<object>()), listSearches: async () => ({ ok: true, value: [] }) }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string) => {
      if (fn === "collector_searches") return { data: [{ id: 1, name: "Camry Hybrid", make: "Toyota", model: "Camry", hybrid: true, min_year: 2018, max_year: 2024, max_price: 18_000, max_miles: 120_000, max_per_year: null, seller: "all", clean_title: true, zip: "08540", active: true }], error: null };
      if (fn === "collector_found") return { data: db.rows, error: null };
      if (fn === "collector_rules") return { data: { known: true, rules: null }, error: null };
      throw new Error(`not expected: ${fn}`);
    },
  }),
}));

import { POST } from "@/app/api/collector/route";
import CarReportPage from "@/app/reports/car/page";
import { parseListing } from "@/lib/listing/parse";
import { pageAgainstCard, pageIdentity } from "@/lib/buyer-report/page";
import { carsOf } from "@/lib/deal/cards";
import { boardView, type BoardItem } from "@/lib/searches/board-view";
import { withRules } from "@/lib/searches/deep-result";
import { decide, twinsByVin } from "@/lib/searches/eligibility";
import { allDeep, deepOk } from "@/lib/searches/fixtures/deep-ok";
import { phoneNotes } from "@/lib/searches/phone";
import { reviewFound, type Reviewed } from "@/lib/searches/review";
import { runView } from "@/lib/searches/run-view";
import { foundFrom } from "@/lib/searches/store";
import type { BuyerRules } from "@/lib/rules/rules";
import { table } from "./nhtsa-fake";
import { auto, SEARCH } from "./parity";
import { CASES, NOW, urlOf } from "./parity-cases";

const CLEAN = CASES.find((c) => c.id === "clean")!;
const SINCE = "2026-12-26T11:00:00Z";
const BEFORE = new Date("2026-12-26T10:59:00Z");
let r: Reviewed;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  const a = await auto(CLEAN);
  // Its ad says "clean title" too, so the run's own list of cars worth a look has it (the known runView gap is in parity).
  r = { ...a.r!, car: { ...a.r!.car, cleanTitle: true } };
  db.rows = a.rows;
});
afterAll(() => void vi.useRealTimers());
beforeEach(() => table.clear());
const of = (x: Reviewed, deep = deepOk(x, NOW), twins: Reviewed[] = []) => decide(x, { now: NOW, deep, twins });
const fit = (x: Reviewed) => ({ url: x.url, label: "", where: "", search: "" });
const lines = (n: ReturnType<typeof phoneNotes>) => [...n.urgent.map((u) => u.title), ...n.digest.map((d) => d.line)];

it("control: the car is a pick, and the run's phone note says a good deal", () => {
  expect(of(r).outcome).toBe("best");
  expect(lines(phoneNotes([deepOk(r, BEFORE)], runView([fit(r)], [r], undefined, allDeep(NOW)), SINCE)).join()).toMatch(/Good deal/);
});

describe("confirmed, and fixed since", () => {
  // app/api/collector/route.ts op "digest" -> digestCheck(items, reviewed): the PC sends its kept deep answers (`deep`), and
  // they're read into `answers`, but never passed on, so every true pick is dropped as "Not deep-checked yet".
  const digest = async () => {
    const body = { key: `vvc_${"a".repeat(48)}`, op: "digest", items: [{ url: urlOf(CLEAN), price: 14_200, kind: "recommend" }], deep: [deepOk(r, NOW)] };
    const res = await POST(new Request("https://vinverdict.example/api/collector", { method: "POST", body: JSON.stringify(body) }));
    return ((await res.json()) as { digest: { state: string; reason: string }[] }).digest[0];
  };
  it("the 12 PM digest keeps a car that is on Best so far", async () => expect((await digest()).state).toBe("backed"));

  // searches/eligibility.ts `odoDoubt`: only this row's own flag. The listing of the same VIN with more miles has none.
  it("one VIN, two odometer readings: neither listing of it is a pick", async () => {
    const a = await auto(CASES.find((c) => c.id === "miles-went-down")!);
    expect(a.view.picks.map((p) => p.url)).toEqual([]);
  });

  // searches/phone.ts phoneNotes: twins come from the run's own cars, not from every reviewed row (`view.held` knows better).
  it("another listing of the VIN reports accidents: no 'Good deal' note", () => {
    const twin = { ...r, id: 9, url: "https://third.example.com/x", alsoOn: [], merged: [], car: { ...r.car, dealer: "Third Dealer", history: { ...r.car.history, provider: "Carfax", accidents: 3 } } } as Reviewed;
    expect(of(r, undefined, [twin]).outcome).toBe("review");
    const view = runView([fit(r)], [r, twin], undefined, allDeep(NOW));
    expect(view.held.has(r.url)).toBe(true);
    expect(lines(phoneNotes([deepOk(r, BEFORE), deepOk(twin, BEFORE)], view, SINCE))).toEqual([]);
  });

  // searches/phone.ts, push/recheck.ts and the collector route all use withRules(d, null); the board uses his saved rules.
  it("a car that breaks his saved rule is off the phone as it's off the board", () => {
    const rules: BuyerRules = { maxAsking: 13_000, cleanTitle: true, noAccidents: true, models: [], preferColor: null };
    expect(of(r, withRules(deepOk(r, NOW), rules))).toMatchObject({ outcome: "excluded", code: "deep-skip" });
    expect(lines(phoneNotes([deepOk(r, BEFORE)], runView([fit(r)], [r], undefined, allDeep(NOW)), SINCE, rules))).toEqual([]);
  });

  // searches/deep-complete.ts: only a price rise makes a deep check out of date; aboutCar trusts the VIN alone.
  it("the listing's miles moved 10,000 since the deep check: it's out of date", () => {
    expect(of({ ...r, car: { ...r.car, miles: r.car.miles! + 10_000 } }, deepOk(r, NOW)).outcome).toBe("checking");
  });

  // deal/collect.ts cardToCar: `if (!l.price || !l.year) return null`. A page whose price needs financing has no cash price,
  // so the whole page is dropped, with the four accidents it reports; the search card saved before it keeps its silence.
  it("an opened page with a conditional price still brings its accidents", () => {
    const text = CASES.find((c) => c.id === "finance-price")!.page.join("\n");
    const t = `Vehicle history (this car):\nVehicle history data provided by AutoCheck on 12/20/2026\n4 accidents reported\nEnd of vehicle history (this car).\n${text}`;
    expect(carsOf([{ u: "https://d.example.com/1", t, p: 1 }])[0]?.history?.accidents).toBe(4);
  });

  // app/reports/car/page.tsx: `all.find(...)` takes the first search's row; the board takes the row that fits best.
  const report = async () => {
    const narrow: BoardItem = { search: { id: 2, name: "narrow" }, reviewed: [{ ...r, id: 2, searchId: 2, car: { ...r.car, miss: "price" } }], zip: null };
    const wide: BoardItem = { search: { id: 1, name: "wide" }, reviewed: [r], zip: null };
    page.items = [narrow, wide];
    page.deep = new Map([[deepOk(r, NOW).key, deepOk(r, NOW)]]);
    const board = boardView({ searches: [{ id: 1, active: true }, { id: 2, active: true }], items: [narrow, wide], deepOf: allDeep(NOW), deepRead: true, rules: null, now: NOW });
    const shell = CarReportPage({ searchParams: Promise.resolve({ u: r.url }), params: Promise.resolve({}) } as never) as ReactElement<{ children: ReactElement<{ children: ReactElement }>[] }>;
    const inner = shell.props.children[1].props.children as ReactElement<object, (p: object) => Promise<ReactElement>>;
    return { picks: board.picks.length, html: renderToStaticMarkup(await inner.type(inner.props)) };
  };
  it("(control) the board has it as a pick", async () => expect((await report()).picks).toBe(1));
  it("a car in two overlapping searches: its report says what the board says", async () => expect((await report()).html).toMatch(/Worth pursuing/));

  // buyer-report/page.ts pageIdentity: a "Recently viewed" heading at the top cuts the page before its own car.
  it("another car's page that lists this one under 'Recently viewed' above is another car's page", () => {
    const other = CASES[1].vin!;
    const text = `Harbor Motors. Recently viewed: 2020 Toyota Camry Hybrid LE $14,200 VIN ${r.vin}. Vehicle details: 2020 Toyota Camry Hybrid XSE Price $19,900 VIN ${other} 3 accidents reported`;
    // Both VINs in one unbroken line: it says it can't tell, and the page is set aside.
    expect(pageAgainstCard({ vin: r.vin, price: 14_200 }, pageIdentity(text))).toMatchObject({ unsure: expect.stringMatching(/several cars/) });
  });
});

describe("tried and wrong: the code holds", () => {
  it("a VIN in small letters on one site still meets its other listing's odometer", () => {
    const found = [r, { ...r, id: 2, url: "https://b.example.com/1", vin: r.vin!.toLowerCase(), firstSeen: "2026-11-01T00:00:00Z", car: { ...r.car, vin: r.vin!.toLowerCase(), dealer: "B", miles: 97_800 } }] as Reviewed[];
    const twins = twinsByVin([{ reviewed: found }]).get(r.vin!)!;
    expect(twins).toHaveLength(2);
  });
  it("a deep check stops counting at exactly 7 days, not a moment later, and at $1 more", () => {
    const week = 7 * 86_400_000;
    expect(of(r, deepOk(r, new Date(NOW.getTime() - week + 1))).outcome).toBe("best");
    expect(of(r, deepOk(r, new Date(NOW.getTime() - week))).code).toBe("deep-outdated");
    expect(of({ ...r, price: r.price + 1 }, deepOk(r, NOW)).code).toBe("deep-outdated");
  });
  it("a deep check about another VIN at the same address isn't this car's (page and board)", async () => {
    const { deepLookup } = await import("@/lib/searches/deep-lookup");
    expect(deepLookup([deepOk(r, NOW, { vin: CASES[1].vin })])(r)).toBeUndefined();
  });
  it("a review clock hours behind can't make an old offer fresh: the board's own clock decides", () => {
    const old = { ...r, checkedAt: "2026-12-25T13:00:00Z", lastSeen: "2026-12-25T12:00:00Z" };
    expect(decide(old, { now: NOW, deep: deepOk(old, NOW) }).code).toBe("offer-stale");
  });
  it("a 'no accidents' from 45 days ago doesn't clear, nor does its clean title (30 days)", () => {
    const old = { ...r, car: { ...r.car, history: { ...r.car.history, asOf: "2026-11-11" } } } as Reviewed;
    expect(of(old)).toMatchObject({ outcome: "checking", code: "history-stale" });
    expect(of(old).title.state).not.toMatch(/record|summary/);
  });
  it("another car's VIN is caught twice: by the review's own flag and by the listing check", async () => {
    const c = CASES.find((x) => x.id === "vin-of-another-car")!;
    table.set(c.vin!, { year: 2014, make: "Nissan", model: "Altima" });
    const bad = (await auto(c)).r!;
    expect(bad.flags.some((f) => f.level === "stop" && /decodes to a different car/.test(f.text))).toBe(true);
    expect(bad.listing!.serious.length).toBeGreaterThan(0);
  });
  it("the listing check breaking is not a pass", () => expect(of({ ...r, listing: null }).code).toBe("listing-unchecked"));
  it("the same car listed twice in one search is one pick", () => {
    const twice = [r, { ...r, id: 77, searchId: 2 }];
    const v = boardView({ searches: [{ id: 1, active: true }], items: [{ search: { id: 1, name: "a" }, reviewed: twice, zip: null }], deepOf: allDeep(NOW), deepRead: true, rules: null, now: NOW });
    expect(v.picks).toHaveLength(1);
  });
  it("a price written with cents never rounds a car under his limit", () => {
    const over = { ...db.rows[0] as Parameters<typeof foundFrom>[0], price: 18_000.4 };
    const out = reviewFound([foundFrom({ ...over, car: { ...over.car, price: 18_000.4 } })], SEARCH, { vins: {}, sightings: [], now: NOW });
    expect(out.every((x) => x.car.miss === "price")).toBe(true);
  });
});

describe("the pasted check, fixed here", () => {
  const says = (more: string) => parseListing(`2020 Toyota Camry Hybrid LE\n$14,200\n64,200 miles\n${more}`);
  it("'Total loss reported' is bad news; its denials aren't", () => {
    expect(says("Total loss reported").titleStatus).toBe("branded");
    for (const t of ["No total loss reported", "Total loss reported: No", "Total loss: No issues reported"]) expect(says(t).titleStatus).toBe("unknown");
  });
  it("a history box's zero doesn't hide the accident the seller names; other people's accidents don't count", () => {
    expect(says("No accidents reported\nMinor accident in 2022, rear bumper replaced.").accident).toBe("reported");
    expect(says("No accidents reported\nThe car was in a small accident last year").accident).toBe("reported");
    for (const t of ["No accidents reported\nI needed a new car after an accident and they were great", "No accidents reported\nNo prior accidents repaired or otherwise", "0 accidents reported\nCollision repairs and bumpers replaced at our body shop"]) expect(says(t).accident).toBe("none");
  });
});

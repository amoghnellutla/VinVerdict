/**
 * The acceptance scenarios (A01-A18) no other test proves end to end, from a page's raw words to the surfaces. The rest
 * of the table, with the test that proves each, is in the audit's report. Invented cars; NHTSA is faked; no network.
 */
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ items: [] as unknown[], deep: new Map<string, unknown>() }));
const sent = vi.hoisted(() => [] as string[]);
vi.mock("web-push", () => ({ default: { setVapidDetails: () => {}, sendNotification: async (_: unknown, body: string) => void sent.push((JSON.parse(body) as { title: string }).title) } }));
vi.mock("@/lib/nhtsa/client", () => import("./nhtsa-fake"));
vi.mock("@/lib/fuel/client", () => ({ findFuelEconomy: async () => null }));
vi.mock("next/server", async (real) => ({ ...(await real<object>()), connection: async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/reports/car" }));
vi.mock("@/app/searches/board-data", () => ({ reviewActive: async () => page.items, deepAnswers: async () => page.deep, rulesOnce: async () => null }));
vi.mock("@/app/reports/kept", () => ({ keptReports: async () => ({ reports: [] }) }));
vi.mock("@/app/actions/searches", () => ({}));
vi.mock("@/lib/searches/store", async (real) => ({ ...(await real<object>()), listSearches: async () => ({ ok: true, value: [] }) }));

import CarReportPage from "@/app/reports/car/page";
import { boardView, type BoardItem } from "@/lib/searches/board-view";
import { decide } from "@/lib/searches/eligibility";
import { allDeep, ALL_DONE, deepOk } from "@/lib/searches/fixtures/deep-ok";
import { reviewFound, type Reviewed } from "@/lib/searches/review";
import { REFERENCE } from "@/lib/searches/replay/harness";
import { foundFrom, type FoundRow } from "@/lib/searches/store";
import { vinInfo } from "@/lib/searches/vin-info";
import { notedPrices, withdrawnIds, type DueRow } from "@/lib/push/policy";
import { flushDue } from "@/lib/push/send";
import { notBacked, withdrawn } from "@/lib/searches/run-view";
import { deepLookup } from "@/lib/searches/deep-lookup";
import { table } from "./nhtsa-fake";
import { auto, SEARCH } from "./parity";
import { CASES, NOW } from "./parity-cases";

beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterAll(() => void vi.useRealTimers());
beforeEach(() => table.clear());
const the = (id: string) => CASES.find((c) => c.id === id)!;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const review = async (rows: FoundRow[], search = SEARCH) => {
  const found = rows.map(foundFrom);
  return reviewFound(found, search, { vins: await vinInfo(found.map((f) => f.vin!).filter(Boolean)), sightings: [], now: NOW, model: REFERENCE, askModel: REFERENCE });
};
const board = (reviewed: Reviewed[], search = SEARCH) => {
  const items: BoardItem[] = [{ search: { id: search.id, name: search.name }, reviewed, zip: search.zip }];
  return { items, view: boardView({ searches: [search], items, deepOf: allDeep(NOW), deepRead: true, rules: null, now: NOW }) };
};
/** The rows of several cases' pages, as the collector stores them, one search. */
const rowsOf = async (ids: string[]) => {
  const all = await Promise.all(ids.map(async (id) => (await auto(the(id))).rows.filter((x) => x.id === 1)));
  return all.flat().map((x, i) => ({ ...x, id: i + 1 }));
};

it("A01: five cars, one with no history: four picks shown, no filler, and the header's count is the rows", async () => {
  const base = await rowsOf(["clean", "marketplace-with-others-below", "marketplace-menu-above", "his-report-clean", "no-history"]);
  const { view } = board(await review(base));
  expect(view.picks).toHaveLength(4);
  expect(view.counts.best).toBe(4);
  expect(view.picks.map((p) => p.url).join()).not.toMatch(/no-history/);
});

it("A03: a clean page is a pick, and still one after the store's round trip (a reload)", async () => {
  const rows = await rowsOf(["clean"]);
  const again = JSON.parse(JSON.stringify(rows)) as FoundRow[];
  const [a, b] = [board(await review(rows)).view, board(await review(again)).view];
  expect(a.picks).toHaveLength(1);
  expect(b.picks).toEqual(a.picks);
});

it("A08: his limit lowered: judged again; an older answer arriving last can't replace a newer one", async () => {
  const rows = await rowsOf(["clean"]);
  expect(board(await review(rows, { ...SEARCH, maxPrice: 14_000 })).view.picks).toHaveLength(0);
  expect(board(await review(rows)).view.picks).toHaveLength(1);
  const [r] = await review(rows);
  const newer = deepOk(r, "2026-12-26T12:00:00Z", { decision: "skip", reasons: ["The frame is bent"], report: { call: "skip", saved: true } });
  const older = deepOk(r, "2026-12-25T12:00:00Z");
  for (const order of [[newer, older], [older, newer]]) expect(decide(r, { now: NOW, deep: deepLookup(order)(r) }).code).toBe("deep-skip");
});

it("A09: a good deal is queued, then the page shows two accidents (or his deep check runs out): nothing is sent; unchanged, it goes", async () => {
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "pub");
  vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
  const [good] = await rowsOf(["clean"]);
  const [hurt] = await rowsOf(["accidents-in-report"]);
  const url = good.url;
  const title = "Good deal: 2020 Camry Hybrid LE";
  const due: DueRow[] = [{ id: 1, kind: "urgent", title, lines: ["Price: $14,200"], url, created_at: "2026-12-26T13:00:00Z" }];
  const rpc = async (fn: string) => ({ data: fn === "collector_push_due" ? due : fn === "collector_push_unread" ? 0 : null, error: null });
  const flush = async (rows: Reviewed[], deepAt: Date) => {
    sent.length = 0;
    // The collector route's recheck (withdrawStale), over today's rows.
    const gone = withdrawn([url], rows, notedPrices(due));
    const no = notBacked([url], rows, allDeep(deepAt));
    await flushDue(rpc, "h", [{ id: "d", endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh: "p", auth: "a" }], async (d) => withdrawnIds(d, (u) => gone.get(u), (u) => no.get(u)));
    return [...sent];
  };
  // The same listing read again: the same address and VIN, now with its history section.
  const later: FoundRow = { ...good, car: { ...good.car, history: { ...hurt.car.history, vin: good.vin } } };
  const [today, now] = [await review([good]), await review([later])];
  expect(await flush(today, NOW)).toEqual([title]);
  expect(await flush(now, NOW)).toEqual([]);
  expect(await flush(today, new Date(NOW.getTime() - 7 * 86_400_000))).toEqual([]);
});

it("A15: one offer reads the same on its board row and its report page: car, price, miles, VIN, estimated total, how serious (Excel and the phone: parity)", async () => {
  for (const [id, head] of [["clean", "Worth pursuing"], ["accidents-in-report", "Hold off on traveling"]] as const) {
    const c = the(id);
    const a = await auto(c);
    page.items = a.items;
    page.deep = new Map([[deepOk(a.r!, NOW).key, deepOk(a.r!, NOW)]]);
    const shell = CarReportPage({ searchParams: Promise.resolve({ u: a.r!.url }), params: Promise.resolve({}) } as never) as ReactElement<{ children: ReactElement<{ children: ReactElement }>[] }>;
    const inner = shell.props.children[1].props.children as ReactElement<object, (p: object) => Promise<ReactElement>>;
    const html = text(renderToStaticMarkup(await inner.type(inner.props)));
    expect(html).toContain(head);
    for (const same of ["2020 Toyota Camry Hybrid LE", c.vin!, "$14,200", "64,200"]) expect(html, `${id}: ${same}`).toContain(same);
    const row = a.view.picks[0];
    if (id === "clean") {
      expect(row).toMatchObject({ name: "2020 Toyota Camry Hybrid LE", key: c.vin });
      expect(row.facts).toContain("64,200 mi");
      // The board's estimated total, to the dollar, on the report too.
      expect(row.moneyNote).toBe("est. NJ total");
      expect(html).toContain(row.money);
    } else expect(a.view.picks).toEqual([]);
  }
});

it("A18: without the required AI review or price check a car is never a pick, and it says which; a missing extra isn't held against it", async () => {
  const [r] = await review(await rowsOf(["clean"]));
  const of = (o: object) => decide(r, { now: NOW, deep: deepOk(r, NOW, o) });
  expect(of({ by: "code", done: { ...ALL_DONE, ai: false } })).toMatchObject({ outcome: "checking", code: "ai-pending" });
  expect(of({ done: { ...ALL_DONE, priced: false } })).toMatchObject({ outcome: "checking", code: "deep-incomplete", reason: expect.stringMatching(/price/i) });
  // The VIN's web search is optional: none made, and the car is still judged on the rest.
  expect(r.research).toBeNull();
  expect(of({}).outcome).toBe("best");
});

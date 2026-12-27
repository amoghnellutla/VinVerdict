import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { boardView, type BoardItem } from "@/lib/searches/board-view";
import type { DeepOf } from "@/lib/searches/deep-lookup";
import { allDeep } from "@/lib/searches/fixtures/deep-ok";
import { obs } from "@/lib/searches/replay/fixtures";
import { apply, arrival, at, base, fakeDecode, REFERENCE, SEARCHES, synthVin, type Obs } from "@/lib/searches/replay/harness";
import { reviewFound, type Reviewed } from "@/lib/searches/review";
import { badNewsAt, BOARD_UNREAD, heldAt, standingAt, standingsFor, type Board } from "@/lib/searches/standing";
import { standingWorkbook } from "@/lib/searches/standing-workbook";
import { foundFrom } from "@/lib/searches/store";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
const { SearchResults, SinceLastLook } = await import("./SearchResults");
const { DeepAnswer } = await import("./DeepAnswer");

const NOW = new Date(at("09:00"));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** Every way the page once praised a car: a deal label, a saving, a pick, a pass mark, or green. */
const PRAISE = /great (deal|price)|good (deal|price|car)|fair price|top pick|closest to|bargain|under (a )?typical|nothing serious|best value|\bGood:|✓|(text|bg)-good|color-good/i;

const car = (serial: number, trim: string, price: number, o: Partial<Obs> = {}) => base({ id: `T${serial}`, price, observed: at("08:30"), ...o, car: { vin: synthVin(serial), trim, ...o.car } });
const ALPHA = car(101, "Alpha", 13_900);
/** Everything a pick needs but one thing. */
const LACKING: [string, Obs, RegExp][] = [
  ["accident history", car(103, "Charlie", 13_900, { car: { history: undefined, accident: null } }), /Waiting on a check: .*(accident|history)/i],
  ["the deep check", car(106, "Foxtrot", 13_900), /Waiting on a check: Not deep-checked yet/],
  ["a title on record", car(107, "Golf", 13_900, { source: "cargurus.com", url: "https://www.cargurus.com/details/900000107", car: { cleanTitle: true, history: { accidents: 0, provider: "AutoCheck", asOf: "2026-12-10", channel: "history-section" } } }), /Waiting on a check: Clean title reported by the listing, not on record/],
];
/** Dearer cars, so the others have a price to be under, and the chart has enough dots. */
const FILL = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => car(110 + n, `Fill${n}`, 14_400 + n * 50, { car: { history: undefined, accident: null } }));

function setUp(cars: Obs[], change: (r: Reviewed) => Reviewed = (r) => r) {
  const st = apply(arrival(cars.map(obs)));
  const found = [...st.rows.get(1)!.values()].map(foundFrom);
  const vins = fakeDecode(found.map((f) => f.vin ?? f.car.vin).filter((v): v is string => !!v));
  const review = () => reviewFound(found, SEARCHES.A, { vins, sightings: [], now: NOW, lastDealerRun: null, model: REFERENCE, askModel: REFERENCE, research: {} });
  const items: BoardItem[] = [{ search: { id: 1, name: "A" }, reviewed: review(), zip: "08540" }];
  const all = allDeep(NOW);
  const deepOf: DeepOf = (r) => (r.car.trim === "Foxtrot" ? undefined : all(r));
  const board: Board = { items, deepOf, now: NOW, rules: null, view: boardView({ searches: [SEARCHES.A], items, deepOf, deepRead: true, rules: null, now: NOW }) };
  // The page reviews the same rows itself and runs its own free check on them.
  const rows = review().map((r) => change({ ...r, check: { level: "ok", text: "The VIN matches NHTSA's record and the listing shows nothing serious; 2 recalls for the 2020 model year", recalls: 2 } }));
  return { board, rows, search: { ...SEARCHES.A, active: true }, standing: standingsFor({ board, search: { ...SEARCHES.A, active: true }, rows }) };
}
const draw = (p: ReturnType<typeof setUp>) => renderToStaticMarkup(<SearchResults search={{ ...p.search, zip: "08540" }} reviewed={p.rows} standing={p.standing} />);
/** One car's card in the plain list. */
const cardOf = (html: string, trim: string) => html.split('<li class="card').slice(1).find((c) => c.includes(trim))!;
const sheets = (p: ReturnType<typeof setUp>) => standingWorkbook({ searchName: "A", site: "https://v.example", state: "New Jersey", when: NOW, standing: p.standing, rows: p.rows.map((r) => ({ ...r, otd: null, distance: null })) });
const rowOf = (p: ReturnType<typeof setUp>, trim: string) => JSON.stringify(sheets(p).slice(1).flatMap((s) => s.rows).find((r) => JSON.stringify(r).includes(trim)));

describe("a search's page praises only a car on Best so far", () => {
  it("control: the eligible car is a top pick, with its label, saving, dated history and green, on the page and in Excel", () => {
    const p = setUp([ALPHA, ...FILL]);
    const html = draw(p);
    const alpha = p.rows.find((r) => r.car.trim === "Alpha")!;
    expect(p.standing[alpha.id]).toMatchObject({ best: true, rank: 0 });
    expect(text(html)).toContain("Top picks");
    expect(text(html)).toContain("No accidents reported by Carfax");
    expect(cardOf(html, "Alpha")).toMatch(/Good deal|Great deal/);
    expect(text(cardOf(html, "Alpha"))).toMatch(/About \$[\d,]+ under typical/);
    expect(cardOf(html, "Alpha")).not.toContain("Why cars were held");
    expect(html).toContain("1 on Best so far.");
    expect(html).toContain("color-good");
    expect(JSON.stringify(sheets(p)[0])).toContain("On Best so far (1)");
    expect(rowOf(p, "Alpha")).toMatch(/Good deal|Great deal/);
  });

  for (const [what, lacking, reason] of LACKING)
    it(`everything good except ${what}: no praise anywhere on the page or in Excel, and why`, () => {
      const p = setUp([lacking, ...FILL]);
      const trim = lacking.car!.trim!;
      const row = p.rows.find((r) => r.car.trim === trim)!;
      // Its price alone would have earned a label.
      expect(["great", "good"]).toContain(row.tier);
      const html = draw(p);
      expect(html).toContain("<svg");
      expect(html.match(PRAISE)?.[0]).toBeUndefined();
      expect(text(cardOf(html, trim))).toMatch(reason);
      expect(cardOf(html, trim)).toContain('href="/searches/held"');
      expect(text(html)).toContain("None of these cars is on Best so far");
      // Every cell but the tabs' column names ("Under typical" stays a column, empty here).
      const [first, ...tabs] = sheets(p);
      expect(JSON.stringify([first.rows, tabs.map((t) => t.rows.slice(1))]).match(PRAISE)?.[0]).toBeUndefined();
      expect(JSON.stringify(sheets(p))).toContain("No car in this download is on Best so far");
      expect(rowOf(p, trim)).toContain("Waiting on a check");
      const since = renderToStaticMarkup(<SinceLastLook reviewed={p.rows} since="2026-12-01T00:00:00Z" otd={() => null} options={() => null} isBest={(r) => p.standing[r.id].best} />);
      expect(since.match(PRAISE)?.[0]).toBeUndefined();
    });

  it("beside a pick, a held car's own card and row still get none", () => {
    const p = setUp([ALPHA, ...LACKING.map(([, c]) => c), ...FILL]);
    const html = draw(p);
    for (const [, c] of LACKING) {
      expect(cardOf(html, c.car!.trim!).match(PRAISE)?.[0]).toBeUndefined();
      expect(rowOf(p, c.car!.trim!)).not.toMatch(PRAISE);
    }
    const top = html.slice(html.indexOf("Top picks"), html.indexOf("Where from"));
    expect(top).toContain("Alpha");
    expect(top).not.toMatch(/Charlie|Foxtrot|Golf/);
  });

  it("the seller's clean title is said as the seller's, never as a good sign", () => {
    const p = setUp([LACKING[2][1], ...FILL]);
    expect(text(cardOf(draw(p), "Golf"))).toContain("Noted: Clean title reported by the listing, not on record");
    expect(draw(p)).not.toContain("Clean title stated");
    expect(rowOf(p, "Golf")).not.toContain("Clean (");
  });

  it("what only this page read can take praise away, and never give it", () => {
    const worse = setUp([ALPHA, ...FILL], (r) => (r.car.trim === "Alpha" ? { ...r, stop: true, flags: [...r.flags, { level: "stop", text: "A salvage auction record for its VIN" }] } : r));
    const alpha = worse.rows.find((r) => r.car.trim === "Alpha")!;
    expect(worse.standing[alpha.id]).toMatchObject({ best: false, status: "Excluded", reason: "A salvage auction record for its VIN" });
    expect(draw(worse).match(PRAISE)?.[0]).toBeUndefined();
    const better = setUp([LACKING[0][1], ...FILL], (r) => ({ ...r, car: { ...r.car, accident: "none", history: ALPHA.car!.history } }));
    expect(Object.values(better.standing).some((s) => s.best)).toBe(false);
  });

  it("a board that couldn't be read, or doesn't cover the search, clears nothing", () => {
    const p = setUp([ALPHA, ...FILL]);
    const unread = standingsFor({ board: null, search: p.search, rows: p.rows });
    expect(new Set(Object.values(unread).map((s) => s.reason))).toEqual(new Set([BOARD_UNREAD]));
    expect(draw({ ...p, standing: unread }).match(PRAISE)?.[0]).toBeUndefined();
    const empty: Board = { ...p.board, items: [], view: boardView({ searches: [], items: [], deepOf: p.board.deepOf, deepRead: true, rules: null, now: NOW }) };
    const paused = standingsFor({ board: empty, search: { ...p.search, active: false }, rows: p.rows });
    expect(Object.values(paused).some((s) => s.best)).toBe(false);
    expect(paused[p.rows.find((r) => r.car.trim === "Alpha")!.id].reason).toContain("paused");
  });

  it("a car known only by its address gets the board's decision, or none", () => {
    const { board } = setUp([ALPHA, LACKING[1][1], ...FILL]);
    const url = (trim: string) => board.items[0].reviewed.find((r) => r.car.trim === trim)!.url;
    expect(standingAt(board, url("Alpha"))?.best).toBe(true);
    expect(heldAt(board, url("Alpha"))).toBeNull();
    expect(heldAt(board, url("Foxtrot"))).toBe("Not deep-checked yet");
    expect(heldAt(board, "https://example.com/none")).toContain("no longer among");
    expect(heldAt(null, url("Alpha"))).toBe(BOARD_UNREAD);
  });

  it("a 'To check' note is overtaken only by bad news the board knows, not by a check still missing or an unread board", () => {
    const hurt = car(109, "Hotel", 13_900, { car: { history: { accidents: 4, provider: "AutoCheck", asOf: "2026-12-10", channel: "history-section" } } });
    const { board } = setUp([ALPHA, LACKING[0][1], hurt, ...FILL]);
    const url = (trim: string) => board.items[0].reviewed.find((r) => r.car.trim === trim)!.url;
    expect(badNewsAt(board, url("Hotel"))).toMatch(/4 accidents/);
    for (const u of [url("Alpha"), url("Charlie"), "https://example.com/none"]) expect(badNewsAt(board, u), u).toBeNull();
    expect(badNewsAt(null, url("Hotel"))).toBeNull();
  });

  it("a held car's favorable deep check is that check's answer, not the verdict", () => {
    const { board } = setUp([ALPHA, ...FILL]);
    const r = board.items[0].reviewed.find((x) => x.car.trim === "Alpha")!;
    const d = { ...board.deepOf(r)!, decision: "strong" as const, headline: "Strong candidate: priced well.", money: { low: 1, high: 2, likely: 2, label: "Great deal", open: null, walkAway: null, basis: "b", confidence: "low" as const } };
    const held = renderToStaticMarkup(<DeepAnswer d={d} asking={d.price} held="4 accidents reported" />);
    expect(text(held)).toContain("Not on Best so far 4 accidents reported. The deep check on its own said “Strong candidate”.");
    expect(held).not.toMatch(/text-good|great deal|priced well/i);
    expect(renderToStaticMarkup(<DeepAnswer d={d} asking={d.price} />)).toContain("text-good");
  });
});

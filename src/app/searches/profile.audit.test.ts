/** Whose rules decide the board and a car's report: each account's own searches, and nobody else's. Faked at the modules; no network. */
import { beforeEach, expect, it, vi } from "vitest";
import { cars } from "@/lib/profile/fixture";
import { NATIONWIDE_SEDAN, profileSearchInput } from "@/lib/profile/policy";
import { rowFor } from "@/lib/profile/view";
import type { SavedSearch } from "@/lib/searches/match";

const st = vi.hoisted(() => ({ items: [] as unknown[], runs: [] as unknown[], ok: null as unknown, asked: 0 }));
vi.mock("@/lib/supabase/server", () => ({ createSupabase: async () => ({ auth: { getUser: async () => { st.asked++; return st.ok === "down" ? { data: { user: null }, error: { message: "x" } } : { data: { user: { user_metadata: { vv_rules: { guardOk: st.ok } } } }, error: null }; } } }) }));
vi.mock("@/lib/market/store", () => ({ marketCounts: async () => ({ ok: true, value: [] }) }));
vi.mock("@/lib/searches/pick-check", () => ({ checkPicks: async () => new Map() }));
// Like the real one: only the searches it's handed.
vi.mock("./board-data", () => ({ runsOnce: async () => ({ ok: true, value: st.runs }), reviewActive: async (s: { id: number }[]) => (st.items as { search: { id: number } }[]).filter((i) => s.some((x) => x.id === i.search.id)), deepAnswers: async () => new Map(), rulesOnce: async () => null }));
const { loadBoard, loadProfile } = await import("./load");

const marker = (id: number, active = true) => ({ ...profileSearchInput("08540"), id, active, createdAt: "2026-12-17T00:00:00Z" }) as unknown as SavedSearch;
const plain = (id: number) => ({ ...marker(id), make: "Toyota", model: "Camry", name: "Camry" }) as unknown as SavedSearch;
const r = cars([{ serial: 801, trim: "Alpha" }]).decided[0].r;
const vin = r.car.vin!;

beforeEach(() => { st.items = [{ search: { id: 1, name: "Nationwide" }, reviewed: [r], zip: "08540" }]; st.runs = []; });

it("one account's marker never turns the rules on, or shows a car, for another", async () => {
  const a = await loadProfile([marker(1)]);
  expect(a?.input.policy).toBe(NATIONWIDE_SEDAN);
  expect(rowFor(a!.input, (x) => x.car.vin === vin)?.row.report).toBe(`/reports/car?vin=${vin}`);
  expect(await loadProfile([plain(2)])).toBeNull();
  const b = await loadProfile([marker(3)]);
  expect(rowFor(b!.input, (x) => x.car.vin === vin)).toBeNull();
  expect(b!.board.total).toBe(0);
});
it("paused, or never made, the old board is what's read", async () => {
  expect(await loadProfile([marker(1, false)])).toBeNull();
  expect(await loadProfile([])).toBeNull();
  expect((await loadBoard([plain(1)])).policy).toBeNull();
});
it("with no part wired up nothing is recommended, and the page says why", async () => {
  const p = await loadProfile([marker(1)], {});
  expect([p!.board.best, p!.board.others.length, p!.board.counts.best]).toEqual([null, 0, 0]);
  expect(p!.board.empty).toBeTruthy();
});
it("a part that throws on a car costs that car its facts, not the page", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const p = await loadProfile([marker(1)], { money: () => { throw new Error("boom"); }, sources: () => { throw new Error("boom"); } });
  expect(p!.board.total).toBe(1);
  expect(p!.board.sources).toEqual([]);
});
it("a search that read no page, and a round of deep checks, aren't the last search", async () => {
  const run = (hour: number, kind: string | undefined, pages: { read: number; error: string | null }[]) => ({ ranAt: `2026-12-27T0${hour}:00:00Z`, report: { fits: [], pages, ...(kind ? { kind } : {}) } });
  st.runs = [run(9, "work", [{ read: 3, error: null }]), run(7, undefined, [{ read: 0, error: "blocked" }]), run(1, undefined, [{ read: 24, error: null }, { read: 0, error: "timeout" }])];
  const p = await loadProfile([marker(1)]);
  expect(p!.input.scan).toEqual({ at: "2026-12-27T01:00:00Z", pages: 2, failed: 1 });
});
it("a pause in the newest stored report that speaks of one holds the board until he lets this very pause go on", async () => {
  const guard = { id: "a".repeat(16), at: "2026-12-27T08:00:00Z", release: "r1", trips: [{ id: "b".repeat(16), trigger: "false-best", text: "2016 Toyota Corolla: a title problem is on record", live: true }] };
  const report = (o: object) => ({ ranAt: "2026-12-27T09:00:00Z", report: { fits: [], pages: [], ...o } });
  const pause = async () => (await loadProfile([marker(1)]))!.board.pause;
  st.asked = 0;
  st.ok = null;
  expect(await pause()).toBeNull();
  expect(st.asked).toBe(0);
  // The newest report says nothing about it: the one before does.
  st.runs = [report({}), report({ guard })];
  expect(await pause()).toMatchObject({ id: guard.id, words: expect.stringMatching(/^Paused: a car was recommended/), found: [guard.trips[0].text] });
  expect((await loadBoard([marker(1)])).policy!.paused).toMatch(/^Paused/);
  for (const ok of ["down", { id: "c".repeat(16), at: "2026-12-27T09:00:00Z" }, { id: guard.id, at: "2026-12-27T07:00:00Z" }]) { st.ok = ok; expect(await pause(), JSON.stringify(ok)).not.toBeNull(); }
  st.ok = { id: guard.id, at: "2026-12-27T09:00:00Z" };
  expect(await pause()).toBeNull();
  // A clean one after it.
  st.ok = null;
  st.runs = [report({ guard: null }), report({ guard })];
  expect(await pause()).toBeNull();
  // Without the profile nothing is read or held.
  st.runs = [report({ guard })];
  st.asked = 0;
  expect((await loadBoard([plain(1)])).policy).toBeNull();
  expect(st.asked).toBe(0);
});

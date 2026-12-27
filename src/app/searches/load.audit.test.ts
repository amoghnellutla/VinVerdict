/** Which run the Auto search page calls the last search. Everything it reads is faked at its module; no network. */
import { expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ runs: [] as { ranAt: string; report: object }[] }));
vi.mock("@/lib/market/store", () => ({ marketCounts: async () => ({ ok: true, value: [] }) }));
vi.mock("@/lib/searches/pick-check", () => ({ checkPicks: async () => new Map() }));
vi.mock("./board-data", () => ({ runsOnce: async () => ({ ok: true, value: st.runs }), reviewActive: async () => [], deepAnswers: async () => new Map(), rulesOnce: async () => null }));
const { loadLastRun } = await import("./load");
const run = (hour: number, kind?: string) => ({ ranAt: `2026-12-27T0${hour}:00:00Z`, report: { fits: [], ...(kind ? { kind } : {}) } });

it("deep checks made between runs never pass for a search", async () => {
  st.runs = [run(5, "work"), run(4, "work")];
  expect((await loadLastRun([])).state).toBe("none");
  st.runs = [run(5, "work"), run(3), run(1)];
  expect(await loadLastRun([])).toMatchObject({ state: "ok", last: { ranAt: run(3).ranAt }, earlier: [{ ranAt: run(1).ranAt }] });
});

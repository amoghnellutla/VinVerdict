import { beforeEach, describe, expect, it, vi } from "vitest";

const owner = vi.fn();
const allowance = vi.fn();
const ai = vi.fn();
const board = vi.fn();
vi.mock("@/lib/plan/entitlements", () => ({ ownerAccount: owner }));
vi.mock("@/lib/guest/allowance", () => ({ takeGuestAllowance: allowance }));
vi.mock("@/lib/ai/client", () => ({ aiJson: ai }));
vi.mock("@/lib/searches/store", () => ({ listSearches: async () => ({ ok: true, value: [] }) }));
vi.mock("@/app/searches/load", () => ({ loadBoard: board }));
vi.mock("@/lib/assistant/cars-from", () => ({ askedCars: () => POOL }));
const { askCarsAction } = await import("./ask-cars");
import type { AskedCar } from "@/lib/assistant/cars";

const POOL = [{
  key: "A", vin: "A", name: "2016 Toyota Camry Hybrid LE", year: 2016, model: "Camry Hybrid", trim: "LE", color: "Black", city: "Trenton", state: "NJ", cities: ["Trenton"], states: ["NJ"], away: 30, price: 11_000, cost: 11_000, money: "$11,000", miles: 90_000,
  facts: [], under: 0.02, section: "investigating", group: null, first: false, rank: 0, high: false, holds: ["Title not confirmed"], title: "unknown", accidents: "unknown", oneOwner: false, stale: false, heavy: false, private: false, found: "2026-12-31T00:00:00Z", next: "Ask", free: null, url: "https://example.com/a", site: "Example", report: "/r",
} satisfies AskedCar];

let id = 0;
beforeEach(() => {
  vi.clearAllMocks();
  owner.mockResolvedValue({ id: `o${id++}`, plan: "owner" });
  allowance.mockResolvedValue("ok");
  board.mockResolvedValue({ items: [], now: new Date("2026-12-31T12:00:00Z"), view: { groups: { every: [] } } });
});

describe("askCarsAction", () => {
  it("answers only the owner: nothing is read for anyone else", async () => {
    owner.mockResolvedValue(null);
    expect(await askCarsAction({ question: "cheapest camry" })).toMatchObject({ status: "error", message: expect.stringContaining("log in") });
    expect(board).not.toHaveBeenCalled();
    expect(ai).not.toHaveBeenCalled();
  });

  it("a question code can read never reaches the AI", async () => {
    expect(await askCarsAction({ question: "cheapest camry" })).toMatchObject({ status: "ok", unread: [], answer: { rows: [{ key: "A" }] } });
    expect(ai).not.toHaveBeenCalled();
    expect(allowance).not.toHaveBeenCalled();
  });

  it("the AI only fills in what code left: what code read stays", async () => {
    ai.mockImplementation(async (r) => ({ ok: true, data: r.validate({ kind: "list", sort: "miles", maxPrice: 9_000, used: ["cheapest"], unread: ["roomy"] }) }));
    ai.mockImplementation(async (r) => ({ ok: true, data: r.validate({ kind: "list", models: ["Camry Hybrid"], used: ["camry", "a"], unread: [] }) }));
    expect(await askCarsAction({ question: "a camry with leather" })).toMatchObject({ unread: ["leather"] });
    ai.mockImplementation(async (r) => ({ ok: true, data: r.validate({ kind: "list", sort: "miles", maxPrice: 9_000, used: ["cheapest"], unread: ["roomy"] }) }));
    const r = await askCarsAction({ question: "cheapest roomy camry" });
    expect(r).toMatchObject({ status: "ok", unread: ["roomy"], query: { models: ["Camry Hybrid"], sort: "price", maxPrice: null } });
  });

  it("no AI, or its share for today used: code's answer, with what it left out said", async () => {
    ai.mockResolvedValue({ ok: false, reason: "busy" });
    expect(await askCarsAction({ question: "cheapest roomy camry" })).toMatchObject({ status: "ok", unread: ["roomy"] });
    allowance.mockResolvedValue("visitor");
    ai.mockClear();
    expect(await askCarsAction({ question: "which has the best warranty" })).toMatchObject({ status: "error", message: expect.stringContaining("isn't something VinVerdict can look up") });
    expect(ai).not.toHaveBeenCalled();
  });

  it("money before a visit is warned about first, and 'used' never hides a word", async () => {
    ai.mockResolvedValue({ ok: false, reason: "busy" });
    for (const question of ["ok to send a deposit on the cheapest camry", "should i zelle him", "can i put $500 down on the cheapest camry", "seller wants a card number"]) expect(await askCarsAction({ question })).toMatchObject({ status: "ok", answer: { text: expect.stringMatching(/^Don't pay anything before/) } });
    ai.mockImplementation(async (r) => ({ ok: true, data: r.validate({ kind: "list", models: ["Camry Hybrid"], used: ["camry with leather"], unread: [] }) }));
    expect(await askCarsAction({ question: "camry with leather" })).toMatchObject({ unread: ["leather"] });
    ai.mockImplementation(async (r) => ({ ok: true, data: r.validate({ kind: "list", sort: "miles", used: ["camry"], unread: [] }) }));
    expect(await askCarsAction({ question: "camry with leather" })).toMatchObject({ unread: ["leather"], query: { sort: "miles" } });
  });

  it("phone numbers are taken out, a bad question is refused, and a board that can't be read is said", async () => {
    ai.mockResolvedValue({ ok: false, reason: "busy" });
    await askCarsAction({ question: "who has (321) 555-0147 as a number" });
    expect(JSON.stringify(ai.mock.calls)).not.toContain("555-0147");
    for (const question of [undefined, 4, " a ", { x: 1 }]) expect(await askCarsAction({ question })).toMatchObject({ status: "error" });
    board.mockRejectedValue(new Error("down"));
    expect(await askCarsAction({ question: "cheapest camry" })).toMatchObject({ status: "error", message: expect.stringContaining("Couldn't read your cars") });
  });
});

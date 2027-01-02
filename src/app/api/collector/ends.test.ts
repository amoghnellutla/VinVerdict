/**
 * Every listing the collector sends gets one code back (lib/searches/ends), through the collector's own route: for a saved
 * search, the nationwide one, the market sampler and the run's report. Extra fields only. No network, no real database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ marker: true, rows: [] as unknown[], fail: false, runs: [] as unknown[] }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const row = (id: number, make: string, model: string) => ({ id, name: model, make, model, hybrid: null, min_year: 2012, max_year: 2025, max_price: id === 1 ? 15_000 : null, seller: "all", clean_title: false, zip: "08540", active: true });
      if (fn === "collector_searches") return { data: [row(1, "Toyota", "Camry"), ...(st.marker ? [row(9, "Any", "Nationwide sedan")] : [])], error: null };
      if (fn === "collector_found") return { data: st.rows.filter((r) => (r as { search_id: number }).search_id === args.p_search), error: null };
      if (fn === "collector_found_urls") return { data: (st.rows as { url: string }[]).filter((r) => (args.p_urls as string[]).includes(r.url)), error: null };
      if (fn === "collector_add") return st.fail ? { data: null, error: { code: "57014" } } : { data: (args.p_rows as unknown[]).length, error: null };
      if (fn === "collector_add_market") return { data: 1, error: null };
      if (fn === "collector_rules") return { data: { known: true, rules: null }, error: null };
      if (fn === "collector_add_run") { st.runs.push(args.p_report); return { data: null, error: null }; }
      return { data: null, error: { code: "PGRST202", message: "not here" } };
    },
  }),
}));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async () => ({}) }));
vi.mock("@/lib/deal/client", () => ({ FEED_ON: false, fetchSavedSearch: async () => { throw new Error("a metered call"); }, dealerFees: async () => ({}), dealerFeeFor: () => null }));

const { POST } = await import("./route");
const ask = async (o: object) => {
  const r = await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: `vvc_${"b".repeat(48)}`, ...o }) }));
  return { status: r.status, ...(await r.json()) };
};
const u = (n: number) => `https://www.cars.com/vehicledetail/${n}/`;
const card = (n: number, title: string, price = 9_000 + n) => ({ u: u(n), t: `${title}\n$${price.toLocaleString("en-US")}\n${(60_000 + n * 11).toLocaleString("en-US")} mi` });
const stored = (n: number, search = 1, miles: number | null = 60_000 + n * 1_000) => ({
  id: n + 100, search_id: search, url: u(n), source: "cars.com", price: 9_000 + n * 100, vin: null, prices: [], first_seen: new Date().toISOString(), last_seen: new Date().toISOString(), track: null,
  car: { year: 2016, make: "Toyota", model: "Camry", trim: "LE", miles, price: 9_000 + n * 100, url: u(n), vin: null, hybrid: false, seller: "dealer" },
});
beforeEach(() => Object.assign(st, { marker: true, rows: [], fail: false, runs: [] }));

describe("a saved search's page", () => {
  const items = [card(1, "2016 Toyota Camry LE"), card(2, "2016 Toyota Camry SE"), card(3, "2016 Toyota Camry LE", 16_000), card(4, "2016 Toyota Camry LE", 24_000), card(5, "2009 Toyota Camry LE"), { u: u(6), t: "2016 Toyota Camry LE\nCall for price" }, { u: "not a link", t: "x" }, card(2, "2016 Toyota Camry SE")];
  it("says what became of each one, in the order sent, and keeps its old fields", async () => {
    st.rows = [stored(1)];
    const r = await ask({ op: "add", search: 1, items });
    expect(r.ends).toEqual(["known", "new", "near:price", "out:price", "out:year", "unread", "unread", "same"]);
    // `matched` as before: a near miss and the same card twice are in it, so it's more than the offers that fit.
    expect(r).toMatchObject({ read: 8, matched: 4 });
    expect(r.kept).toContain(u(1));
  });
  it("a save that failed has no codes: the PC counts those as not saved", async () => {
    st.fail = true;
    const r = await ask({ op: "add", search: 1, items });
    expect(r.status).toBe(503);
    expect(r).not.toHaveProperty("ends");
  });
  it("past what one request is read for, says so", async () => {
    const many = Array.from({ length: 421 }, (_, k) => card(k + 1, "2009 Toyota Camry LE"));
    expect((await ask({ op: "add", search: 1, items: many })).ends.at(-1)).toBe("cap");
  });
});

describe("the nationwide search's page", () => {
  it("tells apart new, known, no room, ruled out and not readable", async () => {
    st.rows = [{ ...stored(1, 9) }];
    const items = [card(1, "2016 Toyota Camry Hybrid LE"), card(2, "2016 Honda Civic LX", 8_000), card(3, "2016 Honda Civic LX", 9_500), card(4, "2009 Toyota Corolla LE"), { u: u(5), t: "Call us" }];
    const r = await ask({ op: "add", search: 9, room: 1, items });
    expect(r.ends).toEqual(["known", "new", "room", "out:year", "unread"]);
    expect(r).toMatchObject({ over: 1, out: { year: 1 } });
  });
});

it("the market sampler says which it kept", async () => {
  const r = await ask({ op: "market", items: [card(1, "2016 Toyota Camry Hybrid LE"), card(2, "2016 Honda Civic LX"), { u: u(3), t: "" }] });
  expect(r.ends).toEqual(["saved", "out:other-model", "unread"]);
});

it("says whether the nationwide search is on, also to a collector too old to be given it", async () => {
  expect(await ask({ op: "searches" })).toMatchObject({ nationwide: "on", searches: [{ id: 1 }] });
  st.marker = false;
  expect(await ask({ op: "searches", profile: 1 })).toMatchObject({ nationwide: "off", searches: [{ id: 1 }] });
});

it("a run's report: each listing compared, or why not, and what each search covered is kept with the run", async () => {
  st.marker = false;
  st.rows = [...Array.from({ length: 8 }, (_, k) => stored(k + 1)), stored(20, 1, null)];
  const lanes = { rev: 1, run: "2027-01-01_1900", slot: "2027-01-02T00Z", nationwide: "off", lanes: [{ lane: "camry", state: "partial", sent: 9 }] };
  const r = await ask({ op: "run", report: { pages: [{ search: "Camry", searchId: 1, where: "Web truecar", read: 9, fit: 9, new: 0 }], fits: [1, 20, 99].map((n) => ({ url: u(n), label: "x", where: "Web", search: "Camry" })), deals: 0, lanes } });
  expect(r.fitEnds).toEqual(["compared", expect.stringMatching(/^(compared|unavailable:no-miles)$/), "failed:not-read"]);
  expect(r.onBoard).toEqual([]);
  expect(st.runs[0]).toMatchObject({ lanes: { slot: "2027-01-02T00Z", nationwide: "off", lanes: [{ lane: "camry", state: "partial", sent: 9, fit: null }] } });
});

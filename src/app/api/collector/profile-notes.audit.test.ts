/**
 * What the PC's run hears and sends while the nationwide rules are on, and that with them off every answer is the one it
 * was. The database is played in memory; no network, nothing sent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { profileSearchInput } from "@/lib/profile/policy";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import type { Reviewed } from "@/lib/searches/review";
import { vinCheckDigit } from "@/lib/vin";

const st = vi.hoisted(() => ({ marker: true, table: true, devices: [] as unknown[], due: [] as unknown[], done: [] as number[], calls: [] as string[], rules: {} as object, worth: [] as unknown[], rows: [] as { id: number; search_id: number }[], twins: [] as unknown[] | null, search: {} as Record<string, unknown> }));
vi.mock("web-push", () => ({ default: { setVapidDetails: () => {}, sendNotification: async () => { st.calls.push("SENT"); } } }));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2016, make: "TOYOTA", model: "Camry" }])) }));
vi.mock("@/lib/profile/worth", async (real) => { const m = await real<typeof import("@/lib/profile/worth")>(); return { withWorth: (rows: Reviewed[], o: Parameters<typeof m.withWorth>[1]) => { st.worth.push(o.prefs); return m.withWorth(rows, { ...o, fuelPrice: 3 }); } }; });
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string, args: { p_after?: number; p_search?: number; p_sent?: number[] }) => {
      st.calls.push(fn);
      const ok = (data: unknown) => ({ data, error: null });
      const camry = { id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, min_year: 2013, max_year: 2017, max_price: 14_500, seller: "all", clean_title: false, zip: "08540", active: true };
      if (fn === "collector_searches") return ok(st.marker ? [st.search, camry] : [camry]);
      if (fn === "collector_found" || fn === "collector_found_page") return ok(st.rows.filter((r) => r.search_id === args.p_search && r.id > (args.p_after ?? 0)));
      if (fn === "collector_rules") return ok(st.rules);
      if (fn === "collector_found_twins") return st.twins ? ok(st.twins) : { data: null, error: { code: "PGRST202" } };
      if (fn === "collector_add_run") return ok(1);
      if (fn === "collector_push_devices") return ok(st.devices);
      if (fn === "collector_push_due") return ok(st.due.filter((d) => !st.done.includes((d as { id: number }).id)));
      if (fn === "collector_push_unread") return ok(0);
      if (fn === "collector_push_done") { st.done.push(...(args.p_sent ?? [])); return ok(null); }
      if (fn === "collector_push_add") return ok(0);
      if (fn.startsWith("collector_outbox")) return st.table ? ok(fn === "collector_outbox_told" ? [] : fn === "collector_outbox_mark" ? true : 0) : { data: null, error: { code: "PGRST202" } };
      return { data: null, error: { code: "PGRST202", message: "not here" } };
    },
  }),
}));
process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "p";
process.env.VAPID_PRIVATE_KEY = "k";
const { POST } = await import("./route");

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const vin = (i: number) => { const v = `4T1BD1FK0GU${100_000 + i}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const row = (i: number, price: number, car: object = {}) => {
  const url = `https://dealer${i}.example.com/used/${i}`, v = vin(i);
  return { id: i, search_id: 1, url, source: "autotempest", vin: v, price, prices: [{ p: price, at: ago(1) }], first_seen: ago(0.2), last_seen: ago(0.1), track: null, car: { id: `c${i}`, source: "you", vin: v, year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price, miles: 90_000 + i * 137, feesIncluded: null, color: null, dealer: `Dealer ${i}`, city: "Newark", state: "NJ", lat: null, lng: null, url, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: 1, seller: "dealer", ...car } };
};
/** A car the old rules call a pick: fees in, a dated clean history, a finished deep check. */
const GOOD = row(1, 12_100, { feesIncluded: true, cleanTitle: true, history: { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: ago(5 * 24).slice(0, 10), channel: "history-section", vin: vin(1) } });
const DEEP = deepOk({ ...GOOD, alsoOn: [] } as unknown as Reviewed, new Date(ago(2)));
const URL1 = "https://dealer1.example.com/used/1";
const ask = async (o: object) => (await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: `vvc_${"a".repeat(48)}`, deep: [], since: ago(1), ...o }) }))).json();
const runOp = () => ask({ op: "run", report: { pages: [{ search: "Camry", where: "cars.com", read: 3, fit: 1 }], fits: [{ url: URL1, label: "Camry", where: "cars.com", search: "Camry" }], deep: [DEEP] } });
const note = (id: number, title: string, kind = "urgent") => ({ id, kind, title, lines: [], url: URL1, created_at: ago(0.1) });

beforeEach(() => {
  const p = profileSearchInput("08540");
  st.search = { id: 9, name: p.name, make: p.make, model: p.model, hybrid: p.hybrid, min_year: p.minYear, max_year: p.maxYear, max_price: p.maxPrice, max_miles: p.maxMiles, max_per_year: p.maxPerYear, seller: p.seller, clean_title: p.cleanTitle, zip: "08540", active: true };
  Object.assign(st, { twins: [], marker: true, table: true, devices: [{ id: "d", endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "p", auth: "a", tz: "America/New_York" }], due: [], done: [], calls: [], rules: { known: true, rules: null, patient: null }, worth: [], rows: [...Array.from({ length: 30 }, (_, k) => row(k + 10, 13_400 + (k % 7) * 120)), GOOD] });
});

describe("a run while the nationwide rules are on", () => {
  it("the PC is given no note and no deal of the old rules to send another way", async () => {
    const on = await runOp();
    expect([on.phone, on.deals, on.summary]).toEqual([{ urgent: [], digest: [] }, [], null]);
    expect(st.calls).toContain("collector_outbox_told");
    expect(st.calls).not.toContain("collector_push_add");
    st.marker = false;
    st.calls = [];
    const off = await runOp();
    // The same car under the old rules is a phone note, and nothing of the new ones is asked for.
    expect(off.phone.digest.length + off.phone.urgent.length).toBeGreaterThan(0);
    expect(st.calls.some((x) => x.startsWith("collector_outbox"))).toBe(false);
    expect(st.calls).toContain("collector_push_add");
  });
  it("without the table it says so, and with no phone it touches no note", async () => {
    st.table = false;
    expect((await runOp()).pushed).toMatchObject({ added: 0, sent: 0, note: expect.stringContaining("20261228b_outbox.sql") });
    st.devices = [];
    expect((await runOp()).pushed).toBeNull();
  });
});

describe("what was waiting when the rules changed", () => {
  it("on: a note of the old rules is closed unsent, his shared listing's answer still goes", async () => {
    st.due = [note(1, "Great deal: 2016 Toyota Camry Hybrid XLE, $12,100"), note(2, "To check: 2016 Toyota Camry Hybrid XLE, $12,100", "digest"), note(3, "Worth a look: 2016 Camry", "shared")];
    expect(await ask({ op: "flush" })).toMatchObject({ sent: 1, notes: 1 });
    expect([...st.done].sort()).toEqual([1, 2, 3]);
  });
  it("on: a nationwide note whose car isn't at that standing any more waits or closes, and isn't sent", async () => {
    st.due = [note(1, "Passed every check: 2016 Toyota Camry Hybrid XLE, $12,100")];
    expect(await ask({ op: "flush" })).toMatchObject({ sent: 0 });
    expect(st.calls).not.toContain("SENT");
  });
  it("a car costs in a note what it costs on his board: his own shipping price and yearly miles are used", async () => {
    st.rules = { known: true, rules: null, patient: { perMile: { low: 90, high: 140 }, milesPerYear: 18_000 } };
    st.due = [note(1, "Passed every check: 2016 Toyota Camry Hybrid XLE, $12,100")];
    await ask({ op: "flush" });
    expect(st.worth.length).toBeGreaterThan(0);
    for (const p of st.worth) expect(p).toMatchObject({ perMile: { low: 90, high: 140 }, milesPerYear: 18_000 });
  });
  it("while the database can't say what he entered, a note waits and none is added", async () => {
    st.rules = { known: true, rules: null };
    st.due = [note(1, "Correction: 2016 Toyota Camry Hybrid XLE, $12,100")];
    expect(await ask({ op: "flush" })).toMatchObject({ sent: 0 });
    expect(st.done).toEqual([]);
    expect((await runOp()).pushed).toMatchObject({ added: 0, sent: 0 });
  });
  it("bad news on the same car in a paused search reaches a note as it does the board; unread, the note waits", async () => {
    const waiting = [note(1, "Promising, still checking: 2016 Toyota Camry Hybrid XLE, $12,100")];
    const after = async (twins: unknown[] | null) => { Object.assign(st, { twins, due: waiting, done: [] }); await ask({ op: "flush" }); return [...st.done]; };
    expect(await after([])).toEqual([]);
    expect(await after(null)).toEqual([]);
    // Its own bad news closes the note, and even that waits while the others can't be read: nothing is judged on half the facts.
    st.rows = [{ ...GOOD, car: { ...GOOD.car, titleBranded: true } }] as unknown as typeof st.rows;
    expect(await after([])).toEqual([1]);
    expect(await after(null)).toEqual([]);
    st.rows = [GOOD] as unknown as typeof st.rows;
    expect(await after([{ ...GOOD, id: 77, search_id: 5, url: "https://other.example/used/77", last_seen: ago(40 * 24), car: { ...GOOD.car, titleBranded: true, history: null } }])).toEqual([1]);
  });
  it("paused: the nationwide notes are closed, never sent on the old rules", async () => {
    st.marker = false;
    st.due = [note(1, "Passed every check: 2016 Toyota Camry Hybrid XLE, $12,100"), note(2, "Promising, still checking: 2016 Toyota Camry Hybrid XLE, $12,100")];
    expect(await ask({ op: "flush" })).toMatchObject({ sent: 0 });
    expect([...st.done].sort()).toEqual([1, 2]);
  });
  it("the PC's own waiting list sends nothing beside them", async () => {
    const items = [{ url: URL1, price: 12_100, kind: "check" }];
    expect((await ask({ op: "digest", items })).digest).toMatchObject([{ state: "dropped", line: null }]);
    st.marker = false;
    expect((await ask({ op: "digest", items })).digest[0].state).not.toBe("dropped");
  });
});

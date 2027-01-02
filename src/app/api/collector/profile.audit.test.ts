/**
 * The nationwide profile's marker search through the collector's own route: who gets it, what's saved from its pages, that
 * it never costs a metered call, and that a machine that lost its slot can't write. No network, no real database.
 */
import type { MarketCar } from "@/lib/deal/market";
import { whyNotProfile } from "@/lib/profile/card";
import { keepPageReads } from "@/lib/searches/match";
import { vinCheckDigit } from "@/lib/vin";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { slotId, slotNow } from "@/lib/profile/slots";
import { slotsModel } from "@/lib/profile/slots.model";

type Call = { fn: string; args: Record<string, unknown> };
const st = vi.hoisted(() => ({ hybrids: [] as string[], marker: true, camry: true, rows: [] as unknown[], urls: true, calls: [] as { fn: string; args: Record<string, unknown> }[], slots: null as null | { rpc: (fn: string, a: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> }, metered: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      st.calls.push({ fn, args });
      const row = (id: number, make: string, model: string) => ({ id, name: model, make, model, hybrid: null, min_year: 2010, max_year: 2025, max_price: null, seller: "all", clean_title: true, zip: "08540", active: true });
      if (fn === "collector_searches") return { data: [...(st.camry ? [row(1, "Toyota", "Camry")] : []), ...(st.marker ? [row(9, "Any", "Nationwide sedan")] : [])], error: null };
      if (fn === "collector_found") return { data: st.rows.slice(0, 500), error: null };
      if (fn === "collector_found_urls") return st.urls ? { data: (st.rows as { url: string }[]).filter((r) => (args.p_urls as string[]).includes(r.url)), error: null } : { data: null, error: { code: "PGRST202" } };
      if (fn === "collector_add") return { data: (args.p_rows as unknown[]).length, error: null };
      if (fn === "collector_rules") return { data: { known: true, rules: null }, error: null };
      if (fn.startsWith("profile_") && st.slots) return st.slots.rpc(fn, args);
      return { data: null, error: { code: "PGRST202", message: "not here" } };
    },
  }),
}));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.filter((v) => st.hybrids.includes(v)).map((v) => [v, { valid: true, status: "decoded", decoded: { model: "Camry", electrification: "Strong HEV (Hybrid Electric Vehicle)" } }])) }));
vi.mock("@/lib/deal/client", () => ({ fetchSavedSearch: async () => { st.metered++; throw new Error("a metered call"); }, dealerFees: async () => { st.metered++; return {}; }, dealerFeeFor: () => null }));

const { POST } = await import("./route");
const ask = async (o: object) => {
  const r = await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: `vvc_${"b".repeat(48)}`, ...o }) }));
  return { status: r.status, ...(await r.json()) };
};
const saved = () => (st.calls as Call[]).filter((c) => c.fn === "collector_add" || c.fn === "profile_add").flatMap((c) => c.args.p_rows as { url: string; car: { year: number; make: string; model: string } }[]);
const vinOf = (n: number) => { const v = `2HGFC2F50GH${500_000 + n}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const card = (n: number, title: string, price = 9_000 + n) => ({ u: `https://www.cars.com/vehicledetail/${n}/`, t: `${title}\n$${price.toLocaleString("en-US")}\n${(80_000 + n * 11).toLocaleString("en-US")} mi` });
beforeEach(() => Object.assign(st, { hybrids: [], marker: true, camry: true, rows: [], urls: true, calls: [], slots: null, metered: 0 }));

describe("who gets the marker search", () => {
  it("an older collector never does", async () => {
    expect((await ask({ op: "searches" })).searches.map((s: { id: number }) => s.id)).toEqual([1]);
  });
  it("an older collector with nothing else is told there's nothing, not given a car called Any", async () => {
    st.camry = false;
    const r = await ask({ op: "searches" });
    expect(r.searches).toEqual([]);
    expect(r.note).toMatch(/No active searches/);
  });
  it("a new one gets it with its queries, its areas and room for new cars", async () => {
    const m = (await ask({ op: "searches", profile: 1 })).searches.find((s: { id: number }) => s.id === 9);
    expect([...new Set(m.profile.queries.filter((q: { kind: string }) => q.kind === "model").map((q: { make: string }) => q.make))].sort()).toEqual(["Honda", "Lexus", "Mazda", "Scion", "Toyota"]);
    expect(m.profile.queries.some((q: { kind: string }) => q.kind === "body")).toBe(false);
    expect(new Set(m.profile.regions.flatMap((r: { states: string[] }) => r.states)).size).toBe(51);
    expect(m.profile).toMatchObject({ stored: 0, room: 1_200 });
  });
  it("the Craigslist fast lane never reads for it", async () => {
    expect((await ask({ op: "fast_plan" })).pages.every((p: { search: number }) => p.search === 1)).toBe(true);
  });
});

describe("it never costs a metered call", () => {
  it("a dealer search asked for it runs nothing", async () => {
    st.camry = false;
    expect(await ask({ op: "dealers", search: 9 })).toMatchObject({ searches: [] });
    expect(await ask({ op: "dealers" })).toMatchObject({ searches: [] });
    expect(st.metered).toBe(0);
  });
});

describe("a page read for it", () => {
  it("keeps every sedan nothing rules out, whatever its price or miles, and counts the rest by why", async () => {
    const r = await ask({ op: "add", search: 9, room: 100, items: [card(1, "2016 Honda Civic LX", 3_100), card(2, "2019 Lexus ES 300h", 33_000), card(3, "2009 Toyota Corolla LE"), card(4, "2015 Honda Fit EX"), card(5, "2014 Mazda3 i Sport 6MT"), card(6, "2016 Scion iA Sedan 4D")] });
    expect(saved().map((x) => `${x.car.make} ${x.car.model}`).sort()).toEqual(["Honda Civic", "Lexus ES", "Scion iA"]);
    expect(r.out).toEqual({ year: 1, body: 1, manual: 1 });
    expect(r).toMatchObject({ matched: 3, over: 0, deals: [] });
  });
  it("keeps a hybrid whose ad never says so when its VIN does, and names the ones nothing settles for their page to be opened", async () => {
    st.hybrids = [vinOf(1)];
    const r = await ask({ op: "add", search: 9, room: 100, items: [{ ...card(1, ""), t: `${card(1, "2016 Toyota Camry XLE").t}\nVIN: ${vinOf(1)}` }, card(2, "2016 Toyota Camry XLE"), card(3, "2017 Audi A4 Premium")] });
    expect(saved().map((x) => [x.url, x.car.model, (x.car as unknown as MarketCar).hybrid])).toEqual([[card(1, "").u, "Camry", true]]);
    expect(r.out).toEqual({ powertrain: 1, model: 1 });
    expect(r.maybe).toEqual([card(2, "").u]);
  });
  it("an opened page that shows another car than his is told, and never saved", async () => {
    const r = await ask({ op: "add", search: 9, room: 100, items: [{ u: "https://denver.craigslist.org/cto/d/x/7900000001.html", t: "2016 Toyota Camry XLE\n$9,000\n90,123 mi", d: `2016 Toyota Camry XLE\nfuel: gas\ntransmission: automatic\n${"Runs great. ".repeat(30)}` }] });
    expect(r.matched).toBe(0);
    expect(saved()).toEqual([]);
  });
  it("says which cards name no VIN, so the PC opens their pages: nothing else can say which car it is", async () => {
    const r = await ask({ op: "add", search: 9, room: 100, items: [card(1, "2016 Honda Civic LX"), { ...card(2, ""), t: `${card(2, "2016 Honda Civic EX").t}\nVIN: ${vinOf(2)}` }] });
    expect(r.opens.map((o: { u: string; n?: number }) => [o.u, o.n])).toEqual([[card(1, "").u, 1], [card(2, "").u, undefined]]);
  });
  it("adds only as many new cars as there's room for, the cheapest of each model first, and says how many it left", async () => {
    const r = await ask({ op: "add", search: 9, room: 2, items: [card(1, "2016 Honda Civic LX", 9_000), card(2, "2016 Honda Civic LX", 8_000), card(3, "2016 Toyota Corolla LE", 11_000)] });
    expect(saved().map((x) => x.url.split("/").at(-2)).sort()).toEqual(["2", "3"]);
    expect(r.over).toBe(1);
  });
  it("says how many cards it couldn't read, so every card sent is accounted for", async () => {
    const r = await ask({ op: "add", search: 9, room: 1, items: [card(1, "2016 Honda Civic LX", 9_000), card(2, "2016 Honda Civic LX", 8_000), card(3, "2009 Toyota Corolla LE"), { ...card(4, ""), t: "2016 Honda Civic LX\nCall for price" }, { ...card(5, ""), t: "Great car, $9,000" }, "not a card"] });
    expect(r).toMatchObject({ read: 6, matched: 1, over: 1, held: 0, out: { year: 1 }, unread: 3 });
  });
  it("never writes a card over an opened listing it can't read back", async () => {
    st.urls = false;
    st.rows = Array.from({ length: 500 }, (_, k) => ({ id: k + 100, search_id: 9, url: `https://d.example/${k}`, source: "x", price: 5_000, vin: null, prices: [], first_seen: new Date().toISOString(), last_seen: new Date().toISOString(), track: null, car: { year: 2015, make: "Honda", model: "Civic", price: 5_000 } }));
    const r = await ask({ op: "add", search: 9, items: [{ ...card(1, "2016 Honda Civic LX"), o: 1 }, card(2, "2016 Honda Civic LX")] });
    expect(saved().map((x) => x.url)).toEqual(["https://www.cars.com/vehicledetail/2/"]);
    expect(r.held).toBe(1);
  });
});

describe("a card that rules its car out", () => {
  const row = (n: number, car: object) => ({ id: n + 100, search_id: 9, url: card(n, "").u, source: "cars.com", price: 9_000, vin: null, prices: [], first_seen: new Date().toISOString(), last_seen: new Date().toISOString(), track: null, car: { year: 2016, make: "Honda", model: "Civic", price: 9_000, miles: 80_011, ...car } });
  it("corrects the listing saved before it, and is no good deal; a new one is only counted", async () => {
    st.rows = [row(1, {}), row(2, {})];
    const r = await ask({ op: "add", search: 9, items: [card(1, "2016 Honda Civic LX 6-Speed Manual"), card(2, "2016 Honda Civic LX\nRebuilt title"), card(3, "2016 Honda Civic LX\nSalvage title")] });
    expect(saved().map((x) => x.url)).toEqual([card(1, "").u, card(2, "").u]);
    expect(r).toMatchObject({ matched: 0, kept: [], opens: [] });
    expect(r.out).toEqual({ manual: 1, title: 2 });
  });
  it("a gearbox named only in the ad's title line is still known once it's saved, and after a later card leaves it out", async () => {
    await ask({ op: "add", search: 9, items: [{ ...card(4, ""), t: `${card(4, "2016 Honda Civic LX 6-Speed Manual").t}\nVIN: ${vinOf(4)}` }] });
    const first = saved()[0] as unknown as { url: string; car: MarketCar };
    expect(first.car).toMatchObject({ adSays: "manual" });
    expect(whyNotProfile(first.car)).toBe("manual");
    const [again] = keepPageReads([{ url: first.url, vin: vinOf(4), car: { ...first.car, adSays: undefined } }], [first]);
    expect(whyNotProfile(again.car)).toBe("manual");
  });
  it("a new one that names its VIN is kept, so its title is known for that car on every site", async () => {
    const r = await ask({ op: "add", search: 9, items: [{ ...card(3, ""), t: `${card(3, "2016 Honda Civic LX\nSalvage title").t}\nVIN: ${vinOf(3)}` }] });
    expect(saved().map((x) => x.url)).toEqual([card(3, "").u]);
    expect(r).toMatchObject({ matched: 0, kept: [], opens: [] });
  });
});

describe("a listing that only redirects", () => {
  const checks = [{ url: "https://lot.example/used/camry-1", status: 200, final: "https://lot.example/used-inventory", title: "Used cars", h1: "Our inventory", main: "Many cars ".repeat(80), n: 800, expect: { year: 2016, model: "Camry", vin: "4T1BF1FK5GU123456" } }];
  it("is couldn't-check with the profile on, and as before without it", async () => {
    expect((await ask({ op: "listed", checks })).entries[0].state).toBe("unknown");
    st.marker = false;
    expect((await ask({ op: "listed", checks })).entries[0].state).toBe("gone");
  });
});

describe("one machine a slot", () => {
  it("says the slots aren't set up until the SQL is run", async () => {
    expect(await ask({ op: "slot", do: "claim", worker: "pc" })).toMatchObject({ ok: false, why: "not-set-up" });
  });
  it("saves nothing from a machine that lost its slot, neither a page nor a report", async () => {
    const m = slotsModel({ now: Date.now() });
    st.slots = m.db;
    const cloud = await ask({ op: "slot", do: "claim", worker: "cloud" });
    expect(cloud.slot).toBe(slotId(slotNow(new Date())));
    expect((await ask({ op: "add", search: 9, token: cloud.token, items: [card(1, "2016 Honda Civic LX")] })).added).toBe(1);
    const pc = await ask({ op: "slot", do: "claim", worker: "pc" });
    expect(pc.ok).toBe(true);
    const report = { pages: [{ search: "Nationwide", where: "NHTSA", url: null, read: 1, fit: 0, new: 0 }], coverage: { rev: 1, by: "cloud", slot: cloud.slot, state: "partial", states: {}, sources: [] } };
    expect(await ask({ op: "add", search: 9, token: cloud.token, items: [card(2, "2016 Honda Civic LX")] })).toMatchObject({ status: 409, stale: true });
    expect(await ask({ op: "cloud_report", token: cloud.token, report })).toMatchObject({ status: 409, stale: true });
    expect(await ask({ op: "run", token: cloud.token, report: { ...report, fits: [], deals: 0 } })).toMatchObject({ status: 409, stale: true });
    expect(m.writes).toHaveLength(1);
  });
  it("a cloud report never passes for a PC's, and needs a claim", async () => {
    st.slots = slotsModel({ now: Date.now() }).db;
    const { token } = await ask({ op: "slot", do: "claim", worker: "cloud" });
    const pages = [{ search: "Nationwide", where: "NHTSA", url: null, read: 1 }];
    expect((await ask({ op: "cloud_report", token, report: { pages, coverage: { rev: 1, by: "pc", states: {}, sources: [] } } })).status).toBe(400);
    expect((await ask({ op: "cloud_report", report: { pages, coverage: { rev: 1, by: "cloud", states: {}, sources: [] } } })).status).toBe(400);
    expect(await ask({ op: "cloud_report", token, report: { pages, coverage: { rev: 1, by: "cloud", states: {}, sources: [] } } })).toMatchObject({ saved: true });
  });
});

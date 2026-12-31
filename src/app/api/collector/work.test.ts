/**
 * Every promising offer reaches a deep check by itself (P0, 2026-12-26): op "deep" through the route, with no run find, no
 * click and no open page. Until then a stored bargain that lacked its accident history was never checked (12 runs in a row
 * said "no car"), and a dealer's own ad of a VIN already checked elsewhere counted as checked. No network, no real database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accordInput } from "@/lib/buyer-report/accord2017.fixture";
import { buildReport } from "@/lib/buyer-report/report";
import { ALL_DONE, deepOk } from "@/lib/searches/fixtures/deep-ok";
import type { Reviewed } from "@/lib/searches/review";
import { vinCheckDigit } from "@/lib/vin";

type Row = Record<string, unknown> & { car: Record<string, unknown> };
const st = vi.hoisted(() => ({ rows: [] as unknown[], pages: {} as Record<string, string>, paged: true, rulesFail: false, budget: { left: 1, why: null as string | null, note: "n" }, asked: [] as { url: string; noPrice?: string }[] }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string, args: { p_after?: number }) =>
      fn === "collector_searches" ? { data: [{ id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, min_year: 2013, max_year: 2017, max_price: 14_500, seller: "all", clean_title: false, zip: "08540", active: true }], error: null }
        : fn === "collector_found" ? { data: st.rows.slice(0, 500), error: null }
          : fn === "collector_found_page" && st.paged ? { data: (st.rows as { id: number }[]).filter((r) => r.id > (args.p_after ?? 0)).sort((a, b) => a.id - b.id).slice(0, 1_000), error: null }
            : fn === "collector_rules" ? (st.rulesFail ? { data: null, error: { message: "timeout" } } : { data: { known: true, rules: null }, error: null }) : fn === "collector_add_run" ? { data: 1, error: null } : { data: null, error: { message: "not here" } },
  }),
}));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async (url: string) => (st.pages[url] ? (await import("@/lib/deal/page-facts")).readDealerPage({ text: st.pages[url], html: `<h1>2016 Toyota Camry XLE</h1>${st.pages[url].split("\n").map((l) => `<p>${l}</p>`).join("")}`, url, at: new Date() }) : null) }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2016, make: "TOYOTA", model: "Camry" }])) }));
vi.mock("@/lib/usage", async (orig) => ({ ...(await orig<typeof import("@/lib/usage")>()), deepBudget: async () => st.budget }));
vi.mock("@/lib/searches/deep-check", () => ({
  deepCheck: async (r: Reviewed, o: { noPrice?: string; page?: { error: string | null } }) => {
    st.asked.push({ url: r.url, noPrice: o.noPrice });
    const d = deepOk(r, new Date(), { priced: !o.noPrice, done: { ...ALL_DONE, priced: !o.noPrice, pageRead: !o.page?.error } });
    return { result: d, report: { key: d.key, call: "buy-if", at: d.at, name: d.name, price: d.price, miles: null, url: r.url, headline: "h", seller: [], message: "m", conditions: [], why: [], rules: [], changeMind: [], gaps: [], steps: [], money: { alternatives: [] } } };
  },
}));
vi.mock("@/lib/buyer-report/note", () => ({ reportNote: () => ({}) }));
vi.mock("@/lib/buyer-report/report", async (orig) => ({ ...(await orig<typeof import("@/lib/buyer-report/report")>()), fitReport: (r: unknown) => r }));

const { POST } = await import("./route");
const vin = (i: number) => {
  const v = `4T1BD1FK0GU${100_000 + i}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
/** A dealer's 2016 Camry Hybrid with nothing said about accidents: what a search card gives. */
const row = (i: number, price: number, o: { url?: string; vin?: string; seen?: number; first?: number; car?: object } = {}): Row => {
  const url = o.url ?? `https://dealer${i}.example.com/used/${i}`;
  const v = o.vin ?? vin(i);
  return {
    id: i, search_id: 1, url, source: "autotempest", vin: v, price, prices: [{ p: price, at: ago(1) }], first_seen: ago(o.first ?? 60), last_seen: ago(o.seen ?? 1), track: null,
    car: { id: `c${i}`, source: "you", vin: v, year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price, miles: 90_000 + i * 137, feesIncluded: null, color: null, dealer: `Dealer ${i}`, city: "Newark", state: "NJ", lat: null, lng: null, url, carfaxUrl: null, cleanTitle: null, accident: null, daysListed: 10, seller: "dealer", ...o.car },
  };
};
/** Thirty ordinary cars, so a price can be judged. */
const market = () => Array.from({ length: 30 }, (_, k) => row(k + 10, 13_400 + (k % 7) * 120));
/** 520 of them, with the same spread of miles: more than one page of rows. */
const crowd = () => Array.from({ length: 520 }, (_, k) => row(k + 10, 13_400 + (k % 7) * 120, { car: { miles: 90_000 + (k % 30) * 137 } }));
const ask = async (o: object) => (await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: `vvc_${"a".repeat(48)}`, op: "deep", fits: [], done: [], deep: [], today: 0, today_paid: 0, ...o }) }))).json();
beforeEach(() => {
  st.asked = [];
  st.pages = {};
  st.paged = true;
  st.rulesFail = false;
  st.budget = { left: 1, why: null, note: "n" };
  st.rows = market();
});

describe("a bargain that's already stored", () => {
  it("is checked though its accident history isn't known, and though this run didn't find it", async () => {
    st.rows = [...market(), row(1, 12_100)];
    expect((await ask({})).gather?.url).toBe("https://dealer1.example.com/used/1");
  });
  it("is found past the 500th row", { timeout: 30_000 }, async () => {
    st.rows = [...crowd(), row(9_001, 12_100, { car: { miles: 90_000 } })];
    expect((await ask({})).gather?.url).toBe("https://dealer9001.example.com/used/9001");
  });
});

describe("a dealer's own ad of a car whose first listing couldn't be read", () => {
  const blocked = "https://www.cargurus.com/details/1";
  const dealer = "https://hillauto.example.com/used/camry-1";
  const listed = [{ key: "cargurus.com/details/1", url: blocked, state: "unknown", at: ago(3), why: "a bot check", misses: 2 }];
  for (const [what, name] of [["the site hides the dealer's name", null], ["another dealer's name", "Lakeside"]] as const) {
    it(`gets its own check at the same price (${what})`, async () => {
      const first = row(1, 12_100, { url: blocked, car: { dealer: name } });
      const old = deepOk({ ...first, alsoOn: [] } as unknown as Reviewed, ago(6), { done: { ...ALL_DONE, pageRead: false, pageAgrees: false, photos: false } });
      const body = { listed, deep: [old], done: [{ key: old.key, price: old.price }] };
      st.rows = [...market(), first];
      st.rows.push(row(2, 12_100, { url: dealer, vin: vin(1), first: 0.1, car: { dealer: "Hill Auto", miles: 90_137 } }));
      const got = await ask(body);
      expect(got.gather?.url).toBe(dealer);
      const answer = await ask({ ...body, page: { url: dealer, text: "words", links: [], photos: [] } });
      expect(answer.result?.url).toBe(dealer);
    });
  }
});

describe("one check after another, inside the day's limits", () => {
  const hist = (o: object) => ({ history: { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: ago(100 * 24).slice(0, 10), channel: "history-section", ...o } });
  it("a page that rules its car out leads to the next car's page, not to a paid check", async () => {
    const first = row(1, 12_100, { url: "https://dealer1.example.com/used/1" });
    st.rows = [...market(), first, row(2, 12_250)];
    expect((await ask({})).gather?.url).toBe(first.url);
    // What its page said was saved (op "add") before the PC asks again: four accidents and taxi use.
    st.rows = [...market(), { ...first, car: { ...first.car, ...hist({ accidents: 4, use: ["taxi"] }) } }, row(2, 12_250)];
    const got = await ask({ page: { url: first.url, text: "words", links: [], photos: [] } });
    expect(got.gather?.url).toBe("https://dealer2.example.com/used/2");
    expect(st.asked).toEqual([]);
  });
  it("a site opened enough times this run waits, but not the page just read", async () => {
    st.rows = [...market(), row(1, 12_100), row(2, 12_250)];
    expect((await ask({ full: ["example"] })).gather).toBeUndefined();
    const url = "https://dealer1.example.com/used/1";
    expect((await ask({ full: ["example"], page: { url, text: "words", links: [], photos: [] } })).result?.url).toBe(url);
  });
  it("only potential Great deals when the run is starting, and plausible ones stop at the day's 20 free checks", async () => {
    st.rows = [...market(), row(1, 12_100)];
    const great: string[] = [];
    for (let g = (await ask({ only: "great" })).gather; g; g = (await ask({ only: "great", tried: great })).gather) great.push(g.key);
    expect(great[0]).toBe("dealer1.example.com/used/1");
    expect(great.length).toBeLessThan(10);
    const next = await ask({ tried: great });
    expect(next.gather?.url).toBeTruthy();
    expect(great).not.toContain(next.gather.key);
    expect((await ask({ tried: great, today: 21, today_paid: 1 })).stop).toMatch(/20 free checks/);
    // Past those, the places up to 40 are a potential Great deal's.
    expect((await ask({ today: 21, today_paid: 1 })).gather?.key).toBe(great[0]);
    st.budget = { left: 0, why: "used up", note: "n" };
    expect((await ask({ today: 41, today_paid: 1 })).gather).toBeUndefined();
  });
});

describe("the work list", () => {
  const work = (o: object = {}) => ask({ op: "work", ...o });
  it("holds the stored bargain, stays the same when asked again, and says a lost or unknown one out loud", async () => {
    st.rows = [...market(), row(1, 12_100)];
    const a = await work();
    const mine = (w: { url: string }[]) => w.find((x) => x.url === "https://dealer1.example.com/used/1");
    expect(mine(a.work)).toMatchObject({ grade: "great", state: "queued" });
    expect(a).toMatchObject({ missing: [], great: 1 });
    expect(a.counts).toMatchObject({ analyzed: 31, unaccounted: 0 });
    expect((await work({ work: a.work })).work).toEqual(a.work);
    expect(await work({ work: a.work, verify: true })).toMatchObject({ unaccounted: [], counts: { unaccounted: 0 } });
    // The PC's file lost it.
    const rest = a.work.filter((x: { url: string }) => x.url !== "https://dealer1.example.com/used/1");
    const bad = await work({ work: rest, verify: true });
    expect(bad.unaccounted).toHaveLength(1);
    expect(bad.counts.unaccounted).toBe(1);
    expect((await work({ work: rest })).work.length).toBe(a.work.length);
  });
  it("says when a search holds more rows than could be read, instead of vouching for the ones it never saw", { timeout: 30_000 }, async () => {
    st.rows = [...crowd(), row(9_001, 12_100, { car: { miles: 90_000 } })];
    expect(await work({ verify: true })).toMatchObject({ partial: 0 });
    // As in production until the page function's SQL has been run: the first 500 rows and no more.
    st.paged = false;
    const a = await work();
    expect(a.partial).toBe(1);
    expect(a.work.some((x: { url: string }) => x.url.includes("dealer9001"))).toBe(false);
    expect(await work({ work: a.work, verify: true })).toMatchObject({ unaccounted: [], partial: 1 });
  });
  it("an offer among the rows it couldn't read this time waits; it isn't said to be gone", { timeout: 30_000 }, async () => {
    st.rows = [...crowd(), row(9_001, 12_100, { car: { miles: 90_000 } })];
    const a = await work();
    const mine = (w: { url: string }[]) => w.find((x) => x.url.includes("dealer9001"));
    expect(mine(a.work)).toMatchObject({ state: "queued" });
    st.paged = false;
    expect(mine((await work({ work: a.work })).work)).toMatchObject({ state: "blocked", why: expect.stringMatching(/couldn't be read this time/) });
  });
  it("what the dealer's own page says counts with nobody looking at the board: a rebuilt title there ends it", async () => {
    const r = row(1, 12_100);
    st.rows = [...market(), r];
    const page = (words: string) => ({ [String(r.url)]: `2016 Toyota Camry XLE\n$12,100\n${(90_137).toLocaleString("en-US")} miles\nVIN ${r.vin}\n${words}\n${"Heated seats and a sunroof. ".repeat(24)}\n` });
    let kept: unknown[] = [];
    const mine = async () => (kept = (await work({ work: kept })).work).find((x: unknown) => (x as { url: string }).url === r.url && (x as { state: string }).state !== "superseded");
    expect(await mine()).toMatchObject({ state: "queued" });
    st.pages = page("This vehicle has a rebuilt title.");
    expect(await mine()).toMatchObject({ state: "done", outcome: "excluded", why: expect.stringMatching(/title/i) });
    // A clean summary that comes later doesn't undo the dealer's own words.
    Object.assign(r.car, { feesIncluded: true, history: { accidents: 0, title: "clean", provider: "AutoCheck", asOf: ago(48).slice(0, 10), channel: "history-section" } });
    expect(await mine()).toMatchObject({ state: "done", outcome: "excluded", why: expect.stringMatching(/title/i) });
    st.pages = {};
    expect((await mine() as { why: string }).why).not.toMatch(/title/i);
  });
  it("a finished check moves its offer on, and the free allowance running out holds nothing silently", async () => {
    st.rows = [...market(), row(1, 12_100)];
    const a = await work();
    const deep = [deepOk({ ...st.rows.at(-1) as object, alsoOn: [] } as unknown as Reviewed, ago(0.1), { priced: false, priceTried: false, done: { ...ALL_DONE, priced: false } })];
    const b = await work({ work: a.work, deep, done: deep.map((d) => ({ key: d.key, price: d.price })) });
    expect(b.work.find((x: { url: string }) => x.url.includes("dealer1."))).toMatchObject({ state: "blocked", why: expect.stringMatching(/history/i) });
    st.budget = { left: 0, why: "used up", note: "n" };
    const c = await work({ today: 41, today_paid: 1 });
    expect(c.missing).toEqual([]);
    expect(c.work.find((x: { url: string }) => x.url.includes("dealer1.")).state).toBe("queued");
  });
  it("a car that becomes a pick later is told once", async () => {
    const good = row(1, 12_100, { first: 60, car: { feesIncluded: true, cleanTitle: true, history: { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: ago(5 * 24).slice(0, 10), channel: "history-section", vin: vin(1) } } });
    st.rows = [...market(), good];
    const deep = [deepOk({ ...good, alsoOn: [] } as unknown as Reviewed, ago(5))];
    const a = await work({ deep });
    expect(a.work.find((x: { url: string }) => x.url === good.url)).toMatchObject({ state: "done", outcome: "best" });
    const run = (w: unknown) => ask({ op: "run", since: ago(0.5), work: w, report: { pages: [{ search: "Camry", where: "cars.com", read: 3, fit: 1 }], fits: [], deep } });
    const one = await run(a.work);
    const urls = (p: { urgent: { url: string }[]; digest: { url: string }[] }) => [...p.urgent, ...p.digest].map((x) => x.url);
    expect(urls(one.phone)).toEqual([good.url]);
    expect(one.work.find((x: { url: string }) => x.url === good.url).told).toBe(true);
    expect(urls((await run(one.work)).phone)).toEqual([]);
    // Cheaper since: news again, though the price he was told about is still in the list (superseded).
    st.rows = [...market(), { ...good, price: 11_900, car: { ...good.car, price: 11_900 } }];
    const cheaper = [{ ...deep[0], price: 11_900 }];
    const b = await work({ work: one.work, deep: cheaper });
    const again = await ask({ op: "run", since: ago(0.5), work: b.work, report: { pages: [{ search: "Camry", where: "cars.com", read: 3, fit: 1 }], fits: [], deep: cheaper } });
    expect(urls(again.phone)).toEqual([good.url]);
  });
  it("a car told of, taken back and back again keeps its record; no second note goes out while that's switched off", async () => {
    const good = row(1, 12_100, { first: 60, car: { feesIncluded: true, cleanTitle: true, history: { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: ago(5 * 24).slice(0, 10), channel: "history-section", vin: vin(1) } } });
    const deep = [deepOk({ ...good, alsoOn: [] } as unknown as Reviewed, ago(5))];
    const run = async (work: unknown) => ask({ op: "run", since: ago(0.5), work, report: { pages: [{ search: "Camry", where: "cars.com", read: 3, fit: 1 }], fits: [], deep } });
    const mine = (w: { url: string; state: string }[]) => w.find((x) => x.url === good.url && x.state !== "superseded") as unknown as { told?: true; recover?: { back?: string; said?: true } };
    // Told of while its record was good, then that record isn't on file any more.
    st.rows = [...market(), good];
    const told = (await run((await work({ deep })).work)).work;
    st.rows = [...market(), { ...good, car: { ...good.car, cleanTitle: null, history: null } }];
    const held = (await work({ work: told, deep })).work;
    expect(mine(held)).toMatchObject({ told: true, recover: { since: expect.any(String), lacks: expect.arrayContaining(["an accident history"]) } });
    expect(mine(held).recover!.back).toBeUndefined();
    st.rows = [...market(), good];
    const back = (await work({ work: held, deep })).work;
    expect(mine(back).recover!.back).toBeTruthy();
    const got = await run(back);
    expect([...got.phone.urgent, ...got.phone.digest]).toEqual([]);
    expect(mine(got.work).recover).toMatchObject({ back: mine(back).recover!.back, said: true });
  });
  it("a pick checked in this run is told by its report's note, or by the run when his inbox didn't take that", async () => {
    const good = row(1, 12_100, { first: 60, car: { feesIncluded: true, cleanTitle: true, history: { accidents: 0, title: "clean", owners: 1, provider: "AutoCheck", asOf: ago(5 * 24).slice(0, 10), channel: "history-section", vin: vin(1) } } });
    st.rows = [...market(), good];
    const d = deepOk({ ...good, alsoOn: [] } as unknown as Reviewed, ago(0.1));
    const list = (await work({ deep: [d] })).work;
    const full = JSON.parse(JSON.stringify(buildReport(accordInput())));
    const run = async (saved: boolean) => {
      const r = { ...d, report: { call: "buy-if", ...(saved ? { saved: true } : {}) } };
      const got = await ask({ op: "run", since: ago(0.5), work: list, report: { pages: [{ search: "Camry", where: "cars.com", read: 3, fit: 1 }], fits: [], deep: [r], reports: [{ ...full, key: d.key, at: d.at, by: d.by, url: good.url }] } });
      return { said: [...got.phone.urgent, ...got.phone.digest].map((x: { url: string }) => x.url), told: got.work.find((x: { url: string }) => x.url === good.url).told };
    };
    expect(await run(true)).toEqual({ said: [], told: true });
    expect(await run(false)).toEqual({ said: [good.url], told: true });
  });
  it("his rules can't be read: the work list isn't touched, instead of every check counting as missing", async () => {
    st.rulesFail = true;
    expect((await work({})).error).toMatch(/rules couldn't be read/);
  });
});

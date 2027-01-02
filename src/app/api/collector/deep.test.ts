/** Op "deep" through the route: the whole board's ready cars get checked, inside the same quota gate. No network, no real database. */
import { beforeEach, expect, it, vi } from "vitest";
import { ALL_DONE, deepOk, withReport } from "@/lib/searches/fixtures/deep-ok";
import type { Reviewed } from "@/lib/searches/review";
import { vinCheckDigit } from "@/lib/vin";

const st = vi.hoisted(() => ({ lastDealers: null as string | null, feed: [] as unknown[], fed: 0, feedWait: null as string | null, rows: [] as unknown[], budget: { left: 1, why: null as string | null, note: "n" }, asked: [] as { url: string; noPrice?: string }[], rpcs: [] as string[], rules: null as unknown, foundFails: false, over: {} as object, call: "buy-if", saved: [] as { p_rows: { car: { accident?: string } }[] }[] }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string, args: never) => (st.rpcs.push(fn), fn) &&
      fn === "collector_searches" ? { data: [{ id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, min_year: 2013, max_year: 2017, max_price: 15_000, seller: "all", clean_title: false, zip: "08540", active: true, last_dealer_run: st.lastDealers }], error: null }
        : fn === "collector_found" || fn === "collector_found_urls" ? (st.foundFails ? { data: null, error: { message: "timeout" } } : { data: st.rows, error: null })
          : fn === "collector_add" ? (st.saved.push(args), { data: 0, error: null })
          : fn === "collector_rules" && st.rules ? st.rules : { data: null, error: { message: "not here" } },
  }),
}));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2016, make: "TOYOTA", model: "Camry" }])) }));
vi.mock("@/lib/usage", async (orig) => ({ ...(await orig<typeof import("@/lib/usage")>()), deepBudget: async () => st.budget, dealerBlock: async () => null, feedBlock: async () => st.feedWait }));
vi.mock("@/lib/searches/feed-run", async (orig) => ({ ...(await orig<typeof import("@/lib/searches/feed-run")>()), feedRun: async () => (st.fed++, { rows: st.feed, read: 20, failed: false }) }));
vi.mock("@/lib/searches/dealer-run", () => ({ dealerCalls: () => 2, dealerRun: async () => { throw new Error("a paid dealer search ran"); } }));
vi.mock("@/lib/searches/deep-check", () => ({
  deepCheck: async (r: Reviewed, o: { noPrice?: string }) => {
    st.asked.push({ url: r.url, noPrice: o.noPrice });
    const d = deepOk(r, new Date(), { priced: !o.noPrice, done: { ...ALL_DONE, priced: !o.noPrice }, ...st.over });
    return { result: d, report: { key: d.key, call: st.call, at: d.at, name: d.name, price: d.price, miles: null, url: r.url, headline: "h", seller: [], message: "m", conditions: [], why: [], rules: [], changeMind: [], gaps: [], steps: [], money: { alternatives: [] } } };
  },
}));
vi.mock("@/lib/searches/deep-ai", async (orig) => ({ reviewable: (await orig<typeof import("@/lib/searches/deep-ai")>()).reviewable, reviewLater: async (i: { result: object; report: object; facts: unknown }) => (i.facts ? { result: { ...i.result, by: "ai" }, report: i.report } : null) }));
vi.mock("@/lib/buyer-report/clean", () => ({ cleanReport: (r: unknown) => r ?? null }));
vi.mock("@/lib/buyer-report/note", () => ({ reportNote: () => ({}) }));
vi.mock("@/lib/buyer-report/report", async (orig) => ({ ...(await orig<typeof import("@/lib/buyer-report/report")>()), fitReport: (r: unknown) => r }));

const { POST } = await import("./route");
const vin = (i: number) => {
  const v = `4T1BD1FK0GU${100_000 + i}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
};
const url = (i: number) => `https://www.facebook.com/marketplace/item/${9000 + i}/`;
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
beforeEach(() => {
  st.asked = [];
  st.rpcs = [];
  st.rules = null;
  st.foundFails = false;
  st.over = {};
  st.call = "buy-if";
  st.saved = [];
  st.budget = { left: 1, why: null, note: "n" };
  // Twelve private sales with his own clean history check; only the first two were seen in the last day.
  st.rows = Array.from({ length: 12 }, (_, k) => k + 1).map((i) => withReport({
    id: i, search_id: 1, url: url(i), source: "facebook", vin: vin(i), price: 11_000 + i * 250, prices: [{ p: 11_000 + i * 250, at: ago(1) }], first_seen: ago(60), last_seen: ago(i <= 2 ? 1 : 40),
    track: { status: null, quote: null, note: "", at: ago(50), history: "clean" },
    car: { id: `f${i}`, source: "you", vin: vin(i), year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price: 11_000 + i * 250, miles: 80_000 + i * 1_500, feesIncluded: null, color: null, dealer: null, city: "Newark", state: "NJ", lat: null, lng: null, url: url(i), carfaxUrl: null, cleanTitle: true, accident: null, daysListed: 10, seller: "private" },
  } as unknown as Reviewed));
});
const ask = async (o: object) => (await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: `vvc_${"a".repeat(48)}`, op: "deep", fits: [], done: [], today: 0, today_paid: 0, ...o }) }))).json();
const page = (i: number) => ({ url: url(i), text: "words", links: [], photos: [] });

it("a run that found nothing still gets a ready car of the board checked: its page first, then the check", async () => {
  const first = await ask({ deep: [] });
  expect(first.gather?.url).toBe(url(1));
  const got = await ask({ deep: [], page: page(1) });
  expect(got.result).toMatchObject({ url: url(1), done: ALL_DONE });
  expect(st.asked).toEqual([{ url: url(1), noPrice: undefined }]);
  // Then the next ready one; with both checked, or their answers missing twice, the well-priced cars that lack something
  // else, by the free check (P0, 2026-12-26: they were never looked into), and none once every one of those was tried.
  const answers = [got.result];
  expect((await ask({ deep: answers, done: answers.map((d) => ({ key: d.key, price: d.price })) })).gather?.url).toBe(url(2));
  expect((await ask({ deep: answers, done: answers.map((d) => ({ key: d.key, price: d.price })), tried: [`facebook:${9002}`] })).gather?.url).toBe(url(3));
  await ask({ deep: answers, done: answers.map((d) => ({ key: d.key, price: d.price })), tried: [`facebook:${9002}`], page: page(3) });
  expect(st.asked.at(-1)).toMatchObject({ url: url(3), noPrice: expect.stringMatching(/^A free check, without the paid price check/) });
  expect((await ask({ deep: answers, done: answers.map((d) => ({ key: d.key, price: d.price })), tried: Array.from({ length: 12 }, (_, i) => `facebook:${9001 + i}`) })).stop).toMatch(/No offer is waiting for its deep check/);
});

it("the quota gate decides, as before: no paid check left means an unpriced one, then none", async () => {
  st.budget = { left: 0, why: "used", note: "n" };
  await ask({ deep: [], page: page(1), today: 1, today_paid: 1 });
  expect(st.asked[0].noPrice).toMatch(/without the paid price check: used/);
  // 20 free checks a day for any promising car, 40 for the ones lacking only their check and potential Great deals.
  const checked = [1, 2].map((i) => ({ key: `facebook:${9000 + i}`, price: 1 }));
  expect((await ask({ deep: [], done: checked, today: 20, today_paid: 1 })).gather?.url).toBe(url(3));
  expect(await ask({ deep: [], done: checked, today: 21, today_paid: 1 })).toMatchObject({ result: null, more: false, stop: expect.stringMatching(/20 free checks/) });
  expect((await ask({ deep: [], today: 21, today_paid: 1 })).gather?.url).toBe(url(1));
  expect(await ask({ deep: [], today: 41, today_paid: 1 })).toMatchObject({ result: null, stop: "used" });
  expect(st.asked).toHaveLength(1);
});

it("an older collector (no answers, no tries) works, and a page with 2 MB of photos isn't refused", async () => {
  expect((await ask({ done: [{ key: `facebook:${9001}`, price: 11_250 }] })).gather?.url).toBe(url(2));
  expect((await ask({ page: { ...page(1), photos: ["A".repeat(2_700_000)] } })).result?.url).toBe(url(1));
});

it("the AI review asked for later: no price check, no quota, no note; nothing when it still doesn't answer", async () => {
  const result = deepOk({ url: url(1), price: 11_250, alsoOn: [], vin: vin(1), car: { year: 2016, make: "Toyota", model: "Camry" } } as unknown as Reviewed, new Date(), { by: "code" });
  const facts = [{ id: "price", topic: "price", trust: "ad", weight: "info", text: "Asking $11,250", source: "The listing" }];
  const report = { key: result.key, at: result.at };
  const got = await ask({ op: "deep_ai", result, report, facts });
  expect(got.result).toMatchObject({ by: "ai", key: result.key });
  // Never possible: the PC is told to stop asking, so the checks behind it get their turn (they waited for ever until Dec 27).
  const never = { result: null, drop: true };
  expect(await ask({ op: "deep_ai", result, report, facts: null })).toEqual(never);
  expect(await ask({ op: "deep_ai", result: { ...result, report: { call: "not-as-listed" } }, report, facts })).toEqual(never);
  const old = new Date(Date.now() - 9 * 86_400_000).toISOString();
  expect(await ask({ op: "deep_ai", result: { ...result, at: old }, report: { ...report, at: old }, facts })).toEqual(never);
  expect((await ask({ op: "deep_ai", result: { junk: 1 }, report: {} })).error).toMatch(/wasn't understood/);
  expect(st.asked).toEqual([]);
  expect(new Set(st.rpcs)).toEqual(new Set(["collector_searches"]));
});

it("the 12 PM digest is judged with the PC's deep checks and his rules: without either the note waits, with both it goes out", async () => {
  const r = st.rows[0] as Reviewed;
  const deep = [deepOk({ ...r, car: r.car }, new Date())];
  const digest = async (o: object) => (await ask({ op: "digest", items: [{ url: url(1), price: r.price, kind: "recommend" }], ...o })).digest[0];
  expect(await digest({})).toMatchObject({ state: "unconfirmed" });
  expect(await digest({ deep })).toMatchObject({ state: "unconfirmed" }); // his rules couldn't be read
  st.rules = { data: { known: true, rules: null }, error: null };
  expect(await digest({ deep: [] })).toMatchObject({ state: "dropped", reason: expect.stringMatching(/deep/i) });
  expect(await digest({ deep })).toMatchObject({ state: "backed" });
  st.rules = { data: { known: false }, error: null };
  expect(await digest({ deep })).toMatchObject({ state: "unconfirmed" });
});

it("500 rows back means there may be more: a waiting note that recommends a car isn't confirmed on part of the list", async () => {
  const r = st.rows[0] as Reviewed;
  st.rules = { data: { known: true, rules: null }, error: null };
  const deep = [deepOk({ ...r, car: r.car }, new Date())];
  const digest = async () => (await ask({ op: "digest", deep, items: [{ url: url(1), price: r.price, kind: "recommend" }] })).digest[0];
  expect(await digest()).toMatchObject({ state: "backed" });
  st.rows = [...st.rows, ...Array.from({ length: 488 }, (_, i) => ({ ...(st.rows[11] as object), id: 100 + i, url: url(1_000 + i), vin: null }))];
  expect(await digest()).toMatchObject({ state: "unconfirmed" });
});

it("what's stored can't be read: no card is saved over it, and no dealer search is paid for", async () => {
  const card = { u: url(1), t: "2016 Toyota Camry Hybrid XLE $11,250 81,500 miles" };
  await ask({ search: 1, op: "add", items: [card] });
  const saves = st.saved.length;
  st.foundFails = true;
  await ask({ search: 1, op: "add", items: [card] });
  expect((await ask({ op: "dealers" })).searches).toMatchObject([{ ran: false, note: expect.stringMatching(/couldn't be read/) }]);
  expect([saves, st.saved.length]).toEqual([1, 1]);
});

it("Auto.dev's feed is only counted until it's switched on: nothing saved, nothing announced, and nothing asked past its free share", async () => {
  vi.stubEnv("AUTODEV_API_KEY", "test");
  st.feed = [{ url: "https://dealer.example.com/car/1", source: "dealer feed", vin: vin(77), price: 9_500, car: { vin: vin(77), year: 2015, make: "Toyota", model: "Camry Hybrid", accident: null } }];
  // The day's MarketCheck search ran already: the feed has its own turn and its own quota.
  st.lastDealers = ago(2);
  const of = (searches: { note: string }[]) => searches.filter((x) => x.note.startsWith("Dealer feed"));
  const { searches } = await ask({ op: "dealers", search: 1 });
  expect(of(searches)).toEqual([{ search: 1, name: "Camry", ran: false, source: "autodev", why: "feed-only-counted", deals: [], note: `Dealer feed (Auto.dev, only counted for now): 20 read, 1 fit, 1 not seen before (2015 Camry Hybrid $9,500 ${vin(77).slice(-6)}).` }]);
  expect(searches).toHaveLength(2);
  expect(st.saved).toEqual([]);
  st.foundFails = true;
  expect(of((await ask({ op: "dealers", search: 1 })).searches)).toMatchObject([{ ran: false, deals: [], note: expect.stringMatching(/couldn't be read, so it wasn't asked/) }]);
  st.feedWait = "Dealer feed (Auto.dev): waits";
  const before = st.fed;
  expect(of((await ask({ op: "dealers", search: 1 })).searches)).toMatchObject([{ ran: false, note: "Dealer feed (Auto.dev): waits" }]);
  expect([st.fed, st.saved.length]).toEqual([before, 0]);
  st.feedWait = st.lastDealers = null;
  vi.unstubAllEnvs();
});

it("a listing he shares is a strong candidate only when its check is complete and its report says buy", async () => {
  const share = () => ask({ op: "shared", url: "https://newyork.craigslist.org/mnh/ctd/d/toyota-camry/7700000001.html", t: "2016 Toyota Camry Hybrid XLE\n$12,900\n90,000 miles\nClean title" }) as Promise<{ say?: string; decision?: string }>;
  const known = { maxAsking: 15_000, cleanTitle: false, noAccidents: false, models: [], preferColor: null };
  st.rules = { data: { known: true, rules: known }, error: null };
  st.over = { decision: "strong", headline: "A strong candidate: buy it" };
  expect(await share()).toMatchObject({ decision: "closer-look", say: expect.stringMatching(/^Worth a closer look: /) });
  st.call = "buy";
  expect(await share()).toMatchObject({ decision: "strong" });
  st.over = { decision: "strong", headline: "A strong candidate: buy it", done: { ...ALL_DONE, pageRead: false } };
  expect(await share()).toMatchObject({ decision: "closer-look" });
  st.over = { decision: "strong", headline: "A strong candidate: buy it", open: ["the seller hasn't shown the title"] };
  expect(await share()).toMatchObject({ decision: "closer-look" });
});

/** A lower-mileage car's early check (`leadOffer`) is kept like any other, and sends him no note of its own. */
import { beforeEach, expect, it, vi } from "vitest";
import { ALL_DONE, deepOk, withReport } from "@/lib/searches/fixtures/deep-ok";
import type { Turn } from "@/lib/searches/deep-plan";
import type { Reviewed } from "@/lib/searches/review";

const st = vi.hoisted(() => ({ why: "ready", rows: [] as unknown[], pushed: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string) =>
      fn === "collector_searches" ? { data: [{ id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, min_year: 2013, max_year: 2017, max_price: 15_000, seller: "all", clean_title: false, zip: "08540", active: true }], error: null }
        : fn.startsWith("collector_found") ? { data: st.rows, error: null } : { data: null, error: { message: "not here" } },
  }),
}));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2016, make: "TOYOTA", model: "Camry" }])) }));
vi.mock("@/lib/usage", async (orig) => ({ ...(await orig<typeof import("@/lib/usage")>()), deepBudget: async () => ({ left: 1, why: null, note: "n" }) }));
vi.mock("@/lib/searches/deep-check", () => ({
  deepCheck: async (r: Reviewed) => {
    const d = deepOk(r, new Date(), { done: ALL_DONE });
    return { result: d, report: { key: d.key, call: "buy-if" } };
  },
}));
vi.mock("@/lib/searches/deep-plan", async (orig) => {
  const real = await orig<typeof import("@/lib/searches/deep-plan")>();
  return { ...real, deepTurns: (i: never) => real.deepTurns(i).map((t) => ({ ...t, why: st.why as Turn["why"] })) };
});
vi.mock("@/lib/buyer-report/clean", () => ({ cleanReport: (r: unknown) => r ?? null }));
vi.mock("@/lib/buyer-report/note", () => ({ reportNote: () => (st.pushed++, {}) }));
vi.mock("@/lib/buyer-report/report", async (orig) => ({ ...(await orig<typeof import("@/lib/buyer-report/report")>()), fitReport: (r: unknown) => r }));
vi.mock("@/lib/push/run", async (orig) => ({ ...(await orig<object>()), pushItems: async () => (st.pushed++, { added: 1 }) }));

const { POST } = await import("./route");
const url = "https://www.facebook.com/marketplace/item/9001/";
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
beforeEach(() => {
  st.pushed = 0;
  st.rows = [withReport({
    id: 1, search_id: 1, url, source: "facebook", vin: "4T1BD1FK0GU186259", price: 11_250, prices: [{ p: 11_250, at: ago(1) }], first_seen: ago(60), last_seen: ago(1),
    track: { status: null, quote: null, note: "", at: ago(50), history: "clean" },
    car: { id: "f1", source: "you", vin: "4T1BD1FK0GU186259", year: 2016, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price: 11_250, miles: 81_500, feesIncluded: null, color: null, dealer: null, city: "Newark", state: "NJ", lat: null, lng: null, url, carfaxUrl: null, cleanTitle: true, accident: null, daysListed: 10, seller: "private" },
  } as unknown as Reviewed)];
});

it.each([["ready", 1, undefined], ["miles", 0, "miles"]])("a %s check: notes sent, and the lane it's counted in", async (why, notes, lane) => {
  st.why = why;
  const body = { key: `vvc_${"a".repeat(48)}`, op: "deep", fits: [], done: [], deep: [], today: 0, today_paid: 0, page: { url, text: "words", links: [], photos: [] } };
  const got = await (await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify(body) }))).json();
  expect(got.result).toMatchObject({ url });
  expect(got.result.lane).toBe(lane);
  expect(got.result.report.saved).toBe(notes ? true : undefined);
  expect(st.pushed > 0).toBe(notes > 0);
});

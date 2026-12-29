/**
 * The nationwide profile's night audit and its pause through the collector's own route: a planted wrong pick, a pause
 * that outlives its request, another account's rows, a night that takes several requests, and nothing at all with the
 * profile off. The database is played in memory; no network, no AI, nothing sent.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanAudit } from "@/lib/profile/audit-report";
import type { Guard } from "@/lib/profile/guard";
import { built, DOCUMENTED, NOW } from "@/lib/profile/fixtures/raw-car";
import { profileSearchInput } from "@/lib/profile/policy";
import { deepOk } from "@/lib/searches/fixtures/deep-ok";
import type { Reviewed } from "@/lib/searches/review";
import { vinCheckDigit } from "@/lib/vin";

type Row = { id: number; search_id: number; user_id?: string; url: string; vin: string; price: number; car: Record<string, unknown> } & Record<string, unknown>;
const st = vi.hoisted(() => ({ marker: true, rows: [] as unknown[], told: null as unknown, stored: undefined as unknown, rules: null as unknown, rulesFail: false, saved: [] as Record<string, unknown>[], calls: [] as string[], due: [] as unknown[], done: [] as number[], search: {} as Record<string, unknown>, slow: 0, ai: 0 }));
vi.mock("web-push", () => ({ default: { setVapidDetails: () => {}, sendNotification: async () => { st.calls.push("SENT"); } } }));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("@/lib/fuel/client", () => ({ getFuelPrices: async () => ({ regular: 3.1 }) }));
vi.mock("@/lib/ai/client", async (orig) => ({ ...(await orig<typeof import("@/lib/ai/client")>()), aiJson: async () => { st.ai++; return { ok: false, reason: "busy" }; } }));
vi.mock("@/lib/searches/vin-info", () => ({
  vinInfo: async (vins: string[]) => Object.fromEntries(vins.map((v) => [v, { valid: true, status: "decoded", year: 2015, make: "TOYOTA", model: "Camry", decoded: { vin: v, year: 2015, make: "TOYOTA", model: "Camry", trim: "XLE", body: "Sedan/Saloon", doors: 4, driveType: null, transmission: "Continuously Variable Transmission (CVT)", transmissionKind: "automatic", fuel: "Gasoline", curbWeightLb: null, displacementL: 2.5, cylinders: 4, electrification: "Strong HEV (Hybrid Electric Vehicle)", errorCode: "0", errorText: "0 - VIN decoded clean", clean: true } }])),
}));
// A made-up rating and a one-line service schedule stand in for the real ones, to have a pick to audit.
vi.mock("@/lib/profile/stamp", async (orig) => {
  const real = await orig<typeof import("@/lib/profile/stamp")>();
  return { stampFor: (s: Parameters<typeof real.stampFor>[0]) => { const f = real.stampFor(s); return f && ((...a: Parameters<typeof f>) => ({ ...f(...a), spec: { ...f(...a).spec, mpg: { low: 41, high: 41, ids: [36_340], open: [] }, noMpg: null }, schedule: { source: "https://example.com/schedule", items: [{ id: "oil", label: "Oil change", miles: 10_000, months: null }] } })); } };
});
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      st.calls.push(fn);
      const ok = (data: unknown) => ({ data, error: null });
      const camry = { id: 1, name: "Camry", make: "Toyota", model: "Camry", hybrid: true, min_year: 2013, max_year: 2017, max_price: 14_500, seller: "all", clean_title: false, zip: "08540", active: true };
      if (fn === "collector_searches") return ok(st.marker ? [st.search] : [camry]);
      if (fn === "collector_found" || fn === "collector_found_page") return ok((st.rows as Row[]).filter((r) => (st.marker ? 9 : 1) === args.p_search && r.id > ((args.p_after as number) ?? 0)));
      if (fn === "collector_rules") return st.rulesFail ? { data: null, error: { message: "timeout" } } : ok({ known: true, rules: st.rules, patient: null });
      if (fn === "collector_found_twins") return ok([]);
      if (fn === "collector_guard" && st.stored !== undefined) return ok({ known: true, guard: st.stored });
      if (fn === "collector_add_run") { st.saved.push(args.p_report as Record<string, unknown>); return ok(1); }
      if (fn === "collector_push_devices") return ok([{ id: "d", endpoint: "https://fcm.googleapis.com/fcm/send/a", p256dh: "p", auth: "a", tz: "America/New_York" }]);
      if (fn === "collector_push_due") return ok(st.due.filter((d) => !st.done.includes((d as { id: number }).id)));
      if (fn === "collector_push_done") { st.done.push(...((args.p_sent as number[]) ?? [])); return ok(null); }
      if (fn === "collector_push_unread") return ok(0);
      if (fn === "collector_outbox_told") return st.told ? ok(st.told) : ok([]);
      if (fn === "collector_outbox_mark") return ok(true);
      if (fn === "collector_outbox_add") return ok(1);
      if (fn === "api_usage_total") return ok([{ provider: "marketcheck", calls: 12 }]);
      return { data: null, error: { code: "PGRST202", message: "not here" } };
    },
  }),
}));
process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "p";
process.env.VAPID_PRIVATE_KEY = "k";
const { POST } = await import("./route");

const vin = (n: number) => { const v = `4T1BD1FK0FU${200_000 + n}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); };
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
/** The documented car (or a plain one like it) as the database stores it. */
function row(n: number, price: number, history: object | null = null): Row {
  const url = `https://dealer${n}.example.com/car/${n}`, v = vin(n);
  return { id: n, search_id: 9, url, source: "dealer", vin: v, price, prices: [{ p: price, at: ago(1) }], first_seen: ago(48), last_seen: ago(1), track: null,
    car: { id: `c${n}`, source: "you", vin: v, year: 2015, make: "Toyota", model: "Camry", trim: "XLE", hybrid: true, price, miles: 45_000 + n * 7, feesIncluded: true, color: null, dealer: `Dealer ${n}`, city: "Trenton", state: "NJ", lat: 40.35, lng: -74.66, url, listedDate: null, accident: null, cleanTitle: null, seller: "dealer", ...(history ? { history: { ...history, vin: v, channel: "history-section" } } : {}) } };
}
const facts = built(DOCUMENTED).ctx.reports![0].facts;
const DEEP = () => { const r = st.rows[0] as Row; return deepOk({ ...r, alsoOn: [] } as unknown as Reviewed, ago(0.5)); };
const ask = async (o: object) => {
  const r = await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: `vvc_${"c".repeat(48)}`, deep: [DEEP()], since: ago(1), ...o }) }));
  return { status: r.status, ...(await r.json()) };
};
type Night = { status: number; more?: true; done?: true; step?: object; audit?: unknown; guard?: Guard | null; memo?: object; settled?: string[]; open?: { url: string }[] };
/** A whole night, as the PC carries it. */
async function night(first: object = {}): Promise<Night> {
  let got: Night = await ask({ op: "audit", ...first });
  for (let k = 0; got.more && k < 20; k++) got = await ask({ op: "audit", ...first, step: got.step, guard: got.guard, settled: got.settled });
  return got;
}
const runOp = (o: object = {}, report: object = {}) => ask({ op: "run", ...o, report: { pages: [{ search: "Nationwide", where: "cars.com", read: 3, fit: 1 }], fits: [], deep: [DEEP()], ...report } });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  const p = profileSearchInput("08540");
  st.search = { id: 9, name: p.name, make: p.make, model: p.model, hybrid: p.hybrid, min_year: p.minYear, max_year: p.maxYear, max_price: p.maxPrice, max_miles: p.maxMiles, max_per_year: p.maxPerYear, seller: p.seller, clean_title: p.cleanTitle, zip: "08540", active: true };
  Object.assign(st, { marker: true, told: null, stored: undefined, rules: null, rulesFail: false, saved: [], calls: [], due: [], done: [], ai: 0, rows: [row(1, 12_900, facts), ...[14_000, 14_300, 14_600, 14_900, 15_200, 15_500, 15_800].map((x, k) => row(k + 20, x))] });
});

describe("a night with nothing wrong", () => {
  it("replays the pick, says what it couldn't look at, and pauses nothing", async () => {
    const got = await night();
    const a = cleanAudit(got.audit)!;
    expect(a.metrics.best).toBe(1);
    expect(got.guard).toBeNull();
    expect(a.counts.tallies.pick).toMatchObject({ planned: 1, replayed: 1, reread: 0, wrong: 0 });
    expect(a.counts.findings.filter((f) => f.kind === "false-best")).toEqual([]);
    expect(a.gaps.join(" ")).toMatch(/table isn't set up/);
    expect(got.open!.map((o) => o.url)).toContain("https://dealer1.example.com/car/1");
    // The AI was asked and didn't answer: the code's own look stands, and says so.
    expect(a.skeptic[0].by).toMatch(/^Code only/);
    expect(st.calls).not.toContain("SENT");
  });
  it("the stored report keeps it, inside its room", async () => {
    const got = await night();
    await runOp({ guard: got.guard }, { audit: got.audit, guard: got.guard });
    expect(cleanAudit(st.saved[0].audit)!.metrics.best).toBe(1);
    expect(st.saved[0].guard).toBeNull();
  });
});

describe("a planted mistake", () => {
  const page = { url: "https://dealer1.example.com/car/1", status: 200, title: "2015 Toyota Camry XLE Hybrid", h1: "2015 Toyota Camry XLE Hybrid", n: 4_000, main: `2015 Toyota Camry XLE Hybrid\nVIN: ${vin(1)}\nPrice: $12,900\nMileage: 45,007 miles\nTitle: Salvage\nAccidents: 2 accidents reported\n${"Heated seats, sunroof, one key. ".repeat(20)}`, at: ago(0.2) };
  it("a pick whose own page tells of a salvage title stops the profile, and the pause outlives the request, the PC's file and the day", async () => {
    // Chosen yesterday, opened again tonight.
    const got = await night({ memo: { picks: [{ key: vin(1), url: page.url, at: ago(20), price: 12_900 }], bad: {}, out: {} }, pages: [page] });
    expect(got.guard?.trips[0]).toMatchObject({ trigger: "false-best", live: true });
    const run = await runOp({ guard: got.guard }, { guard: got.guard, audit: got.audit });
    expect(run.paused).toMatch(/^Paused: a car was recommended/);
    // The next request carries nothing: the stored report still says it.
    st.stored = (st.saved[0] as { guard: unknown }).guard;
    expect((await runOp()).paused).toMatch(/^Paused/);
    expect((await runOp({ guard: null })).paused).toMatch(/^Paused/);
    // Only his own "go on" for this very pause lifts it, and only when his rules can be read.
    st.rules = { guardOk: { id: "0".repeat(16), at: ago(0) } };
    expect((await runOp()).paused).toMatch(/^Paused/);
    st.rules = { guardOk: { id: got.guard!.id, at: ago(-1) } };
    expect((await runOp()).paused).toBeUndefined();
  });
  it("while paused good news is held and never sent; what's on file stays", async () => {
    st.due = [{ id: 1, kind: "urgent", title: "Passed every check: 2015 Toyota Camry Hybrid XLE, $12,900", lines: [], url: page.url, created_at: ago(0.1) }];
    await ask({ op: "flush" });
    expect(st.calls).toContain("SENT");
    Object.assign(st, { calls: [], done: [] });
    st.stored = { id: "a".repeat(16), at: ago(3), release: null, trips: [{ id: "b".repeat(16), trigger: "false-best", text: "x", live: true }] };
    await ask({ op: "flush" });
    expect(st.calls).not.toContain("SENT");
    const before = JSON.stringify(st.rows);
    expect((await night()).guard).not.toBeUndefined();
    expect(JSON.stringify(st.rows)).toBe(before);
  });
  it("a car whose clean history came from a reader that broke isn't recommended, and the stored row stays whole", async () => {
    const q = [{ source: "dealer", field: "history", since: ago(24), why: "x" }];
    const before = JSON.stringify(st.rows);
    const a = cleanAudit((await night({ quarantine: q })).audit)!;
    expect(a.metrics.best).toBe(0);
    expect(a.quarantine).toMatchObject([{ source: "dealer", field: "history" }]);
    expect(JSON.stringify(st.rows)).toBe(before);
    // Its bad news still counts.
    st.rows = [row(1, 12_900, { ...facts, title: "branded" }), ...(st.rows as Row[]).slice(1)];
    expect(cleanAudit((await night({ quarantine: q })).audit)!.metrics.reasons.map((r) => r.code)).toContain("branded");
  });
  it("another account's rows behind one key pause it at once", async () => {
    st.rows = (st.rows as Row[]).map((r, k) => ({ ...r, user_id: k ? "owner-a" : "owner-b" }));
    expect((await night()).guard?.trips.map((t) => t.trigger)).toContain("other-owner");
    st.rows = (st.rows as Row[]).map((r) => ({ ...r, user_id: "owner-a" }));
    expect((await night()).guard).toBeNull();
  });
  it("a sent guard that can't be read is a pause, not none", async () => {
    expect((await runOp({ guard: "broken" })).paused).toMatch(/^Paused/);
  });
});

describe("when something can't be read or isn't on", () => {
  it("without his rules nothing is audited, and nothing is called right", async () => {
    st.rulesFail = true;
    expect(await ask({ op: "audit" })).toMatchObject({ status: 503 });
  });
  it("profile off: no audit, no pause, and no question about either", async () => {
    st.marker = false;
    expect(await ask({ op: "audit" })).toEqual({ status: 200, off: true });
    const run = await runOp({ guard: "broken" }, { guard: "broken", audit: { rev: 1 } });
    expect(run).not.toHaveProperty("paused");
    expect(st.calls).not.toContain("collector_guard");
    expect(st.saved[0]).not.toHaveProperty("guard");
    expect(st.saved[0]).not.toHaveProperty("audit");
  });
  it("a night cut short goes on where it stopped, with the counts it had", async () => {
    const whole = cleanAudit((await night()).audit)!;
    const plan = [{ kind: "pick", key: vin(1), url: null, at: null, price: null }];
    const step = { day: NOW.toISOString().slice(0, 10), plan, next: 1, counts: { ...whole.counts, tallies: { ...whole.counts.tallies, pick: { ...whole.counts.tallies.pick, unaudited: 5 } } } };
    const got = await ask({ op: "audit", step });
    expect(got.done).toBe(true);
    expect(cleanAudit(got.audit)!.counts.tallies.pick.unaudited).toBe(5);
  });
});

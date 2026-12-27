import { beforeEach, describe, expect, it, vi } from "vitest";
import { A1, B1, obs, URL_ } from "@/lib/searches/replay/fixtures";
import { apply, arrival, fakeDecode, SEARCHES } from "@/lib/searches/replay/harness";

// Supabase faked at its client: every function the op calls is recorded; NHTSA faked at vinInfo. No network.
const db = vi.hoisted(() => ({ calls: [] as string[], found: new Map<number, unknown[]>(), unreadable: null as number | null, known: true }));
const search = (s: (typeof SEARCHES)["A"]) => ({ id: s.id, name: s.name, make: s.make, model: s.model, active: true });
vi.mock("@/lib/supabase/server", () => ({
  createSupabase: async () => ({
    rpc: async (fn: string, args: { p_search?: number }) => {
      db.calls.push(fn);
      if (fn === "collector_searches") return { data: db.known ? [search(SEARCHES.A), search(SEARCHES.B)] : [], error: null };
      if (fn === "collector_found") return args.p_search === db.unreadable ? { data: null, error: { code: "x" } } : { data: db.found.get(args.p_search!) ?? [], error: null };
      throw new Error(`the digest check called ${fn}`);
    },
  }),
}));
vi.mock("@/lib/deal/history-link-fetch", () => ({ dealerPage: async () => null }));
vi.mock("@/lib/searches/vin-info", () => ({ vinInfo: async (vins: string[]) => fakeDecode(vins) }));

const { POST } = await import("./route");
const KEY = `vvc_${"a".repeat(48)}`;
const post = async (body: object) => {
  const r = await POST(new Request("https://vinverdict.example/api/collector", { method: "POST", body: JSON.stringify({ key: KEY, op: "digest", ...body }) }));
  return { status: r.status, body: (await r.json()) as { digest?: { url: string; state: string; line: string | null }[]; error?: string } };
};
const items = [{ url: URL_.A1, price: 14_800, kind: "recommend" }, { url: URL_.B1, price: 13_600, kind: "recommend" }];

beforeEach(() => {
  const st = apply(arrival([obs(A1), obs(B1)]));
  db.found = new Map([SEARCHES.A, SEARCHES.B].map((s) => [s.id, [...st.rows.get(s.id)!.values()]]));
  Object.assign(db, { calls: [], unreadable: null, known: true });
});

describe("the collector's digest op", () => {
  it("answers each waiting note and only reads", async () => {
    const { status, body } = await post({ items });
    expect(status).toBe(200);
    expect(body.digest!.map((x) => x.url)).toEqual([URL_.A1, URL_.B1]);
    expect(body.digest![1]).toMatchObject({ state: "dropped", line: null });
    expect(new Set(db.calls)).toEqual(new Set(["collector_searches", "collector_found"]));
  });
  it("one search that can't be read: nothing is confirmed", async () => {
    db.unreadable = SEARCHES.B.id;
    expect((await post({ items })).body.digest!.map((x) => x.state)).toEqual(["unconfirmed", "unconfirmed"]);
  });
  it("no key, an unknown key, not a list: refused", async () => {
    expect((await post({ key: undefined, items })).status).toBe(401);
    expect((await post({ items: "x" })).status).toBe(400);
    db.known = false;
    expect((await post({ items })).status).toBe(401);
  });
});

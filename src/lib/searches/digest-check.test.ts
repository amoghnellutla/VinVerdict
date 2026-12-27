import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanDigest, digestCheck, DIGEST_MAX, type DigestAsk } from "./digest-check";
import { A1, B1, obs, URL_ } from "./replay/fixtures";
import { apply, arrival, at, surfaces, type Ev } from "./replay/harness";
import type { Reviewed } from "./review";
import { backing } from "./run-view";

// The board's verdict: the real one, unless a test sets it (so these tests hold whatever the rule asks for).
const board = vi.hoisted(() => ({ backs: false, no: null as string | null }));
vi.mock("./run-view", async (orig) => {
  const real = await orig<typeof import("./run-view")>();
  return { ...real, backing: (urls: string[], r: Reviewed[], ...o: []) => (board.backs ? new Map() : board.no ? new Map(urls.map((u) => [u, { why: board.no!, wait: false }])) : real.backing(urls, r, ...o)) };
});
beforeEach(() => {
  Object.assign(board, { backs: false, no: null });
});

/** Every active search's rows after these events, reviewed as the collector route does. */
const rows = (evs: Ev[], now = at("12:00")): Reviewed[] => {
  const x = surfaces(apply(arrival(evs)), { now: new Date(now) });
  return [...x.reviewed.A, ...x.reviewed.B];
};
const ask = (o: Partial<DigestAsk> = {}): DigestAsk => ({ url: URL_.A1, price: 14_800, kind: "recommend", ...o });
const one = (o: Partial<DigestAsk>, reviewed: Reviewed[] | null) => digestCheck([ask(o)], reviewed)[0];

describe("a note waiting on the PC, checked right before it's sent", () => {
  it("a car the board still backs goes in today's words and price, with a title from a record", () => {
    board.backs = true;
    const a = one({ price: 14_900 }, rows([obs(A1)]));
    expect(a).toMatchObject({ state: "backed", price: 14_800 });
    expect(a.line).toMatch(/^(Great deal|Good deal|Worth a look): 2020 Camry Hybrid LE, \$14,800, 90k mi, clean title/i);
    expect(a.line).not.toMatch(/seller says/);
  });

  it("backed even so, a title only the seller calls clean isn't called clean", () => {
    board.backs = true;
    const a = one({ url: URL_.B1, price: 13_600 }, rows([obs(B1)]));
    expect(a.state).toBe("backed");
    expect(a.line).not.toMatch(/clean/i);
  });

  it("the verdict is the board's own (`backing`), whatever its rule is (a rule added to decide() is inherited)", () => {
    const r = rows([obs(A1)]);
    const v = backing([URL_.A1], r).get(URL_.A1);
    expect(one({}, r).state).toBe(!v ? "backed" : v.wait ? "unconfirmed" : "dropped");
    board.no = "Not recommended now: a check is missing";
    expect(one({}, r)).toMatchObject({ state: "dropped", reason: board.no, line: null });
  });

  it("the Dec 25 note: a clean title only in the ad, no accident history: dropped as a recommendation, with why", () => {
    const a = one({ url: URL_.B1, price: 13_600 }, rows([obs(B1)]));
    expect(a).toMatchObject({ state: "dropped", line: null, price: null });
    expect(a.reason).toMatch(/^Not recommended now: /);
  });

  it("the same car queued as 'To check' still says what's missing, never that its title is clean", () => {
    const a = one({ url: URL_.B1, price: 13_600, kind: "check" }, rows([obs(B1)]));
    expect(a.state).toBe("backed");
    expect(a.line).toMatch(/^To check: 2020 Camry Hybrid LE, \$13,600, 88k mi, /);
    expect(a.line).not.toMatch(/clean title/i);
  });

  it("the price went up by $100 or more, he passed on it, it's gone, or no search holds it: dropped", () => {
    const up = rows([obs(A1), obs({ ...A1, price: 14_950, observed: at("09:00") })]);
    expect(one({}, up)).toMatchObject({ state: "dropped", reason: "The price went up since this note: $14,800 then, $14,950 now" });
    const pass: Ev = { kind: "track", search: "A", url: URL_.A1, arrives: at("09:00"), track: { status: "passed" } };
    expect(one({}, rows([obs(A1), pass]))).toMatchObject({ state: "dropped", reason: "You marked it not interested" });
    const gone = rows([obs(A1)]).map((r) => ({ ...r, gone: { url: r.url, at: at("10:00"), signal: "This listing isn't available anymore" } }) as unknown as Reviewed);
    expect(one({}, gone).state).toBe("dropped");
    expect(one({}, [])).toMatchObject({ state: "dropped", reason: "No longer among the cars that fit your searches" });
  });

  it("an offer not read in the last 24 hours isn't backed", () => {
    expect(one({}, rows([obs(A1)], at("12:00", 2))).state).not.toBe("backed");
  });

  it("what can't be read is unconfirmed, never backed: a search's rows, NHTSA's answer", () => {
    for (const kind of ["recommend", "check"] as const) {
      expect(one({ kind }, null)).toMatchObject({ state: "unconfirmed", line: null });
      const silent = rows([obs(A1)]).map((r) => ({ ...r, vinStatus: "no-answer", flags: r.flags.filter((f) => !/VIN/.test(f.text)) }) as unknown as Reviewed);
      expect(one({ kind }, silent)).toMatchObject({ state: "unconfirmed", line: null });
    }
  });

  it("every item gets its own answer, in order", () => {
    const got = digestCheck([ask({ url: URL_.B1, price: 13_600 }), ask({ url: "https://x.example/1" }), ask()], rows([obs(A1), obs(B1)]));
    expect(got.map((x) => x.url)).toEqual([URL_.B1, "https://x.example/1", URL_.A1]);
    expect(digestCheck([], [])).toEqual([]);
  });
});

describe("what the PC may ask", () => {
  it("strict fields; one bad item doesn't cost the others", () => {
    const ok = ask();
    const bad = [null, 3, "x", {}, { ...ok, url: "http://x.example/1" }, { ...ok, url: "javascript:alert(1)" }, { ...ok, url: "https://" }, { ...ok, url: `https://x.example/${"a".repeat(1_000)}` },
      { ...ok, price: "14800" }, { ...ok, price: 0 }, { ...ok, price: 9.5 }, { ...ok, price: 2_000_000 }, { ...ok, kind: "shared" }, { ...ok, kind: undefined }];
    expect(cleanDigest([...bad, { ...ok, extra: "dropped" }, ok])).toEqual([ok]);
  });
  it("not a list: refused; at most 40", () => {
    for (const x of [undefined, null, {}, "x"]) expect(cleanDigest(x)).toBeNull();
    expect(cleanDigest(Array.from({ length: 60 }, (_, i) => ask({ url: `https://x.example/${i}` })))).toHaveLength(DIGEST_MAX);
  });
});

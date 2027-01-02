/**
 * NHTSA's batch decode past the first 60 cars (release review of df3fd7a, VIN positions 60, 61, 141 and 151): every
 * position is asked, a failed or late batch is "no answer" for its own cars only, and the next run asks those again.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { vinCheckDigit } from "@/lib/vin";

const { batches, fail } = vi.hoisted(() => ({ batches: [] as string[][], fail: { on: new Set<number>(), how: "reject" as "reject" | "hang" | "refuse" } }));
vi.mock("@/lib/nhtsa/client", () => ({
  decodeVinBatch: async (vins: string[]) => {
    const n = batches.push(vins) - 1;
    if (fail.on.has(n)) return fail.how === "hang" ? new Promise(() => {}) : Promise.reject(Object.assign(new Error("NHTSA"), { status: fail.how === "refuse" ? 403 : 503 }));
    return Object.fromEntries(vins.map((v) => [v, { year: 2015, make: "Toyota", model: "Camry" }]));
  },
}));
import { vinInfo } from "./vin-info";

/** 160 VINs with correct check digits, already in the order the decoder sorts them into. */
const VINS = Array.from({ length: 160 }, (_, i) => {
  const v = `4T1BD1FK0FU${String(100_001 + i)}`;
  return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);
}).sort();
const at = (position: number) => VINS[position - 1];

beforeEach(() => {
  batches.length = 0;
  fail.on = new Set();
  fail.how = "reject";
});

describe("a long list of VINs", () => {
  it("positions 60, 61, 141 and 151 are all decoded, 50 to a request", async () => {
    const r = await vinInfo(VINS, 200);
    for (const p of [1, 60, 61, 141, 151, 160]) expect(r[at(p)], String(p)).toMatchObject({ valid: true, status: "decoded", model: "Camry" });
    expect(batches.map((b) => b.length)).toEqual([50, 50, 50, 10]);
  });

  it("refused by NHTSA: it stops asking after one round, unless some of them still came from the cache", async () => {
    const many = Array.from({ length: 900 }, (_, i) => { const v = `4T1BD1FK0FU${200_001 + i}`; return v.slice(0, 8) + vinCheckDigit(v) + v.slice(9); });
    fail.on = new Set(Array.from({ length: 99 }, (_, k) => k));
    fail.how = "refuse";
    expect(Object.values(await vinInfo(many, Infinity, 5_000, true)).every((x) => x.status === "no-answer")).toBe(true);
    expect(batches).toHaveLength(8);
    batches.length = 0;
    fail.on.delete(3);
    await vinInfo(many, Infinity, 5_000, true);
    expect(batches).toHaveLength(16);
  });

  it.each(["reject", "hang"] as const)("the second batch fails (%s): only its cars get no answer, and the next run finishes them", async (how) => {
    fail.on = new Set([1]);
    fail.how = how;
    const r = await vinInfo(VINS, 200, 50);
    expect(r[at(60)]).toEqual({ valid: true, status: "no-answer" });
    expect(r[at(61)]).toEqual({ valid: true, status: "no-answer" });
    expect(r[at(141)].status).toBe("decoded");
    expect(r[at(151)].status).toBe("decoded");
    fail.on = new Set();
    const next = await vinInfo(VINS, 200, 50);
    expect(Object.values(next).every((x) => x.status === "decoded")).toBe(true);
  });

  it("past the limit a VIN isn't in the answer at all: the page asks for up to 200", async () => {
    const r = await vinInfo(VINS, 60);
    expect(r[at(60)].status).toBe("decoded");
    expect(r[at(61)]).toBeUndefined();
  });

  it("a VIN with a wrong check digit is never sent", async () => {
    const bad = `${at(1).slice(0, 8)}${at(1)[8] === "1" ? "2" : "1"}${at(1).slice(9)}`;
    expect((await vinInfo([bad]))[bad]).toEqual({ valid: false, status: "invalid" });
    expect(batches.flat()).not.toContain(bad);
  });
});

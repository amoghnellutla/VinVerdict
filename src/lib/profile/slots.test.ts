import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { claimSlot, finishSlot, listSlots, nextSlot, renewSlot, slotId, slotNow, slotsBetween, slotTime, type Db } from "./slots";
import { slotsModel } from "./slots.model";

const H = "a".repeat(64);
const at = (s: string) => new Date(s);
const setup = (start: string) => {
  const clock = { now: Date.parse(start) };
  const m = slotsModel(clock);
  return { ...m, clock, later: (min: number) => { clock.now += min * 60_000; }, claim: (w: "pc" | "cloud", token: number | null = null) => claimSlot(m.db, H, w, token, new Date(clock.now)) };
};
const token = (c: Awaited<ReturnType<typeof claimSlot>>) => (c.ok ? c.token : 0);

describe("slots", () => {
  it("are the policy's UTC hours, whatever New York's clock does", () => {
    // New York moved its clock on 2026-03-08 and 2026-11-01.
    for (const day of ["2026-03-08", "2026-11-01"]) {
      const got: string[] = [];
      for (let t = Date.parse(`${day}T00:00:00Z`); t < Date.parse(`${day}T00:00:00Z`) + 86_400_000; t += 600_000) {
        const id = slotId(slotNow(new Date(t)));
        if (got.at(-1) !== id) got.push(id);
      }
      expect(got).toEqual([0, 6, 12, 18].map((h) => `${day}T${String(h).padStart(2, "0")}Z`));
    }
  });
  it("name and read back, and refuse an hour that isn't one", () => {
    expect(slotTime("2026-12-28T06Z")?.toISOString()).toBe("2026-12-28T06:00:00.000Z");
    for (const bad of ["2026-12-28T07Z", "2026-13-28T06Z", "2026-02-30T06Z", "x"]) expect(slotTime(bad)).toBeNull();
    expect(slotId(nextSlot(at("2026-12-31T18:00:00Z")))).toBe("2027-01-01T00Z");
  });
  it("count the ones that passed while the PC was off", () => {
    expect(slotsBetween(at("2026-12-28T06:10:00Z"), at("2026-12-29T07:00:00Z")).map(slotId)).toEqual(["2026-12-28T12Z", "2026-12-28T18Z", "2026-12-29T00Z"]);
    expect(slotsBetween(at("2026-12-28T06:10:00Z"), at("2026-12-28T11:59:00Z"))).toEqual([]);
  });
});

describe("one coordinator per slot (a model of the SQL, not a database)", () => {
  it("the second machine is refused while the lease is live", async () => {
    const s = setup("2026-12-28T06:01:00Z");
    expect((await s.claim("pc")).ok).toBe(true);
    s.later(5);
    expect(await s.claim("cloud")).toMatchObject({ ok: false, why: "busy" });
  });
  it("a PC that crashed carries on at once with its own old token, from its watermark", async () => {
    const s = setup("2026-12-28T06:01:00Z");
    const a = token(await s.claim("pc"));
    expect(await renewSlot(s.db, H, a, { pages: 9 })).toBe(true);
    s.later(2);
    expect(await s.claim("pc")).toMatchObject({ ok: false, why: "busy" });
    const b = await s.claim("pc", a);
    expect(b).toMatchObject({ ok: true, watermark: { pages: 9 } });
    expect(token(b)).toBeGreaterThan(a);
    expect(await renewSlot(s.db, H, a, null)).toBe(false);
  });
  it("PC asleep, then the cloud, then the PC: the PC does the rest, and the cloud's late write is refused", async () => {
    const s = setup("2026-12-28T06:40:00Z");
    const cloud = token(await s.claim("cloud"));
    s.later(3);
    const pc = await s.claim("pc");
    expect(pc.ok).toBe(true);
    expect((await s.db.rpc("profile_add", { p_token: cloud })).data).toBe(-2);
    expect((await s.db.rpc("profile_add_run", { p_token: cloud })).data).toBe(false);
    expect(await finishSlot(s.db, H, cloud, true, {})).toBe(false);
    expect((await s.db.rpc("profile_add", { p_token: token(pc) })).data).toBe(1);
    expect(await finishSlot(s.db, H, token(pc), true, { n: 1 })).toBe(true);
    expect(await s.claim("cloud")).toMatchObject({ ok: false, why: "done" });
    expect(s.writes.every((w) => w.token === token(pc))).toBe(true);
  });
  it("the cloud's slot is only ever partial, and the PC may still do it", async () => {
    const s = setup("2026-12-28T12:40:00Z");
    await finishSlot(s.db, H, token(await s.claim("cloud")), true, { cloud: 1 });
    expect((await listSlots(s.db, H)).rows![0].state).toBe("partial");
    expect(await s.claim("cloud")).toMatchObject({ ok: false, why: "partial" });
    expect(await s.claim("pc")).toMatchObject({ ok: true, watermark: { cloud: 1 } });
  });
  it("a machine cut off in one slot can't write once the next has started", async () => {
    const s = setup("2026-12-28T06:01:00Z");
    const old = token(await s.claim("pc"));
    s.later(6 * 60);
    const now = await s.claim("cloud");
    expect(now.ok).toBe(true);
    expect((await s.db.rpc("profile_add", { p_token: old })).data).toBe(-2);
  });
  it("without the SQL nothing is claimed, and an outage isn't called that", async () => {
    const none: Db = { rpc: async () => ({ data: null, error: { code: "PGRST202" } }) };
    const down: Db = { rpc: async () => ({ data: null, error: { code: "57014" } }) };
    expect(await claimSlot(none, H, "pc", null)).toMatchObject({ ok: false, why: "not-set-up" });
    expect(await claimSlot(down, H, "cloud", null)).toMatchObject({ ok: false, why: "unreachable" });
    expect(await listSlots(none, H)).toEqual({ rows: null, setUp: false });
  });
});

describe("the SQL file", () => {
  const sql = readFileSync("supabase/migrations/20261228_slots.sql", "utf8").replace(/\r\n/g, "\n");
  const names = [...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((m) => m[1]);
  it("keeps every function's search path empty and takes it from everyone first", () => {
    expect(names).toHaveLength(10);
    expect(sql.match(/security definer\nset search_path = ''/g)).toHaveLength(10);
    for (const n of names) expect(sql).toMatch(new RegExp(`revoke all on function public\\.${n}\\([^)]*\\) from public, anon, authenticated;`));
  });
  it("never lets a caller reach the helpers", () => {
    for (const n of ["profile_key_owner", "profile_lock", "profile_token_ok"]) expect(sql).not.toMatch(new RegExp(`grant execute on function public\\.${n}\\(`));
  });
  it("checks the token in the same transaction as every write", () => {
    for (const n of ["profile_slot_renew", "profile_slot_finish", "profile_add", "profile_add_run"]) {
      const body = sql.slice(sql.indexOf(`function public.${n}(`)).split("$$")[1];
      expect(body.indexOf("profile_lock(")).toBeGreaterThan(0);
      expect(body.indexOf("profile_token_ok(")).toBeGreaterThan(body.indexOf("profile_lock("));
    }
  });
  it("only adds: nothing is dropped but its own policies", () => {
    expect(sql.match(/^drop .*$/gm)!.every((l) => /^drop policy if exists "profile_slots: /.test(l))).toBe(true);
    expect(sql).not.toMatch(/alter table public\.(?!profile_slots)/);
  });
});

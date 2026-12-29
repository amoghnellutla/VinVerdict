/** The nationwide switch: owner only, one marker search ever, and a pause that leaves none running. A store in memory. */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = { id: number; active: boolean; zip: string | null } & Record<string, unknown>;
const st = vi.hoisted(() => ({ user: null as { id: string } | null, n: 0, rows: [] as unknown[], next: 1, fail: false, spy: [] as string[], beforeCreate: null as null | (() => void) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/plan/entitlements", () => ({ ownerAccount: async () => st.user }));
vi.mock("@/lib/searches/store", () => {
  const rows = () => st.rows as Row[];
  const ok = (value: unknown = null) => ({ ok: true, value });
  return {
    listSearches: async () => (st.fail ? { ok: false, reason: "failed" } : ok(rows().map((r) => ({ ...r })))),
    createSearch: async (i: object) => { st.beforeCreate?.(); const id = st.next++; rows().push({ zip: null, ...i, id, active: true }); st.spy.push(`create ${id}`); return ok(id); },
    editSearch: async (id: number, i: object) => { Object.assign(rows().find((r) => r.id === id)!, i); st.spy.push(`edit ${id}`); return ok(); },
    updateSearch: async (id: number, i: object) => { Object.assign(rows().find((r) => r.id === id)!, i); st.spy.push(`update ${id}`); return ok(); },
    deleteSearch: async (id: number) => { st.rows = rows().filter((r) => r.id !== id); st.spy.push(`delete ${id}`); return ok(); },
  };
});
const { setProfileAction } = await import("./profile");
const { isProfileSearch, policyFor, profileSearchInput } = await import("@/lib/profile/policy");
const rows = () => st.rows as Row[];
const markers = () => rows().filter((r) => isProfileSearch(r as never));

beforeEach(() => Object.assign(st, { user: { id: `u${st.n++}` }, rows: [], next: 1, fail: false, spy: [], beforeCreate: null }));

describe("the nationwide switch", () => {
  it("makes the marker once, then resumes and pauses that same one", async () => {
    expect(await setProfileAction(true, "08540")).toEqual({ ok: true, on: true });
    expect(await setProfileAction(true, "08540")).toEqual({ ok: true, on: true });
    expect(markers()).toHaveLength(1);
    expect(markers()[0].zip).toBe("08540");
    expect(policyFor(rows() as never)).not.toBeNull();
    expect(await setProfileAction(false)).toEqual({ ok: true, on: false });
    expect(policyFor(rows() as never)).toBeNull();
    await setProfileAction(true);
    expect(markers().map((m) => [m.id, m.active, m.zip])).toEqual([[1, true, "08540"]]);
    expect(st.spy.filter((x) => x.startsWith("create"))).toEqual(["create 1"]);
  });
  it("another account, or no login, changes nothing", async () => {
    st.user = null;
    expect((await setProfileAction(true, "08540")).ok).toBe(false);
    expect(st.spy).toEqual([]);
  });
  it("anything but yes or no is refused, and a ZIP that isn't one is dropped", async () => {
    for (const x of ["true", 1, null, undefined, {}]) expect((await setProfileAction(x)).ok).toBe(false);
    expect(st.spy).toEqual([]);
    await setProfileAction(true, "<b>08540");
    expect(markers()[0].zip).toBeNull();
  });
  it("two requests at once leave the older marker", async () => {
    st.beforeCreate = () => { st.beforeCreate = null; rows().push({ ...profileSearchInput(null), id: st.next++, active: true } as unknown as Row); };
    await setProfileAction(true);
    expect(markers().map((m) => m.id)).toEqual([1]);
  });
  it("a pause stops every copy, and only the oldest is ever resumed", async () => {
    for (const id of [4, 7]) rows().push({ ...profileSearchInput(null), id, active: true } as unknown as Row);
    await setProfileAction(true);
    expect(markers().map((m) => [m.id, m.active])).toEqual([[4, true], [7, false]]);
    rows()[1].active = true;
    await setProfileAction(false);
    expect(markers().some((m) => m.active)).toBe(false);
  });
  it("searches that can't be read aren't taken for none", async () => {
    st.fail = true;
    expect((await setProfileAction(true)).ok).toBe(false);
    expect(st.spy).toEqual([]);
  });
  it("his other searches are left alone", async () => {
    rows().push({ id: 90, make: "Toyota", model: "Camry", active: true, zip: "10001" });
    await setProfileAction(true);
    expect(markers()[0].zip).toBe("10001");
    await setProfileAction(false);
    expect(rows().find((r) => r.id === 90)!.active).toBe(true);
  });
});

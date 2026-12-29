/** "I've looked, go on": only the owner, only the pause in force, and never by touching anything but his own settings. */
import { beforeEach, expect, it, vi } from "vitest";

const guard = { id: "a".repeat(16), at: "2026-12-27T08:00:00Z", release: "r1", trips: [{ id: "b".repeat(16), trigger: "false-best", text: "x", live: true }] };
const st = vi.hoisted(() => ({ user: true, runs: null as unknown, saved: [] as { data: { vv_rules: Record<string, unknown> } }[], fail: false }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/auth/session", () => ({ currentUser: async () => (st.user ? { id: "me" } : null) }));
vi.mock("@/lib/searches/store", () => ({ listCollectorRuns: async () => st.runs }));
vi.mock("@/lib/supabase/server", () => ({ createSupabase: async () => ({ auth: { getUser: async () => ({ data: { user: { user_metadata: { vv_rules: { noAccidents: true } } } }, error: null }), updateUser: async (x: (typeof st.saved)[number]) => { st.saved.push(x); return { error: st.fail ? { message: "x" } : null }; } } }) }));
const { goOnAction } = await import("./guard");

beforeEach(() => Object.assign(st, { user: true, runs: { ok: true, value: [{ report: { guard } }] }, saved: [], fail: false }));

it("lets this pause go on, beside his rules, which stay", async () => {
  expect(await goOnAction(guard.id)).toEqual({ ok: true });
  expect(st.saved[0].data.vv_rules).toMatchObject({ noAccidents: true, guardOk: { id: guard.id } });
});
it("writes nothing for a stranger, a made-up id, another pause, no pause or reports that can't be read", async () => {
  const no = async (id: unknown) => { expect((await goOnAction(id)).ok).toBe(false); expect(st.saved).toEqual([]); };
  await no("c".repeat(16));
  await no({ id: guard.id });
  await no("../../x");
  st.user = false;
  await no(guard.id);
  st.user = true;
  st.runs = { ok: true, value: [{ report: {} }] };
  await no(guard.id);
  st.runs = { ok: false };
  await no(guard.id);
});
it("says so when it couldn't be saved", async () => {
  st.fail = true;
  expect(await goOnAction(guard.id)).toMatchObject({ ok: false });
});

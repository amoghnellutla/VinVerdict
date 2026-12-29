/**
 * supabase/migrations/20261228_slots.sql in memory, statement for statement, so the server's side can be tested without a
 * database. It isn't one: that the SQL itself runs, locks and refuses as written here is still to be tried on a real one.
 */
import type { Db } from "./slots";

type Row = { slot: number; worker: string; token: number; state: string; lease: number; watermark: object; finished: number | null };
export function slotsModel(clock: { now: number }) {
  const rows = new Map<number, Row>();
  const writes: { fn: string; token: number }[] = [];
  let next = 0;
  const tokenOk = (t: unknown) => {
    const top = [...rows.values()].sort((a, b) => b.token - a.token)[0];
    return !!top && top.token === t && top.state === "running";
  };
  const claim = (a: Record<string, unknown>) => {
    const slot = Date.parse(String(a.p_slot)), worker = String(a.p_worker);
    if (!["pc", "cloud"].includes(worker) || slot > clock.now + 300_000 || slot < clock.now - 86_400_000 || (slot / 1000) % 21_600 !== 0) return { ok: false, why: "bad" };
    const was = rows.get(slot);
    const prev = [...rows.values()].filter((r) => r.state !== "running" && r.slot < slot).sort((x, y) => y.slot - x.slot)[0];
    if ([...rows.keys()].some((k) => k > slot)) return { ok: false, why: "newer" };
    if (was) {
      if (was.state === "done") return { ok: false, why: "done", worker: was.worker };
      if (was.state === "partial" && worker === "cloud") return { ok: false, why: "partial", worker: was.worker };
      if (was.state === "running" && was.lease > clock.now && was.token !== a.p_token && !(worker === "pc" && was.worker === "cloud")) return { ok: false, why: "busy", worker: was.worker };
    }
    const token = ++next;
    rows.set(slot, { slot, worker, token, state: "running", lease: clock.now + Number(a.p_lease) * 1000, watermark: was?.watermark ?? {}, finished: null });
    return { ok: true, token, watermark: was?.watermark ?? {}, last: prev ? { slot: new Date(prev.slot).toISOString(), worker: prev.worker, state: prev.state, watermark: prev.watermark } : null };
  };
  const fns: Record<string, (a: Record<string, unknown>) => unknown> = {
    profile_slot_claim: claim,
    profile_slot_renew: (a) => {
      if (!tokenOk(a.p_token)) return false;
      const r = [...rows.values()].find((x) => x.token === a.p_token)!;
      r.lease = clock.now + Number(a.p_lease) * 1000;
      if (a.p_watermark) r.watermark = a.p_watermark as object;
      return true;
    },
    profile_slot_finish: (a) => {
      if (!tokenOk(a.p_token)) return false;
      const r = [...rows.values()].find((x) => x.token === a.p_token)!;
      Object.assign(r, { state: a.p_done === true && r.worker === "pc" ? "done" : "partial", watermark: a.p_watermark, lease: clock.now, finished: clock.now });
      return true;
    },
    profile_slot_list: () => [...rows.values()].sort((a, b) => b.slot - a.slot).map((r) => ({ slot: new Date(r.slot).toISOString(), worker: r.worker, state: r.state, lease_until: new Date(r.lease).toISOString(), finished_at: r.finished ? new Date(r.finished).toISOString() : null, watermark: r.watermark })),
    profile_add: (a) => (tokenOk(a.p_token) ? (writes.push({ fn: "add", token: Number(a.p_token) }), 1) : -2),
    profile_add_run: (a) => (tokenOk(a.p_token) ? (writes.push({ fn: "run", token: Number(a.p_token) }), true) : false),
  };
  const db: Db = { rpc: async (fn, args) => (fns[fn] ? { data: fns[fn](args), error: null } : { data: null, error: { code: "PGRST202", message: fn } }) };
  return { db, rows, writes };
}

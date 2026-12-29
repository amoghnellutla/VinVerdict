import "server-only";

import type { DeepOf } from "@/lib/searches/deep-lookup";
import { decideAll } from "@/lib/searches/best";
import type { SavedSearch } from "@/lib/searches/match";
import type { Reviewed } from "@/lib/searches/review";
import { validTz, type DueRow } from "@/lib/push/policy";
import { flushDue, pushConfigured, type Device, type Withdraw } from "@/lib/push/send";
import { notesFor, sortNotes, standings, type NoteKind, type Standing, type Told } from "./alerts";
import { held, withPolicy } from "./decide";
import { factsWith, PARTS, type ProfileParts } from "./parts";
import { isProfileSearch, type BuyerPolicy } from "./policy";

type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;

/** Every offer as the board decides it (searches/load `loadProfile`): the same rows, answers, rules and parts. */
export function standingsOf(o: { policy: BuyerPolicy; searches: SavedSearch[]; reviewed: Reviewed[]; deepOf: DeepOf; rules: { noAccidents: boolean; cleanTitle: boolean } | null; now: Date; parts?: ProfileParts }): Standing[] {
  const items = o.searches.map((s) => ({ search: { id: s.id, name: s.name }, reviewed: o.reviewed.filter((r) => r.searchId === s.id) }));
  const decided = decideAll(items, o.deepOf, withPolicy(o.policy, { now: o.now, rules: o.rules })).map((x) => ({ ...x, decision: held(o.policy, x.decision) }));
  const home = o.searches.find(isProfileSearch)?.zip ?? null;
  return standings(decided, factsWith(o.parts ?? PARTS, { policy: o.policy, now: o.now, all: decided }, (id) => o.searches.find((s) => s.id === id)?.zip ?? home));
}

const KINDS: NoteKind[] = ["lead", "best", "fix"];
/**
 * What was told so far, newest first; null when it can't be read (supabase/migrations/20261228b_outbox.sql not run, or
 * Supabase didn't answer). Then nothing new is queued: a note that can't be recorded couldn't be corrected.
 */
export async function toldNotes(rpc: Rpc, keyHash: string): Promise<Told[] | null> {
  try {
    const { data, error } = await rpc("collector_outbox_told", { p_key_hash: keyHash });
    if (error || !Array.isArray(data)) return null;
    return data.flatMap((x): Told[] => {
      const t = x as Record<string, unknown>;
      return typeof t.offer === "string" && typeof t.state === "string" && KINDS.includes(t.kind as NoteKind)
        ? [{ offer: t.offer, state: t.state, kind: t.kind as NoteKind, price: typeof t.price === "number" ? t.price : null, url: typeof t.url === "string" ? t.url : null, at: String(t.told_at ?? "") }]
        : [];
    });
  } catch {
    return null;
  }
}

/** The due notes of this profile, sorted before sending, and the record that they're being told (lib/push/send `Claim`). */
export function withdrawNotes(rpc: Rpc, keyHash: string, due: DueRow[], standing: Standing[] | null, now: Date) {
  const x = sortNotes(due, standing, now);
  return {
    ...x,
    claim: {
      ids: due.map((d) => d.id),
      mark: async (ids: number[], sending: boolean) => {
        const r = await rpc("collector_outbox_mark", { p_key_hash: keyHash, p_ids: ids, p_sending: sending });
        return !r.error && r.data === true;
      },
    },
  };
}

/**
 * One search's news: queued with its record in one step, then what's due is sent. Null when no phone is set up (then
 * nothing is kept for one either). `added` 0 with `note` when the record can't be read or written.
 */
export async function pushProfile(rpc: Rpc, keyHash: string, all: Standing[] | null, told: Told[] | null, withdraw: Withdraw, now = new Date()): Promise<{ devices: number; added: number; sent: number; note?: string } | null> {
  if (!pushConfigured()) return null;
  try {
    const { data, error } = await rpc("collector_push_devices", { p_key_hash: keyHash });
    const devices = (data as Device[] | null) ?? [];
    if (error || !devices.length) return null;
    let added = 0;
    let note: string | undefined;
    if (!told) note = "Nationwide notes need supabase/migrations/20261228b_outbox.sql, run once in Supabase: nothing new was queued.";
    else if (!all) note = "The cars couldn't be judged, so nothing new was queued.";
    else {
      const items = notesFor(all, told, now, validTz(devices[0].tz));
      const r = items.length ? await rpc("collector_outbox_add", { p_key_hash: keyHash, p_items: items }) : { data: 0, error: null };
      if (r.error) note = "The nationwide notes couldn't be recorded, so none was queued.";
      else added = typeof r.data === "number" ? r.data : 0;
    }
    const f = await flushDue(rpc, keyHash, devices, withdraw);
    return { devices: devices.length, added, sent: f.sent, ...(note ? { note } : {}) };
  } catch {
    return null;
  }
}

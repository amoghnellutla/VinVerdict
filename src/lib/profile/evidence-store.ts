import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { hashOf, WORDS, type Observation } from "./evidence";

/**
 * Observations kept in the database (supabase/migrations/20261228c_evidence.sql), through the collector's key: added and
 * read, never changed. Without the migration every call says so and the facts are worked out from what's saved today.
 */
export type Row = {
  vin: string | null; offer: string | null; about: string; seller: string | null; scope: string; ref: string; field: string; value: unknown; unit: string | null; adverse: boolean; origin: string; quotes: string | null;
  event_id: string | null; url: string | null; words: string | null; retrieval: string; extractor: string; effective_at: string | null; read_at: string; hash: string; replaces: string | null;
};
const cut = (s: string | null | undefined, n: number) => (s ? s.slice(0, n) : null);
export const toRow = (o: Observation, about: string): Row => ({
  vin: o.vin, offer: o.offer, about: about.slice(0, 300), seller: cut(o.seller, 300), scope: o.scope, ref: o.id.slice(0, 300), field: o.field, value: o.value, unit: o.unit ?? null, adverse: o.adverse, origin: o.origin, quotes: o.quotes,
  event_id: o.eventId ?? null, url: o.url && /^https?:\/\//.test(o.url) && o.url.length <= 1_000 ? o.url : null, words: cut(o.words, WORDS), retrieval: o.retrieval, extractor: o.extractor, effective_at: o.effectiveAt, read_at: o.observedAt, hash: o.hash, replaces: o.replaces,
});
const SCOPES = ["vehicle", "offer", "seller", "model"], READS = ["ok", "blocked", "failed", "empty", "not-found"];
/** A stored row as an observation, or null when it doesn't add up to its own hash: then it isn't what was read. */
export function fromRow(r: Row): Observation | null {
  if (!SCOPES.includes(r.scope) || !READS.includes(r.retrieval) || (r.value !== null && !["string", "number", "boolean"].includes(typeof r.value))) return null;
  const iso = (t: string | null) => (t && !Number.isNaN(Date.parse(t)) ? new Date(t).toISOString() : null);
  const read = iso(r.read_at);
  if (!read) return null;
  const dated = iso(r.effective_at);
  // A date without a time comes back with one; its hash says which it was.
  const forms = dated?.endsWith("T00:00:00.000Z") ? [dated.slice(0, 10), dated] : [dated];
  for (const effectiveAt of forms) {
    const o = {
      field: r.field, value: r.value as Observation["value"], unit: r.unit, vin: r.vin, origin: r.origin, quotes: r.quotes, eventId: r.event_id, url: r.url, observedAt: read, effectiveAt, scope: r.scope as Observation["scope"],
      retrieval: r.retrieval as Observation["retrieval"], extractor: r.extractor, adverse: r.adverse === true, offer: r.offer, seller: r.seller, words: r.words, replaces: r.replaces,
    };
    if (hashOf(o) === r.hash) return { ...o, id: r.ref, hash: r.hash };
  }
  return null;
}

const NO_FUNCTION = new Set(["PGRST202", "42883", "42P01"]);
export type Kept = { state: "ok"; of: (about: string) => Observation[]; damaged: number } | { state: "not-set-up" } | { state: "error" };
export async function readEvidence(db: SupabaseClient, keyHash: string, about: string[]): Promise<Kept> {
  const by = new Map<string, Observation[]>();
  let damaged = 0;
  const ask = [...new Set(about)];
  for (let i = 0; i < ask.length; i += 60) {
    const { data, error } = await db.rpc("collector_evidence_for", { p_key_hash: keyHash, p_about: ask.slice(i, i + 60) });
    if (error) return { state: NO_FUNCTION.has(error.code ?? "") ? "not-set-up" : "error" };
    for (const r of (data ?? []) as Row[]) {
      const o = fromRow(r);
      if (o) by.set(r.about, [...(by.get(r.about) ?? []), o]);
      else damaged++;
    }
  }
  return { state: "ok", of: (a) => by.get(a) ?? [], damaged };
}

export type Saved = { state: "ok"; added: number; same: number; refused: number; full: number } | { state: "not-set-up" } | { state: "error" };
/** Adds what was read about each car. Only what's from records: our own reading of a gate explains, it isn't evidence. */
export async function saveEvidence(db: SupabaseClient, keyHash: string, cars: { about: string; observations: Observation[] }[]): Promise<Saved> {
  const rows = cars.flatMap((c) => c.observations.filter((o) => !o.extractor.startsWith("gates@") && (o.vin || o.offer || o.scope === "model") && o.observedAt).map((o) => toRow(o, c.about)));
  const out = { state: "ok" as const, added: 0, same: 0, refused: 0, full: 0 };
  for (let i = 0; i < rows.length; i += 400) {
    const { data, error } = await db.rpc("collector_evidence_add", { p_key_hash: keyHash, p_items: rows.slice(i, i + 400) });
    if (error) return { state: NO_FUNCTION.has(error.code ?? "") ? "not-set-up" : "error" };
    const r = data as { ok?: boolean; added?: number; same?: number; refused?: number; full?: number } | null;
    if (!r?.ok) return { state: "error" };
    for (const k of ["added", "same", "refused", "full"] as const) out[k] += r[k] ?? 0;
  }
  return out;
}

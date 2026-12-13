import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { createSupabase } from "@/lib/supabase/server";

/**
 * The owner's share key (supabase/migrations/20261215_share.sql): what the iPhone Shortcut sends to ask his PC to check
 * a listing. Shown once when it's made; only its SHA-256 hash is kept. A new key replaces the old one.
 */

export const SHARE_KEY = /^vvs_[0-9a-f]{48}$/;
export const shareHash = (key: string) => createHash("sha256").update(key).digest("hex");

export type ShareInfo = { createdAt: string; lastUsed: string | null } | null;
export type ShareGot<T> = { ok: true; value: T } | { ok: false; error: "not-set-up" | "failed" };

const missing = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache|could not find the table/i.test(e.message ?? ""));
const fail = <T>(e: { code?: string; message?: string } | null): ShareGot<T> => ({ ok: false, error: missing(e) ? "not-set-up" : "failed" });

export async function shareKeyInfo(): Promise<ShareGot<ShareInfo>> {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("share_keys").select("created_at, last_used").maybeSingle();
    if (error) return fail(error);
    const d = data as { created_at: string; last_used: string | null } | null;
    return { ok: true, value: d ? { createdAt: d.created_at, lastUsed: d.last_used } : null };
  } catch {
    return { ok: false, error: "failed" };
  }
}

/** A new key (the old one stops working at once). */
export async function newShareKey(): Promise<ShareGot<string>> {
  try {
    const db = await createSupabase();
    const key = `vvs_${randomBytes(24).toString("hex")}`;
    const del = await db.from("share_keys").delete().not("key_hash", "is", null);
    if (del.error) return fail(del.error);
    const { error } = await db.from("share_keys").insert({ key_hash: shareHash(key) });
    return error ? fail(error) : { ok: true, value: key };
  } catch {
    return { ok: false, error: "failed" };
  }
}

export async function removeShareKey(): Promise<boolean> {
  try {
    const db = await createSupabase();
    const { error } = await db.from("share_keys").delete().not("key_hash", "is", null);
    return !error;
  } catch {
    return false;
  }
}

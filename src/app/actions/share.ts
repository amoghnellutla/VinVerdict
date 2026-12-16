"use server";

import { ownerAccount } from "@/lib/plan/entitlements";
import { rateLimit } from "@/lib/rate-limit";
import { newShareKey, removeShareKey, shareKeyInfo, type ShareInfo } from "@/lib/share/store";

/**
 * Settings → Share from your iPhone. Each action checks the two-step login first; row-level security keeps each to
 * his own key.
 */

const EXPIRED = "Your login has expired. Reload and log in again.";
const NOT_SET_UP = "Run supabase/migrations/20261215_share.sql in the Supabase SQL editor once first.";

export type ShareState = { status: "not-set-up" } | { status: "failed" } | { status: "ready"; key: ShareInfo };

export async function shareStateAction(): Promise<ShareState | null> {
  if (!(await ownerAccount())) return null;
  const r = await shareKeyInfo();
  if (!r.ok) return { status: r.error === "not-set-up" ? "not-set-up" : "failed" };
  return { status: "ready", key: r.value };
}

/** A new share key, shown once (the old one stops working). */
export async function newShareKeyAction(): Promise<{ ok: true; key: string } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: EXPIRED };
  if (!rateLimit(`share-key:${user.id}`, 5, 60 * 60_000)) return { ok: false, message: "Too many new keys for now. Try again in an hour." };
  const r = await newShareKey();
  return r.ok ? { ok: true, key: r.value } : { ok: false, message: r.error === "not-set-up" ? NOT_SET_UP : "Couldn't make a key just now." };
}

export async function removeShareKeyAction(): Promise<{ ok: boolean; message: string }> {
  if (!(await ownerAccount())) return { ok: false, message: EXPIRED };
  return (await removeShareKey()) ? { ok: true, message: "Turned off: the Shortcut's key no longer works." } : { ok: false, message: "Couldn't turn it off just now." };
}

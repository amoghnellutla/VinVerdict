"use server";

import { revalidatePath } from "next/cache";
import { zipToState } from "@/lib/geo/zip";
import { ownerAccount } from "@/lib/plan/entitlements";
import { isProfileSearch, profileSearchInput } from "@/lib/profile/policy";
import { rateLimit } from "@/lib/rate-limit";
import { createSearch, deleteSearch, editSearch, listSearches, updateSearch } from "@/lib/searches/store";

export type ProfileState = { ok: true; on: boolean } | { ok: false; message: string };

/**
 * Turns the nationwide sedan search on or off for this owner: his one marker search (lib/profile/policy), made the first
 * time and resumed or paused after that. `zip`: this device's home ZIP, saved on the search when it's turned on; without
 * one, the search keeps its own, and a new one takes another saved search's. Two requests at once still leave one: whoever finds an older marker removes its own new one,
 * which has found nothing yet.
 */
export async function setProfileAction(on: unknown, zip?: unknown): Promise<ProfileState> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: "Your login has expired. Reload the page and log in again." };
  if (typeof on !== "boolean") return { ok: false, message: "That wasn't understood. Reload the page and try again." };
  if (!rateLimit(`profile:${user.id}`, 10, 60_000)) return { ok: false, message: "Too many tries in a minute. Wait a moment." };
  const failed = (reason: string): ProfileState => ({ ok: false, message: reason === "not-set-up" ? "Saved searches need their tables: run supabase/migrations/20261206_saved_searches.sql in Supabase once (steps in Settings)." : "Couldn't change it just now. Try again." });
  const markers = async () => {
    const all = await listSearches();
    return all.ok ? { ok: true as const, all: all.value, mine: all.value.filter(isProfileSearch).sort((a, b) => a.id - b.id) } : all;
  };
  const home = typeof zip === "string" && /^\d{5}$/.test(zip) && zipToState(zip) ? zip : null;
  const before = await markers();
  if (!before.ok) return failed(before.reason);
  if (!on) {
    // Every one of them, so none is left running.
    for (const s of before.mine.filter((x) => x.active)) {
      const r = await updateSearch(s.id, { active: false });
      if (!r.ok) return failed(r.reason);
    }
  } else if (before.mine.length) {
    const [first, ...rest] = before.mine;
    if (home && home !== first.zip) {
      const r = await editSearch(first.id, profileSearchInput(home));
      if (!r.ok) return failed(r.reason);
    }
    if (!first.active) {
      const r = await updateSearch(first.id, { active: true });
      if (!r.ok) return failed(r.reason);
    }
    for (const s of rest.filter((x) => x.active)) await updateSearch(s.id, { active: false });
  } else {
    const made = await createSearch(profileSearchInput(home ?? before.all.find((s) => s.zip)?.zip ?? null));
    if (!made.ok) return failed(made.reason);
    const after = await markers();
    if (after.ok && after.mine.length > 1 && after.mine[0].id !== made.value) await deleteSearch(made.value);
  }
  revalidatePath("/searches");
  revalidatePath("/settings");
  return { ok: true, on };
}

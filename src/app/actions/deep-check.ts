"use server";

import { revalidatePath } from "next/cache";
import { ownerAccount } from "@/lib/plan/entitlements";
import { rateLimit } from "@/lib/rate-limit";
import { webUrl } from "@/lib/listing/paste";
import { deepCheckStored } from "@/lib/searches/own-deep";
import { setAccident } from "@/lib/searches/store";

const EXPIRED = "Your login has expired. Reload the page and log in again.";

/** "Deep check" on a car one of his searches found (owner only, lib/searches/own-deep). `href`: where its answer is. */
export async function deepCheckAction(raw: unknown): Promise<{ ok: true; href: string } | { ok: false; message: string; /** His searches never stored it: the checker takes it. */ paste?: true }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: EXPIRED };
  const url = typeof raw === "string" && raw.length <= 2_000 ? webUrl(raw) : null;
  if (!url) return { ok: false, message: "That car has no listing to check." };
  if (!rateLimit(`deep:${user.id}`, 8, 10 * 60_000)) return { ok: false, message: "That's 8 deep checks in 10 minutes. Try again in a few." };
  const r = await deepCheckStored(url, Date.now() + 50_000).catch(() => ({ ok: false as const, why: "failed" as const }));
  if (!r.ok && r.why === "not-found") return { ok: false, paste: true, message: "Your searches haven't stored this listing. Use Paste in VinVerdict for its full check." };
  if (!r.ok) return { ok: false, message: "The check didn't finish just now. Try again in a minute." };
  if (!r.saved) return { ok: false, message: `${r.headline} (It couldn't be kept with the car. Use Paste in VinVerdict for the full check.)` };
  revalidatePath("/searches");
  return { ok: true, href: `/reports/car?u=${encodeURIComponent(url)}#deep` };
}

/** "It has an accident" on a car (owner only): off every list for good, whichever listing of its VIN shows up. `on` false takes it back. */
export async function accidentAction(id: unknown, on: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  const user = await ownerAccount();
  if (!user) return { ok: false, message: EXPIRED };
  if (!rateLimit(`track:${user.id}`, 30, 60_000)) return { ok: false, message: "Too many saves in a minute. Wait a moment." };
  if (typeof id !== "number" || !Number.isInteger(id) || id <= 0 || typeof on !== "boolean") return { ok: false, message: "That car wasn't found." };
  const r = await setAccident(id, on);
  if (!r.ok) return { ok: false, message: r.reason === "not-found" ? "That car wasn't found (reload the page)." : "Couldn't save just now. Try again." };
  revalidatePath("/searches");
  return { ok: true };
}

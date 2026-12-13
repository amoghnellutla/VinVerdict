import "server-only";
import { createSupabase } from "@/lib/supabase/server";
import { PRINT_VERSION, toSigned } from "./print";
import type { Printed } from "./read";
import type { PrintRow } from "./twins";

/**
 * The photo memory (supabase/migrations/20261216_photos.sql), with the owner's own session: his rows only.
 * "no-table" until that file has been run once; every caller then says so instead of failing.
 */

export type PhotoStore<T> = { ok: true; value: T } | { ok: false; reason: "no-table" | "failed" };
const missing = (e: { code?: string; message?: string }) => e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202" || /photo_prints|photo_twins/.test(e.message ?? "");

export type ListingFacts = { listing: string; host: string; price: number | null; place: string | null; car: string | null };

/** Keeps the prints of one listing's photos (photo = its place in the listing). */
export async function savePrints(l: ListingFacts, printed: Printed[]): Promise<PhotoStore<number>> {
  if (!printed.length) return { ok: true, value: 0 };
  const db = await createSupabase();
  const now = new Date().toISOString();
  const { error } = await db.from("photo_prints").upsert(
    printed.map((x) => ({
      listing: l.listing.slice(0, 600), host: l.host.slice(0, 80), photo: x.i, v: PRINT_VERSION,
      p: toSigned(x.print.p), d: toSigned(x.print.d), c: toSigned(x.print.c), s: toSigned(x.print.s),
      price: l.price, place: l.place?.slice(0, 80) ?? null, car: l.car?.slice(0, 120) ?? null, last_seen: now,
    })),
    { onConflict: "user_id,listing,photo", ignoreDuplicates: false },
  );
  if (error) return { ok: false, reason: missing(error) ? "no-table" : "failed" };
  return { ok: true, value: printed.length };
}

/** Stored photos that could be the same as these (the loose cut; twins.ts decides). */
export async function twinRows(listing: string, printed: Printed[]): Promise<PhotoStore<PrintRow[]>> {
  if (!printed.length) return { ok: true, value: [] };
  const db = await createSupabase();
  const { data, error } = await db.rpc("photo_twins", {
    p_prints: printed.map((x) => ({ i: x.i, p: toSigned(x.print.p), c: toSigned(x.print.c), s: toSigned(x.print.s), m: toSigned(x.print.m) })),
    p_listing: listing,
  });
  if (error) return { ok: false, reason: missing(error) ? "no-table" : "failed" };
  return { ok: true, value: (data ?? []) as PrintRow[] };
}

/** How many photos the memory holds (the honest "compared with N photos"). */
export async function memorySize(): Promise<number | null> {
  const db = await createSupabase();
  const { count, error } = await db.from("photo_prints").select("id", { count: "estimated", head: true });
  return error ? null : (count ?? 0);
}

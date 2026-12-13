import "server-only";
import { cache } from "react";
import { createSupabase } from "@/lib/supabase/server";
import { readModel, type GbmModel } from "./model";

/**
 * The newest price model (supabase/migrations/20261217_price_model.sql), read with the owner's own session (RLS: his
 * rows only, two-step login). Null until the trainer has kept one, or when the table isn't there yet; a model that
 * fails `readModel` is never used. Once per request.
 */
export const loadGbm = cache(async (): Promise<GbmModel | null> => {
  try {
    const db = await createSupabase();
    const { data, error } = await db.from("price_models").select("model").order("created_at", { ascending: false }).limit(1);
    if (error || !data?.length) return null;
    return readModel((data[0] as { model: unknown }).model);
  } catch {
    return null;
  }
});

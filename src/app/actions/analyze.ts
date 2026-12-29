"use server";

import { looksLikeCar, NOT_A_CAR } from "@/lib/listing/looks-like-car";

import { dealerFee, makeName } from "@/lib/format";
import { carIdentity } from "@/lib/identity";
import { analyzeListing, type Analysis } from "@/lib/analyze";
import { currentUser } from "@/lib/auth/session";
import { account, privileged } from "@/lib/plan/entitlements";
import { draftFields, type PendingSave } from "@/lib/cars/draft";
import { findCarByVin, findPhoneMatches, type PhoneMatch } from "@/lib/cars/store";
import { clientIp } from "@/lib/client-ip";
import { allowanceMessage, takeGuestAllowance } from "@/lib/guest/allowance";
import { checkListingRead, LISTING_READ_LIMIT } from "@/lib/ai/listing-read";
import { parseFixes } from "@/lib/listing/fixes";
import { redact } from "@/lib/report/redact";
import { MAX_LISTING_CHARS } from "@/lib/listing/parse";
import { rateLimit } from "@/lib/rate-limit";
import { buildVerdict } from "@/lib/verdict";
import type { PolicyAnswer } from "@/lib/profile/check";
import { isProfileSearch } from "@/lib/profile/policy";
import { listSearches } from "@/lib/searches/store";

export type AnalyzeState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "done";
      id: number;
      analysis: Analysis;
      /** Row in "My cars" this car already is (same VIN), or null. A check never saves by itself. */
      carId: number | null;
      /** What "Save to My cars" would store, for the owner to review and correct first (null for visitors and bare links). */
      pending: PendingSave | null;
      /** Why it wasn't saved, when that's worth telling the user. */
      saveNote: string | null;
      /** Other saved cars whose listing had the same phone number. */
      phoneMatches: PhoneMatch[];
      /** His nationwide rules' answer for this car, by the same decision as his board; null while that search is off. */
      policy?: PolicyAnswer | null;
      /** Live lookups and AI are rationed (a visitor, or a login without the owner's or a Hunt Pass's plan). */
      guest: boolean;
    };

const LIMIT_PER_MINUTE = 10;
const GUEST_PER_MINUTE = 5;

/**
 * Server Action behind the "Check" button. Reachable by direct POST, so it
 * validates everything itself. Next.js already rejects cross-site requests
 * (Origin check) and bodies over 1 MB.
 *
 * Owner (two-step login): the check is saved to My cars. Demo visitor (no
 * login): the free check only (NHTSA is free, no paid API), within the
 * per-visitor and daily limits stored in Supabase, and nothing is saved.
 */
/**
 * The free AI's reading sent back with a re-check. Anyone can send this field, so it's checked again exactly
 * like the AI's own answer: every quote must be in the listing (as sent to the AI) and every value in its quote.
 */
function aiReadFrom(raw: unknown, text: string) {
  if (typeof raw !== "string" || !raw || raw.length > 4_000) return null;
  try {
    return checkListingRead(JSON.parse(raw), redact(text.slice(0, LISTING_READ_LIMIT)).text);
  } catch {
    return null;
  }
}

export async function analyzeAction(_prev: AnalyzeState, formData: FormData): Promise<AnalyzeState> {
  const owner = await currentUser();

  const raw = formData.get("listing");
  if (typeof raw !== "string") return { status: "error", message: "Paste a listing, link or VIN first." };
  const text = raw.trim();
  if (!text) return { status: "error", message: "Paste a listing, link or VIN first." };
  if (text.length > MAX_LISTING_CHARS) {
    return { status: "error", message: `That's too long. Paste up to ${MAX_LISTING_CHARS.toLocaleString("en-US")} characters.` };
  }
  // Not a car at all (random text, a photo of something else): said so, before a check is spent.
  if (!looksLikeCar(text)) return { status: "error", message: NOT_A_CAR };

  const ip = await clientIp();
  if (!rateLimit(`analyze:${ip}`, owner ? LIMIT_PER_MINUTE : GUEST_PER_MINUTE, 60_000)) {
    return { status: "error", message: "Too many checks in a minute. Wait a moment and try again." };
  }
  if (!owner) {
    const allowed = await takeGuestAllowance("check");
    // If the shared counter can't be reached, the per-minute limit above still applies.
    if (allowed !== "ok" && allowed !== "unavailable") return { status: "error", message: allowanceMessage(allowed, "check") };
  }

  let analysis: Analysis;
  try {
    // The buyer's corrections from "What we read from the ad" (each value checked; anything invalid is dropped).
    analysis = await analyzeListing(text, parseFixes(formData.get("fixes")), aiReadFrom(formData.get("aiRead"), text));
  } catch (err) {
    // The kind of error and where, never its message: a parser's message can quote the pasted listing (names, phone
    // numbers), which must not reach the server logs.
    const where = err instanceof Error ? (err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 5).join("\n") : "";
    console.error("analyzeAction failed", err instanceof Error ? err.name : typeof err, where);
    return { status: "error", message: "Something went wrong while checking that listing. Try again." };
  }

  if (!owner) {
    return { status: "done", id: Date.now(), analysis, carId: null, pending: null, saveNote: "Demo mode: nothing you paste is saved.", phoneMatches: [], guest: true };
  }

  // Draft what "Save to My cars" would store (a link alone has nothing worth saving). The owner reviews it first.
  let carId: number | null = null;
  let pending: PendingSave | null = null;
  const saveNote: string | null = null;
  const l = analysis.listing;
  const d = analysis.decoded;
  const car = carIdentity(analysis);
  const title = [car.year, makeName(car.make), car.model, d?.trim].filter(Boolean).join(" ") || (l.vin ? `VIN ${l.vin}` : "Car");
  // Look for the same phone before saving this car, so it doesn't match itself.
  const phoneMatches = l.sellerType !== "dealer" && l.kind !== "url" ? await findPhoneMatches(l.phones, l.vin, { title, price: l.price }) : [];
  if (l.kind !== "url") {
    const v = buildVerdict(analysis, {});
    const order = { hide: 0, flag: 1, info: 2 } as const;
    const vin = l.vin && analysis.vinCheck?.ok ? l.vin : null;
    // Already in My cars: the price check and proof attach to it at once; saving updates it.
    carId = vin ? await findCarByVin(vin) : null;
    const draft = draftFields(analysis);
    pending = {
      base: {
        vin,
        title,
        sourceHost: l.sourceHost,
        verdict: v.verdict,
        risk: v.risk,
        facts: {
          year: car.year, make: makeName(car.make), model: car.model, trim: d?.trim ?? null,
          seller: l.sellerType, owners: l.ownerCount, usage: l.usage, zip: l.zip, docFee: dealerFee(l) || null,
          phones: l.phones,
          findings: [...v.hits].sort((x, y) => order[x.action] - order[y.action]).filter((h) => h.action !== "info").slice(0, 5).map((h) => h.title),
        },
        listingText: l.kind === "vin" ? null : text,
      },
      ...draft,
      existingId: carId,
    };
  }
  // With his nationwide search on, the pasted car gets the board's own decision too. It never stops the check itself.
  const policy = l.kind === "url" ? null : await policyOf(analysis);
  // A free account saves like the owner, but its live lookups and AI are rationed like a visitor's.
  return { status: "done", id: Date.now(), analysis, carId, pending, saveNote, phoneMatches, policy, guest: !privileged(await account()) };
}

async function policyOf(analysis: Analysis): Promise<PolicyAnswer | null> {
  try {
    const searches = await listSearches();
    if (!searches.ok || !searches.value.some((s) => s.active && isProfileSearch(s))) return null;
    const { decisionForCheck, policyAnswer } = await import("@/lib/profile/check");
    return policyAnswer(decisionForCheck(analysis, searches.value));
  } catch {
    return null;
  }
}

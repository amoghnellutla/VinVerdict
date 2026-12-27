"use server";

import { account, passBlock, privileged } from "@/lib/plan/entitlements";
import { saveValue } from "@/lib/cars/store";
import { clientIp } from "@/lib/client-ip";
import { allowanceMessage, takeGuestAllowance } from "@/lib/guest/allowance";
import { verifyTurnstile } from "@/lib/guest/turnstile";
import type { HistoryRecord } from "@/lib/history/parse";
import { historyRuleHits, savedHistory, summarizeHistory } from "@/lib/history/summary";
import { parseListing } from "@/lib/listing/parse";
import { zipToState } from "@/lib/geo/zip";
import type { LiveListing } from "@/lib/live/parse";
import { rateLimit } from "@/lib/rate-limit";
import type { AccidentStatus, SellerType, TitleStatus, Usage } from "@/lib/listing/parse";
import type { PriceCheck } from "@/lib/value/client";
import { OWNER_CHECK_CALLS, runPriceLookup, withDeadline, type PriceRun } from "@/lib/value/price-run";
import { valueCar } from "@/lib/value/estimate";
import { COUNTED_BY_ALLOWANCE } from "@/lib/meter";
import { claimUsage, quotaBlock } from "@/lib/usage";
import { checkVin, normalizeVin } from "@/lib/vin";

export type PriceState =
  | { status: "idle" }
  | { status: "error"; message: string }
  | {
      status: "done";
      live: LiveListing | null;
      /** Past listings of this VIN (oldest first); null without a VIN or if the lookup failed. */
      history: HistoryRecord[] | null;
      /** null when year/make/model are unknown even after the live lookup. */
      sources: PriceCheck | null;
      /** What was priced (the page re-prices from the comps if the details are edited). */
      car: { year: number; make: string; model: string; trim: string | null; miles: number | null } | null;
      notes: string[];
    };

// Quota guards (PLAN.md §10): a check spends up to 5 calls (3 MarketCheck, 2 Auto.dev).
// In-memory per server instance until the Phase 7 usage meter.
const PER_IP_PER_MINUTE = 3;
const PER_DAY = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

const text = (v: FormDataEntryValue | null, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const int = (v: FormDataEntryValue | null, min: number, max: number) => {
  const n = Number(text(v, 12).replace(/[,$]/g, ""));
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/**
 * "Check price & history" (features 2 + 2b). Reachable by direct POST, so it
 * checks login and validates every field itself. Only runs on a click.
 */
export async function priceCheckAction(_prev: PriceState, form: FormData): Promise<PriceState> {
  // Owner or Hunt Pass: the full check. A visitor or a free account: a lean, rationed check (below).
  const me = await account();
  const owner = privileged(me) ? me : null;

  const vinRaw = normalizeVin(text(form.get("vin"), 40));
  const vin = vinRaw && checkVin(vinRaw).ok ? vinRaw : null;
  // ZIP for local prices. With a VIN it may be left out: the car is still looked up
  // online, and priced where it's listed (or not priced until a ZIP is given).
  const zipIn = text(form.get("zip"), 5);
  const zip = validZip(zipIn) ?? validZip(text(form.get("listingZip"), 5));
  if (!zip && (zipIn || !vin)) return { status: "error", message: "Enter your 5-digit US ZIP code, so prices are local." };
  const year = int(form.get("year"), 1981, new Date().getFullYear() + 1);
  let make = text(form.get("make"), 40) || null;
  let model = text(form.get("model"), 60) || null;
  const trim = text(form.get("trim"), 60) || null;
  // Hybrid or not (`hybridForPricing` on the page): the similar cars are searched with the same powertrain.
  const hy = text(form.get("hybrid"), 1);
  const hybrid = hy === "1" ? true : hy === "0" ? false : null;
  const miles = int(form.get("miles"), 0, 600_000);
  if (make && !/^[a-z][a-z -]{1,39}$/i.test(make)) make = null;
  if (model && !/^[a-z0-9][a-z0-9 .-]{0,59}$/i.test(model)) model = null;
  if (!vin && !(year && make && model)) return { status: "error", message: "Need the VIN, or the year, make and model, to check the price." };

  const ip = await clientIp();
  if (!rateLimit(`price:${ip}`, PER_IP_PER_MINUTE, 60_000)) return { status: "error", message: "Too many checks in a minute. Wait a moment and try again." };
  if (!rateLimit("price:day", PER_DAY, DAY_MS)) return { status: "error", message: `Daily limit reached (${PER_DAY} price checks), to protect the free API quota. Try again tomorrow.` };
  if (owner) {
    const blocked = (await passBlock(owner, OWNER_CHECK_CALLS)) ?? (await quotaBlock({ ...OWNER_CHECK_CALLS }));
    if (blocked) return { status: "error", message: blocked };
  } else {
    // Demo visitor: prove you're a person, then the shared daily/monthly allowance
    // (Supabase, also keeps the owner's monthly reserve). Order matters: a bot
    // without a valid token never touches the counter.
    if (!(await verifyTurnstile(form.get("cf-turnstile-response"), "price"))) {
      return { status: "error", message: "Please complete the \"I'm human\" check below the button, then press it again." };
    }
    // Keyed by device (not by account), so making accounts adds no lookups.
    const allowed = await takeGuestAllowance("price");
    if (allowed !== "ok") return { status: "error", message: allowanceMessage(allowed, "price") };
  }

  const r = await withDeadline(runPriceLookup({ owner: !!owner, vin, year, make, model, trim, miles, zip, hybrid }, owner ? claimUsage : COUNTED_BY_ALLOWANCE));
  // Kept with the car in My cars for any login (row-level security keeps it to their own cars).
  if (r.status !== "done" || !me || !r.sources || !r.car) return r;
  try {
    await rememberValue(form, r);
  } catch (err) {
    console.error("priceCheckAction save failed", err instanceof Error ? err.message : "unknown error");
  }
  return r;
}

const validZip = (z: string | null | undefined) => (z && /^\d{5}$/.test(z) && zipToState(z) ? z : null);

/** Remember the result in "My cars" (if this check was saved there). Only a login has a My cars. */
async function rememberValue(form: FormData, r: Extract<PriceRun, { status: "done" }>) {
  const carId = int(form.get("carId"), 1, Number.MAX_SAFE_INTEGER);
  if (!carId || !r.sources || !r.car) return;
  const { live, history, sources } = r;
  const miles = r.car.miles;
  // The page's value wins unless it's "unknown"; then the live listing's (or the default).
  const pick = <T extends string>(v: FormDataEntryValue | null, allowed: readonly T[], dflt: T): T => {
    const t = text(v, 20) as T;
    return allowed.includes(t) && t !== "unknown" ? t : dflt;
  };
  const price = int(form.get("price"), 1, 1_000_000) ?? live?.price ?? null;
  const v = valueCar(sources, {
    price, miles,
    sellerType: pick<SellerType>(form.get("sellerType"), ["private", "dealer", "unknown"], live?.sellerType ?? "unknown"),
    accident: live?.accidentCount ? "reported" : pick<AccidentStatus>(form.get("accident"), ["none", "reported", "unknown"], "unknown"),
    titleStatus: pick<TitleStatus>(form.get("titleStatus"), ["clean", "salvage", "rebuilt", "flood", "lemon", "branded", "unknown"], "unknown"),
    usage: pick<Usage>(form.get("usage"), ["personal", "fleet", "rental", "unknown"], live?.usage ?? "unknown"),
  });
  // History findings for this car as the page sees it (seller, price, miles).
  let kept = null;
  if (history) {
    const h = summarizeHistory(history);
    const asListed = { ...parseListing(""), kind: "text" as const, sellerType: pick<SellerType>(form.get("sellerType"), ["private", "dealer", "unknown"], "unknown"), price, miles: int(form.get("miles"), 0, 600_000) };
    kept = savedHistory(h, historyRuleHits(asListed, h));
  }
  if (v) await saveValue(carId, { fairLow: v.low, fairHigh: v.high, dealLabel: v.label, fair: v.fair }, live && !live.removedAt ? { price: live.price, source: live.source } : null, kept);
}

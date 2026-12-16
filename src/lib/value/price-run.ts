import "server-only";
import { fetchVinHistory } from "@/lib/history/client";
import type { HistoryRecord } from "@/lib/history/parse";
import { recentMiles } from "@/lib/history/summary";
import { zipToState } from "@/lib/geo/zip";
import { lookupLiveListing } from "@/lib/live/client";
import type { LiveListing } from "@/lib/live/parse";
import { quotaBlock, type Provider } from "@/lib/usage";
import { fetchPredicted, fetchPriceSources, type PriceCheck } from "./client";

/**
 * "Check price & history", the lookups themselves (moved out of app/actions/price.ts so the server can run the same
 * check without a browser form): the live listing (Auto.dev, MarketCheck as backup for the owner), the VIN's listing
 * history, and the similar cars that price it. Every call is counted with `record` (the owner's meter, or the PC
 * collector's key). The caller checks who's asking and the quota first; `serverPriceCheck` does both for the server.
 */

export type PriceRun =
  | { status: "error"; message: string }
  | {
      status: "done";
      live: LiveListing | null;
      history: HistoryRecord[] | null;
      sources: PriceCheck | null;
      car: { year: number; make: string; model: string; trim: string | null; miles: number | null } | null;
      notes: string[];
    };

export type PriceRunInput = { owner: boolean; vin: string | null; year: number | null; make: string | null; model: string | null; trim: string | null; miles: number | null; zip: string | null; hybrid?: boolean | null };

/** Calls one full owner check can make: 4 MarketCheck (live backup, history, price model, comps), 2 Auto.dev. */
export const OWNER_CHECK_CALLS = { marketcheck: 4, autodev: 2 } as const;

// The whole check answers within this, even when a listing site hangs (each call also has its own timeout).
export const PRICE_DEADLINE_MS = 25_000;

const validZip = (z: string | null | undefined) => (z && /^\d{5}$/.test(z) && zipToState(z) ? z : null);

type Record_ = (counts: Partial<Record<Provider, number>>) => Promise<void>;

export async function runPriceLookup(input: PriceRunInput, record: Record_): Promise<PriceRun> {
  const { owner, vin, trim } = input;
  const hybrid = input.hybrid ?? null;
  let { year, make, model, miles, zip } = input;
  const notes: string[] = [];
  // When the car is already known (VIN decode or listing) the price search starts now, alongside the lookups.
  const milesUpfront = miles;
  const early = year && make && model && zip
    ? fetchPriceSources({ vin, year, make, model, trim, miles, zip, hybrid }, { skipPriceModel: !owner || miles === null })
    : null;
  try {
    let live: LiveListing | null = null;
    let liveTried: string[] = [];
    let history: HistoryRecord[] | null = null;
    if (vin) {
      const [r, h] = await Promise.all([
        // Visitors: Auto.dev only (1,000/month), never the MarketCheck backup.
        lookupLiveListing(vin, owner ? undefined : { autoDevOnly: true }),
        fetchVinHistory(vin).catch((err) => {
          console.error("vin history failed", err instanceof Error ? err.message : "unknown error");
          notes.push("The listing history didn't answer just now. Try again later.");
          return null;
        }),
      ]);
      live = r.listing;
      liveTried = r.tried;
      history = h;
      if (r.failed.length) notes.push(`${r.failed.join(" and ")} didn't answer for the live listing.`);
    }
    // Calls made so far (live lookup + history), counted even if no price check follows.
    const lookupCalls = { autodev: liveTried.includes("Auto.dev") ? 1 : 0, marketcheck: (liveTried.includes("MarketCheck") ? 1 : 0) + (vin && process.env.MARKETCHECK_API_KEY ? 1 : 0) };
    year ??= live?.year ?? null;
    make ??= live?.make ?? null;
    model ??= live?.model ?? null;
    miles ??= live?.miles ?? null;
    if (miles === null && history) {
      const seen = recentMiles(history);
      if (seen) {
        miles = seen.miles;
        notes.push(`Miles taken from its last listing (${seen.miles.toLocaleString("en-US")} on ${seen.date}). Check the dashboard.`);
      }
    }
    if (!(year && make && model)) {
      await record(lookupCalls);
      return { status: "done", live, history, sources: null, car: null, notes: [...notes, "Couldn't tell the year, make and model, so there's no price check. Paste the listing text too."] };
    }
    zip ??= validZip(live?.zip);
    if (!zip) {
      await record(lookupCalls);
      return { status: "done", live, history, sources: null, car: { year, make, model, trim: trim ?? live?.trim ?? null, miles }, notes };
    }
    // Visitors skip MarketCheck's price model (1 call): sold + for-sale comps still price the car.
    let sources: PriceCheck;
    if (early) {
      sources = await early;
      // Miles found only now (VIN only): the owner's price model runs with them.
      if (owner && vin && milesUpfront === null && miles !== null) sources = { ...sources, predicted: await fetchPredicted(vin, miles, zip) };
    } else {
      sources = await fetchPriceSources({ vin, year, make, model, trim: trim ?? live?.trim ?? null, miles, zip, hybrid }, { skipPriceModel: !owner });
    }
    await record({
      autodev: lookupCalls.autodev + 1,
      marketcheck: lookupCalls.marketcheck + (vin && miles !== null ? 1 : 0) + 1,
    });
    if (sources.powertrainNote) notes.push(sources.powertrainNote);
    if (sources.failed.length) notes.push(`Couldn't reach ${sources.failed.join(", ")} just now; the value uses the other sources.`);
    if (miles === null) notes.push("The miles are unknown, so the value is for an average-mileage car.");
    return { status: "done", live, history, sources, car: { year, make, model, trim: trim ?? live?.trim ?? null, miles }, notes };
  } catch (err) {
    console.error("price check failed", err instanceof Error ? err.message : "unknown error");
    return { status: "error", message: "Something went wrong while checking the price. Try again." };
  }
}

/** The lookups within the deadline: whatever doesn't answer in time is an error, not a hung request. */
export async function withDeadline(run: Promise<PriceRun>): Promise<PriceRun> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<PriceRun>((resolve) => {
    timer = setTimeout(
      () => resolve({ status: "error", message: "The listing sites took longer than 25 seconds to answer. Try again in a minute: whatever came back is cached, so the next try is quicker." }),
      PRICE_DEADLINE_MS,
    );
  });
  try {
    return await Promise.race([run, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The owner's full check from the server (the Auto search's deep check), with no browser: refused before any call when
 * the free quota can't cover a whole check or can't be read (`strict`: the PC collector has no login), then the same
 * lookups as the page's button, counted with `record`. Only for server code that has already checked who's asking.
 */
export async function serverPriceCheck(input: Omit<PriceRunInput, "owner">, o: { record: Record_; strict: boolean }): Promise<PriceRun> {
  const blocked = await quotaBlock({ ...OWNER_CHECK_CALLS }, { strict: o.strict });
  if (blocked) return { status: "error", message: blocked };
  return withDeadline(runPriceLookup({ ...input, owner: true, zip: validZip(input.zip) }, o.record));
}

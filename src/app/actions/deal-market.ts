"use server";

import { currentUser } from "@/lib/auth/session";
import { fetchMarket } from "@/lib/deal/client";
import { mergeMarket, type MarketCar } from "@/lib/deal/market";
import { rateLimit } from "@/lib/rate-limit";
import { quotaBlock, recordUsage } from "@/lib/usage";

export type MarketState =
  | { status: "error"; message: string }
  | { status: "done"; cars: MarketCar[]; found: number; dropped: number; notes: string[] };

/**
 * The Deal finder's nationwide search (owner only): similar cars for sale anywhere in the US. Costs 1–2 MarketCheck
 * calls and 1 Auto.dev call, cached a day per car, checked against the free quota first (fails closed).
 */
export async function findMarketAction(input: { vin: string | null; make: string; model: string; year: number; miles: number; hybrid: boolean | null }): Promise<MarketState> {
  const user = await currentUser();
  if (!user) return { status: "error", message: "Log in as the owner to search similar cars nationwide." };
  if (!rateLimit(`deal-market:${user.id}`, 6, 60_000)) return { status: "error", message: "Too many searches in a minute. Wait a moment." };
  const make = typeof input.make === "string" ? input.make.trim().slice(0, 40) : "";
  const model = typeof input.model === "string" ? input.model.trim().replace(/\s+hybrid$/i, "").slice(0, 60) : "";
  const thisYear = new Date().getFullYear();
  if (!/^[a-z][a-z -]{1,39}$/i.test(make) || !/^[a-z0-9][a-z0-9 .-]{0,59}$/i.test(model)) return { status: "error", message: "The car's make and model weren't read, so similar cars can't be searched." };
  if (!Number.isInteger(input.year) || input.year < 1990 || input.year > thisYear + 1) return { status: "error", message: "The car's model year wasn't read." };
  if (!Number.isFinite(input.miles) || input.miles < 0 || input.miles > 500_000) return { status: "error", message: "The car's miles weren't read: add them (Fix in 'What we read from the ad') and try again." };
  const vin = typeof input.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(input.vin) ? input.vin : null;
  const hybrid = input.hybrid === true ? true : input.hybrid === false ? false : null;

  const blocked = await quotaBlock({ marketcheck: 2, autodev: 1 });
  if (blocked) return { status: "error", message: blocked };
  const got = await fetchMarket({ make, model, year: input.year, miles: Math.round(input.miles), hybrid });
  await recordUsage(got.calls);
  const { cars, dropped } = mergeMarket(got.lists, { vin });
  return { status: "done", cars, found: got.found, dropped, notes: got.notes };
}

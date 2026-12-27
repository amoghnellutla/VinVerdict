import type { Provider } from "./usage";

/**
 * Every request to a service with a free monthly quota (MarketCheck, Auto.dev) goes through `metered`: counted first,
 * then made. Counting afterwards missed calls (a check that failed or timed out half way counted none of them; a count
 * that wasn't stored was only logged), and checks started at the same moment all saw the same total. The count is an
 * atomic add followed by a read of the month's total, so whoever reads last sees everyone's calls. Pure.
 */

/** Counts these calls before they're made. The reason they may not be made, or null. (lib/usage `claimUsage`, `collectorClaim`.) */
export type Claim = (counts: Partial<Record<Provider, number>>) => Promise<string | null>;

/** For a demo visitor: the Supabase allowance (`takeGuestAllowance`) counted the whole check before it started. */
export const COUNTED_BY_ALLOWANCE: Claim = async () => null;

export class QuotaRefused extends Error {}

const KEY: Partial<Record<Provider, string>> = { marketcheck: "MARKETCHECK_API_KEY", autodev: "AUTODEV_API_KEY" };

export async function metered<T>(claim: Claim, provider: Provider, call: () => Promise<T>): Promise<T> {
  // Without its key the service isn't called at all, so there's nothing to count.
  if (process.env[KEY[provider] ?? ""]) {
    const no = await claim({ [provider]: 1 });
    if (no) throw new QuotaRefused(no);
  }
  return call();
}

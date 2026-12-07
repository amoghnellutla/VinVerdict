import "server-only";
import { cacheLife } from "next/cache";
import { parseGsa, type AuctionLot } from "./gsa";

/**
 * GSA Auctions' active lots, from the official free API (api.gsa.gov; it answers with a link to the day's file of
 * active auctions). Free: an api.data.gov key (GSA_API_KEY in .env.local / Vercel) allows 1,000 requests an hour;
 * until one is set, the public DEMO_KEY (a few dozen a day per address) is enough because the result is kept an hour
 * for every server instance. Only vehicle lots are kept. Null when it can't be read.
 */
export async function gsaVehicleLots(): Promise<AuctionLot[] | null> {
  "use cache: remote";
  cacheLife({ stale: 600, revalidate: 3_600, expire: 6 * 3_600 });
  const key = process.env.GSA_API_KEY || "DEMO_KEY";
  try {
    const res = await fetch(`https://api.gsa.gov/assets/gsaauctions/v2/auctions?api_key=${encodeURIComponent(key)}&format=JSON`, {
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    // The redirect must land on GSA's own file store.
    const host = new URL(res.url).hostname;
    if (!res.ok || !(host === "api.gsa.gov" || /(^|\.)gsa-prod-ppms-attachments-prod\.s3\.amazonaws\.com$/.test(host))) return null;
    const lots = parseGsa(await res.json());
    return lots.length ? lots : null;
  } catch {
    return null;
  }
}

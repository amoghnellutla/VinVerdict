import "server-only";
import { cacheLife } from "next/cache";
import { safeFetchPage } from "@/lib/net/safe-fetch";
import { historyLinks, type HistoryLinks } from "./history-link";

const DAY = 86_400;

/**
 * The free Carfax or AutoCheck link on a dealer's own listing page, read through the SSRF-safe fetch (public
 * addresses only, robots.txt honoured). Cached a week per page. Null when the page can't be read.
 */
export async function dealerHistoryLinks(url: string): Promise<HistoryLinks | null> {
  "use cache";
  cacheLife({ stale: 3_600, revalidate: 7 * DAY, expire: 30 * DAY });
  const r = await safeFetchPage(url);
  return r.ok ? historyLinks(r.html) : null;
}

import "server-only";
import { cacheLife } from "next/cache";
import { safeFetchPage } from "@/lib/net/safe-fetch";
import { htmlText } from "./client";
import { readDealerPage, type DealerPage } from "./page-facts";

const DAY = 86_400;

/**
 * A dealer listing page's facts: whose car it is about (its address after redirects, its main section, its data), and
 * from that section only its free report links, title words, prices and price terms, with the dealer's own fee words. Read
 * them through `pageFacts` (./page-facts), which sets another car's page aside.
 * One read, cached a week (shared by every server, so a dealer's site isn't asked again); a page that couldn't be read
 * is tried again the next day.
 */
export async function dealerPage(url: string): Promise<DealerPage | null> {
  "use cache: remote";
  const r = await safeFetchPage(url);
  if (!r.ok) {
    cacheLife({ stale: 300, revalidate: DAY, expire: 2 * DAY });
    return null;
  }
  cacheLife({ stale: 3_600, revalidate: 7 * DAY, expire: 30 * DAY });
  const text = htmlText(r.html);
  return readDealerPage({ html: r.html, text, url: r.url });
}

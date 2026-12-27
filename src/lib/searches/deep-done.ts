/**
 * What a deep check really did, for lib/searches/deep-complete. Each part is true only on positive evidence: a part that
 * didn't run, failed, or found nothing to go on is false, never assumed. Pure.
 */
import type { PageCheck, PageIdentity } from "@/lib/buyer-report/page";
import type { DeepDone } from "./deep-complete";

const name = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
type Named = { year?: number | null; make?: string | null; model?: string | null };
/** NHTSA's year, make and model are all there and all the ad's (the same test as the review's "matches the ad"). */
function decodeMatches(ad: Named, decoded: Named | null): boolean {
  if (!decoded?.year || !decoded.make || !decoded.model || !ad.year || !ad.make || !ad.model) return false;
  const [a, b] = [name(ad.model), name(decoded.model)];
  return ad.year === decoded.year && name(ad.make) === name(decoded.make) && (a.startsWith(b) || b.startsWith(a));
}

export function deepDone(i: {
  vin: string | null;
  price: number;
  miles: number | null;
  ad: Named;
  /** The price check ran and gave this car a price. */
  priced: boolean;
  /** The listing's page: what identifies its car and price, or null when it wasn't read (or was another car's). */
  page: PageIdentity | null;
  /** All of its words about this car were read (lib/buyer-report/page `wholePage`). */
  whole: boolean;
  pageCheck: PageCheck | null;
  decoded: Named | null;
  /** The VIN NHTSA was asked about, and whether its check digit is right. */
  decodedVin: string | null;
  vinOk: boolean;
  /** Miles on the VIN's other listings; undefined when nobody looked for them. */
  milesAgree: boolean | undefined;
  /** Photos the vision AI read, and how many the page has (null: not known, so "none" is never assumed). */
  photosRead: number;
  photosOnPage: number | null;
  /** The verdict is the AI's, passed by code's checks. */
  ai: boolean;
}): DeepDone {
  const vin = i.vin?.toUpperCase() ?? null;
  return {
    priced: i.priced && !!vin,
    pageRead: !!i.page && i.whole,
    // This VIN and this price are both on the page's own part, and nothing there disagrees.
    pageAgrees: !!i.page && !!vin && i.page.vins.includes(vin) && i.page.prices.some((p) => Math.abs(p - i.price) < 100) && !i.pageCheck?.otherVin && !i.pageCheck?.price,
    vinDecoded: !!vin && i.vinOk && i.decodedVin?.toUpperCase() === vin && decodeMatches(i.ad, i.decoded),
    milesAgree: i.miles != null && i.milesAgree === true,
    photos: i.photosRead > 0 || (!!i.page && i.photosOnPage === 0),
    ai: i.ai,
  };
}

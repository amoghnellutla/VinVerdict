import "server-only";

import { breaksAskFor } from "@/lib/breaks/data";
import type { Ledger } from "./listed";
import type { SavedSearch } from "./match";
import { trainPriceModels } from "./price-model";
import { reviewFound, sightingsOf, type Reviewed } from "./review";
import { reviewWithPages } from "./review-pages";
import { listingKey } from "./run-view";
import type { FoundListing } from "./store";
import { vinInfo } from "./vin-info";

/**
 * Every search's stored listings checked as the run card checks them (lib/searches/run-view), each with its search's
 * own price model, the VINs of `urls` decoded by NHTSA within `vinMs` (free, cached). Shared by the collector's run
 * report and its re-check of phone notes when they're due (app/api/collector), and the inbox's re-check when it's opened
 * (lib/push/recheck), so a note is judged the same way in each. A search whose rows couldn't be read (null) adds nothing, and one that couldn't be read to its end (`cut`) may hide another listing's bad news: then no car here is a pick (`unread`). `listed` is the collector's ledger of re-opened listing pages (lib/searches/listed): a car whose page said it's gone is left out as sold.
 */
export async function reviewForUrls(all: { s: SavedSearch; rows: FoundListing[] | null; cut?: boolean }[], urls: string[], vinMs: number, listed?: Ledger, maxVins = 60): Promise<Reviewed[]> {
  const wanted = new Set(urls.map(listingKey));
  // Every search's listings are the sightings (as on the Auto search page): the same VIN in an overlapping search, at
  // another price or with the owner's problem check on it, counts for the alerts too.
  const sightings = sightingsOf(all.flatMap((x) => x.rows ?? []));
  const unread = all.some((x) => !x.rows || x.cut);
  return (
    await Promise.all(
      all.map(async ({ s, rows }) => {
        if (!rows) return [];
        const models = trainPriceModels(rows);
        const vins = await vinInfo(rows.filter((x) => wanted.has(listingKey(x.url))).map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v), maxVins, vinMs);
        // `vinMs` 0 is a first look, to choose which VINs to ask about: no page is read for it.
        return (vinMs > 0 ? reviewWithPages : reviewFound)(rows, s, { vins, sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed, unread });
      }),
    )
  ).flat();
}

import "server-only";

import { breaksAskFor } from "@/lib/breaks/data";
import type { Ledger } from "./listed";
import type { SavedSearch } from "./match";
import { observation, trainPriceModel } from "./price-model";
import { reviewFound, type Reviewed } from "./review";
import { listingKey } from "./run-view";
import type { FoundListing } from "./store";
import { vinInfo } from "./vin-info";

/**
 * Every search's stored listings checked as the run card checks them (lib/searches/run-view), each with its search's
 * own price model, the VINs of `urls` decoded by NHTSA within `vinMs` (free, cached). Shared by the collector's run
 * report and its re-check of phone notes when they're due (app/api/collector), and the inbox's re-check when it's opened
 * (lib/push/recheck), so a note is judged the same way in each. A search whose rows couldn't be read (null) adds nothing. `listed` is the collector's ledger of re-opened listing pages (lib/searches/listed): a car whose page said it's gone is left out as sold.
 */
export async function reviewForUrls(all: { s: SavedSearch; rows: FoundListing[] | null }[], urls: string[], vinMs: number, listed?: Ledger): Promise<Reviewed[]> {
  const wanted = new Set(urls.map(listingKey));
  // Every search's listings are the sightings (as on the Auto search page): the same VIN in an overlapping search, at
  // another price or with the owner's problem check on it, counts for the alerts too.
  const sightings = all.flatMap((x) => x.rows ?? []).filter((x) => x.vin).map((x) => ({ vin: x.vin!, url: x.url, price: x.price, source: x.source, miles: x.car.miles, firstSeen: x.firstSeen, track: x.track }));
  return (
    await Promise.all(
      all.map(async ({ s, rows }) => {
        if (!rows) return [];
        const model = trainPriceModel(rows.map((x) => observation(x.price, x.car)));
        const vins = await vinInfo(rows.filter((x) => wanted.has(listingKey(x.url))).map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v), 60, vinMs);
        return reviewFound(rows, s, { vins, sightings, lastDealerRun: s.lastDealerRun, model, breaks: breaksAskFor, listed });
      }),
    )
  ).flat();
}

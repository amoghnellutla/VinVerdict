import "server-only";

import { breaksAskFor } from "@/lib/breaks/data";
import type { PatientPrefs } from "@/lib/patient/prefs";
import { homeZip, policyFor } from "@/lib/profile/policy";
import { withWorth } from "@/lib/profile/worth";
import { stampFor, type Stamp } from "@/lib/profile/stamp";
import { strictLedger, type Ledger } from "./listed";
import type { SavedSearch } from "./match";
import { trainPriceModels } from "./price-model";
import { reviewFound, sightingsOf, type Reviewed, type Sighting } from "./review";
import { reviewWithPages } from "./review-pages";
import { listingKey } from "./run-view";
import type { FoundListing } from "./store";
import { vinInfo } from "./vin-info";

/**
 * With the nationwide profile on a search can hold thousands of cars, too many VINs to ask NHTSA about while a page
 * loads. These are the ones whose answer can matter now: asking less than a typical price (one
 * near home can cost the least delivered without a low asking price), or with no typical price yet, nothing serious against them. Every one of them, never the first so many; a car left out shows its VIN as not checked and can't be a pick.
 * `buyer`: the policy's stamp, so an old search's price, years and miles don't keep a VIN from being asked about.
 */
export const vinsWorthAsking = (rows: FoundListing[], s: SavedSearch, sightings: Sighting[], buyer?: Stamp): string[] =>
  [...new Set(reviewFound(rows, s, { vins: {}, sightings, lastDealerRun: s.lastDealerRun, ...trainPriceModels(rows), strict: true, buyer })
    .filter((r) => !r.stop && (r.typical == null || r.tier === "great" || r.tier === "good" || (r.below ?? 0) > 0)).flatMap((r) => [r, ...(r.merged ?? [])]).map((r) => r.vin ?? r.car.vin).filter((v): v is string => !!v))];

/**
 * Every search's stored listings checked as the run card checks them (lib/searches/run-view), each with its search's
 * own price model, the VINs of `urls` decoded by NHTSA within `vinMs` (free, cached). Shared by the collector's run
 * report and its re-check of phone notes when they're due (app/api/collector), and the inbox's re-check when it's opened
 * (lib/push/recheck), so a note is judged the same way in each. A search whose rows couldn't be read (null) adds nothing, and one that couldn't be read to its end (`cut`) may hide another listing's bad news: then no car here is a pick (`unread`). `listed` is the collector's ledger of re-opened listing pages (lib/searches/listed): a car whose page said it's gone is left out as sold. `prefs`: what he entered for a patient buy, so a car costs here what it costs on the board.
 */
export async function reviewForUrls(all: { s: SavedSearch; rows: FoundListing[] | null; cut?: boolean }[], urls: string[], vinMs: number, listed?: Ledger, maxVins = 60, prefs?: PatientPrefs | null, elsewhere: FoundListing[] = []): Promise<Reviewed[]> {
  const wanted = new Set(urls.map(listingKey));
  // Every search's listings are the sightings (as on the Auto search page): the same VIN in an overlapping search, at
  // another price or with the owner's problem check on it, counts for the alerts too.
  const sightings = sightingsOf([...all.flatMap((x) => x.rows ?? []), ...elsewhere]);
  const unread = all.some((x) => !x.rows || x.cut);
  const buyer = stampFor(all.map((x) => x.s));
  // The nationwide profile: every VIN asked for is decoded (NHTSA is free), and a redirect never counts as sold.
  const strict = !!policyFor(all.map((x) => x.s));
  if (strict && listed) listed = strictLedger(listed);
  const reviewed = (
    await Promise.all(
      all.map(async ({ s, rows }) => {
        if (!rows) return [];
        const models = trainPriceModels(rows);
        const vins = await vinInfo(rows.filter((x) => wanted.has(listingKey(x.url))).map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v), strict ? Infinity : maxVins, vinMs, strict);
        // `vinMs` 0 is a first look, to choose which VINs to ask about: no page is read for it.
        return (vinMs > 0 ? reviewWithPages : reviewFound)(rows, s, { vins, sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed, unread, ...(strict ? { strict } : {}), buyer });
      }),
    )
  ).flat();
  // Every search's cars together: what similar cars ask is the same here as on the board (lib/profile/worth).
  return strict ? withWorth(reviewed, { zip: homeZip(all.map((x) => x.s)), prefs }) : reviewed;
}

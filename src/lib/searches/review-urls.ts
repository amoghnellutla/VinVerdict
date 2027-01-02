import "server-only";

import { breaksAskFor } from "@/lib/breaks/data";
import type { PatientPrefs } from "@/lib/patient/prefs";
import { awayFrom } from "@/lib/profile/comps";
import { homeZip, isProfileSearch, policyFor } from "@/lib/profile/policy";
import { withWorth } from "@/lib/profile/worth";
import { stampFor, type Stamp } from "@/lib/profile/stamp";
import { DAY_TRIP } from "./deep-plan";
import { strictLedger, type Ledger } from "./listed";
import type { SavedSearch } from "./match";
import { trainPriceModels } from "./price-model";
import { reviewFound, sightingsOf, type Reviewed, type Sighting } from "./review";
import { reviewWithPages } from "./review-pages";
import { listingKey } from "./run-view";
import type { FoundListing } from "./store";
import { NOT_PRICE_FLAG } from "./real-price";
import { vinInfo } from "./vin-info";

/**
 * With the nationwide profile on a search can hold thousands of cars, too many VINs to ask NHTSA about while a page
 * loads. These are the ones whose answer can matter now. With his policy that's every one not priced above three quarters of
 * the others (2027-01-02: only the cheap ones were asked about, so fairly priced cars never passed the VIN check and were on no list): asking less than a typical price, or with no typical price yet, nothing serious against them. With his policy, also any car within a day's drive (at the usual price it can still cost the least at home) or with a record on file, whatever it asks: the phone's check reads its VIN, so the board has to.
 * Every one of them, never the first so many; a car left out shows its VIN as not checked and can't be a pick.
 * `buyer`: the policy's stamp, so an old search's price, years and miles don't keep a VIN from being asked about.
 */
/** A search's own price models. The marker search trains one for each of its models (./review `reviewEveryModel`), so none is made of them all. */
export const modelsFor = (s: SavedSearch, rows: FoundListing[]) => (isProfileSearch(s) ? {} : trainPriceModels(rows));
/** Nothing serious against it but a number that can't be its price: it's listed as "Price not stated", so its VIN counts too. */
const onlyPrice = (r: Reviewed) => !!r.notPrice && r.flags.every((f) => f.level !== "stop" || f.text.startsWith(NOT_PRICE_FLAG));
export const vinsWorthAsking = (rows: FoundListing[], s: SavedSearch, sightings: Sighting[], buyer?: Stamp, /** What the review after it is given too: the same words, so the work isn't done twice. */ same: { listed?: Ledger; unread?: boolean; breaks?: typeof breaksAskFor } = {}): string[] =>
  [...new Set(reviewFound(rows, s, { vins: {}, sightings, lastDealerRun: s.lastDealerRun, ...modelsFor(s, rows), strict: true, buyer, ...same })
    .filter((r) => (!r.stop || onlyPrice(r)) && (r.typical == null || (!!buyer && r.tier !== "overpay") || r.tier === "great" || r.tier === "good" || (r.below ?? 0) > 0 || (!!buyer && ((awayFrom(s.zip, r.car) ?? Infinity) <= DAY_TRIP || [r, ...(r.merged ?? [])].some((x) => !!x.car.history || !!x.track?.reports?.length))))).flatMap((r) => [r, ...(r.merged ?? [])]).map((r) => r.vin ?? r.car.vin).filter((v): v is string => !!v))];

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
        const models = modelsFor(s, rows);
        const asked = rows.filter((x) => wanted.has(listingKey(x.url))).map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v);
        // And every VIN the board asks about: a run names at most 400 of its listings, and a car past them would be
        // undecided in a note while the board shows it as passed or promising.
        const vins = await vinInfo(strict && vinMs > 0 ? [...asked, ...vinsWorthAsking(rows, s, sightings, buyer, { listed, unread, breaks: breaksAskFor })] : asked, strict ? Infinity : maxVins, vinMs, strict);
        // `vinMs` 0 is a first look, to choose which VINs to ask about: no page is read for it.
        return (vinMs > 0 ? reviewWithPages : reviewFound)(rows, s, { vins, sightings, lastDealerRun: s.lastDealerRun, ...models, breaks: breaksAskFor, listed, unread, ...(strict ? { strict } : {}), buyer });
      }),
    )
  ).flat();
  // Every search's cars together: what similar cars ask is the same here as on the board (lib/profile/worth).
  return strict ? withWorth(reviewed, { zip: homeZip(all.map((x) => x.s)), prefs }) : reviewed;
}

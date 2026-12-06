import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { SearchResults } from "@/components/searches/SearchResults";
import { decodeVin } from "@/lib/nhtsa/client";
import { reviewFound, type VinInfo } from "@/lib/searches/review";
import { getSearch, listFound, listTraining, vinSightings } from "@/lib/searches/store";
import { trainPriceModel } from "@/lib/searches/price-model";
import { checkVin } from "@/lib/vin";

export const metadata: Metadata = { title: "Auto search results" };

// With Cache Components, a param with no generateStaticParams is runtime data, read inside Suspense.
export default function SearchResultsPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <>
      <OwnerHub active="/searches" description="Everything this search found nationwide, checked and ranked: best value for its year and miles first, anything with a serious warning last." />
      <Suspense fallback={<p className="text-muted">Loading what it found…</p>}>
        {params.then(({ id }) => <Results id={Number(id)} />)}
      </Suspense>
    </>
  );
}

/** NHTSA's decode of each VIN (free, cached for weeks), at most 60 per page: a VIN that fails its check digit isn't sent. */
async function vinInfo(vins: string[]): Promise<Record<string, VinInfo>> {
  const out: Record<string, VinInfo> = {};
  await Promise.all(
    vins.slice(0, 60).map(async (v) => {
      if (!checkVin(v).ok) return void (out[v] = { valid: false });
      try {
        const d = await decodeVin(v);
        out[v] = { valid: true, year: d.year, make: d.make, model: d.model };
      } catch {
        out[v] = { valid: true };
      }
    }),
  );
  return out;
}

async function Results({ id }: { id: number }) {
  if (!Number.isInteger(id)) return <p>That search wasn&apos;t found. <Link href="/searches" className="link">Back to your searches</Link></p>;
  const s = await getSearch(id);
  if (!s.ok) return <p>That search wasn&apos;t found. <Link href="/searches" className="link">Back to your searches</Link></p>;
  const f = await listFound(id);
  if (!f.ok) return <p className="text-bad">Couldn&apos;t load what it found just now. Reload to try again.</p>;
  const vins = [...new Set(f.value.map((x) => x.vin ?? x.car.vin).filter((v): v is string => !!v))];
  const [info, seen, training] = await Promise.all([vinInfo(vins), vinSightings(vins), listTraining(s.value.make, s.value.model)]);
  // The price model for this make and model, retrained on every listing seen so far.
  const model = training.ok
    ? trainPriceModel(training.value.map((t) => ({ price: t.price, year: t.car.year, miles: t.car.miles, trim: t.car.trim, state: t.car.state, seller: t.car.seller })))
    : null;
  const reviewed = reviewFound(f.value, s.value, { vins: info, sightings: seen.ok ? seen.value : [], lastDealerRun: s.value.lastDealerRun, model });
  // Remounted when the search is changed (its last run cleared), so it searches again by itself.
  return <SearchResults key={`${s.value.id}:${s.value.lastDealerRun ?? "new"}`} search={s.value} reviewed={reviewed} model={model ? { n: model.n, errorPct: model.errorPct, trims: model.trims, coef: model.coef, features: model.features } : null} />;
}

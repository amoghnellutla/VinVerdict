"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { runSearchAction } from "@/app/actions/searches";
import { ExternalLink } from "@/components/ExternalLink";
import { readBuyerZip } from "@/lib/buyer-zip";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { FEE_SOURCE_TEXT, feeIsExact } from "@/lib/deal/fees";
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { mi, usd } from "@/lib/format";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { STATES, zipToState } from "@/lib/geo/zip";
import type { SavedSearch } from "@/lib/searches/match";
import { searchCsv } from "@/lib/searches/export";
import { sourceName, type Reviewed } from "@/lib/searches/review";

type Source = "all" | "dealer" | "private" | "facebook" | "craigslist";
type Sort = "value" | "otd" | "new";

const TONE = { stop: "text-bad", check: "text-warn", good: "text-good" } as const;
const MARK = { stop: "Serious", check: "Check", good: "Good" } as const;

/** The listing's facts as a paste for VinVerdict's own check (its words when they were read, else its card facts). */
function checkText(r: Reviewed): string {
  const c = r.car;
  return (
    c.adText ??
    [`${[c.year, c.make, c.model, c.hybrid ? "Hybrid" : null, c.trim].filter(Boolean).join(" ")}`, `$${r.price.toLocaleString("en-US")}`, c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "", c.vin ? `VIN ${c.vin}` : "", c.seller === "private" ? "Private seller" : c.dealer ? `Dealer: ${c.dealer}` : "", [c.city, c.state].filter(Boolean).join(", "), r.url]
      .filter(Boolean)
      .join("\n")
  );
}

export function SearchResults({ search, reviewed }: { search: SavedSearch; reviewed: Reviewed[] }) {
  const router = useRouter();
  const [zip, setZip] = useState<string | null>(search.zip);
  useEffect(() => {
    // The ZIP saved on this device when the search has none.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!search.zip) setZip(readBuyerZip()?.zip ?? null);
  }, [search.zip]);
  const state = zip ? zipToState(zip) : null;
  const home = zip ? zipPoint(zip) : null;

  // The dealers and private sellers refresh by themselves once a day when this page is opened.
  const [status, setStatus] = useState<string | null>(null);
  const [running, start] = useTransition();
  const ran = useRef(false);
  const run = (now: boolean) =>
    start(async () => {
      setStatus(now ? "Searching the whole US…" : null);
      const r = await runSearchAction(search.id, now);
      if (r.status === "error") setStatus(r.message);
      else if (r.status === "done") {
        setStatus(
          `Searched the whole US: ${r.found.toLocaleString("en-US")} dealer listings for these years (any price) and ${r.privateFound.toLocaleString("en-US")} private sellers. Of the cheapest ${r.checked}, ${r.seen} fit all your filters (${r.added} new). ${r.left ?? ""} ${r.notes.join(" ")}`.trim(),
        );
        router.refresh();
      } else if (now) setStatus(null);
    });
  useEffect(() => {
    if (ran.current || !search.active) return;
    ran.current = true;
    run(false);
  }); // runs once, on the first render

  const [source, setSource] = useState<Source>("all");
  const [sort, setSort] = useState<Sort>("value");
  const [hideStops, setHideStops] = useState(false);
  const otd = (r: Reviewed) =>
    state && r.car.year
      ? Math.round(outTheDoor({ state, price: r.price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total)
      : null;
  const away = (r: Reviewed) => (home && r.car.lat != null && r.car.lng != null ? milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) : null);
  const isNew = (r: Reviewed) => r.isNew;

  const shown = reviewed
    .filter((r) => source === "all" || (source === "dealer" ? r.car.seller === "dealer" && !/facebook|craigslist/.test(r.source) : source === "private" ? r.car.seller === "private" : r.source === source))
    .filter((r) => !hideStops || !r.stop);
  const list = sort === "value" ? shown : [...shown].sort((a, b) => (sort === "otd" ? (otd(a) ?? a.cost) - (otd(b) ?? b.cost) : Date.parse(b.firstSeen) - Date.parse(a.firstSeen)));
  // Everything shown, as a spreadsheet (Excel / Google Sheets): one row per car, clickable links.
  const download = (rows: Reviewed[]) => {
    const csv = searchCsv(rows.map((r) => ({ ...r, otd: otd(r), distance: away(r) })), window.location.origin);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `vinverdict-${search.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "search"}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5_000);
  };
  const counts = { all: reviewed.length, stops: reviewed.filter((r) => r.stop).length, fresh: reviewed.filter(isNew).length, fb: reviewed.filter((r) => r.source === "facebook").length, cl: reviewed.filter((r) => r.source === "craigslist").length };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold">{search.name}</h2>
        <p className="text-muted">
          {search.minYear}–{search.maxYear} {search.make} {search.model}{search.hybrid ? " Hybrid" : ""} anywhere in the US
          {search.maxPrice ? `, up to ${usd(search.maxPrice)}` : ""}{search.maxMiles ? `, up to ${mi(search.maxMiles)}` : ""}
          {search.maxPerYear ? `, ${search.maxPerYear.toLocaleString("en-US")} miles a year or less` : ""}
          {search.seller !== "all" ? `, ${search.seller === "dealer" ? "dealers" : "private sellers"} only` : ""}{search.cleanTitle ? ", clean title stated" : ""}.{" "}
          <Link href="/searches" className="link">All searches</Link>
        </p>
        <p className="nums mt-2">
          <strong>{counts.all}</strong> found in the last 3 weeks{counts.fresh ? `, ${counts.fresh} new` : ""}{counts.fb || counts.cl ? ` (${counts.fb} Facebook, ${counts.cl} Craigslist)` : ""}
          {counts.stops ? `; ${counts.stops} with a serious warning, listed last` : ""}.
          {state ? ` Out the door is for ${STATES[state]}${zip ? ` (ZIP ${zip})` : ""}.` : " Add your ZIP to the search (or the price check) for out-the-door prices and distances."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary" disabled={running} onClick={() => run(true)}>{running ? "Searching…" : "Search dealers and private sellers now"}</button>
          <button type="button" className="btn btn-primary" disabled={!list.length} onClick={() => download(list)}>Download spreadsheet ({list.length} cars)</button>
          <span className="text-sm text-muted">Facebook and Craigslist come from your PC collector (Auto search page).</span>
        </div>
        {status && <p role="status" className="mt-2 text-sm">{status}</p>}
      </div>

      <div className="flex flex-wrap items-end gap-4 text-[0.95rem]">
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted">Where from</span>
          <select className="field py-1" value={source} onChange={(e) => setSource(e.target.value as Source)}>
            <option value="all">Everywhere</option>
            <option value="dealer">Dealers</option>
            <option value="private">Private sellers</option>
            <option value="facebook">Facebook Marketplace</option>
            <option value="craigslist">Craigslist</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted">Order</span>
          <select className="field py-1" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="value">Best value for its year and miles</option>
            <option value="otd">Lowest out the door</option>
            <option value="new">Newest found</option>
          </select>
        </label>
        <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={hideStops} onChange={(e) => setHideStops(e.target.checked)} />Hide cars with a serious warning</label>
      </div>

      {list.length === 0 ? (
        <p className="text-muted">{reviewed.length ? "Nothing matches these choices." : running ? "Searching…" : "Nothing found yet. The first search runs when this page opens; Facebook and Craigslist arrive when your PC collector runs."}</p>
      ) : (
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((r) => {
            const c = r.car;
            const total = otd(r);
            const d = away(r);
            return (
              <li key={r.id} className={`card flex flex-col overflow-hidden p-0 ${r.stop ? "border-bad" : ""}`}>
                <Photo src={c.photo ?? null} alt={[c.year, c.make, c.model].filter(Boolean).join(" ")} />
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <p className="text-sm text-muted">
                    {sourceName(r)}{c.dealer && !/facebook|craigslist/.test(r.source) && c.seller !== "private" ? ` · ${c.dealer}` : ""}
                    {isNew(r) ? <span className="tag ml-2 bg-good-soft text-good">New</span> : null}
                  </p>
                  <p className="font-semibold [overflow-wrap:anywhere]">{[c.year, c.make, c.model, c.hybrid ? "Hybrid" : null, c.trim].filter(Boolean).join(" ")}</p>
                  <p className="nums">
                    <strong className="text-lg">{usd(total ?? r.cost)}</strong>
                    <span className="text-sm text-muted"> {total ? "out the door" : "price + fee"}{c.fee?.amount == null && c.seller !== "private" ? " + dealer fee" : ""}</span>
                  </p>
                  <p className="nums text-sm text-muted">
                    {usd(r.price)}{c.fee?.amount ? ` + ${usd(c.fee.amount)} fee${!feeIsExact(c.fee) ? " (max)" : ""}` : ""}
                    {c.fee ? <span title={FEE_SOURCE_TEXT[c.fee.source]}> ⓘ</span> : null} · {c.miles != null ? mi(c.miles) : "miles not shown"}
                    {r.perYear != null ? <span className={r.perYear > HEAVY_USE_PER_YEAR ? "text-warn" : ""}> ({r.perYear.toLocaleString("en-US")}/yr)</span> : null}
                  </p>
                  <p className="text-sm text-muted">
                    {[c.city, c.state].filter(Boolean).join(", ") || "Place not shown"}{d != null ? ` (${aboutMiles(d)})` : ""}
                    {c.daysListed != null ? ` · listed ${c.daysListed} days` : ""}
                  </p>
                  {r.below != null && r.below > 0 && !r.stop && <p className="nums text-sm font-semibold text-good">About {usd(r.below)} under typical for its year and miles</p>}
                  {r.flags.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-sm">
                      {r.flags.map((f) => (
                        <li key={f.text} className={TONE[f.level]}>
                          <span className="font-semibold">{MARK[f.level]}:</span> {f.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-auto flex flex-wrap gap-x-3 pt-2 text-sm">
                    <ExternalLink href={r.url} className="link font-semibold">Open the listing</ExternalLink>
                    <a href={`/#check=${encodeURIComponent(checkText(r))}`} className="link">Check this car</a>
                    {r.alsoOn.map((a) => (
                      <ExternalLink key={a.url} href={a.url} className="link">Also on {a.source}</ExternalLink>
                    ))}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <p className="text-sm text-muted">
        &quot;Typical&quot; is the middle price of what this search found, moved for each car&apos;s year and miles with slopes measured on the same cars: a guide, not an appraisal.
        A VIN is decoded free by NHTSA. Before paying anything: see the car, the title and the seller&apos;s ID in person, and check it in VinVerdict.
      </p>
    </div>
  );
}

function Photo({ src, alt }: { src: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) return <div className="flex aspect-[4/3] w-full items-center justify-center bg-surface-muted text-sm text-muted">{src ? "Photo on the listing" : "No photo"}</div>;
  // A dealer's own photo, shown as-is (no referrer sent).
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} className="aspect-[4/3] w-full bg-surface-muted object-cover" />;
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { runSearchAction } from "@/app/actions/searches";
import { isProfileSearch } from "@/lib/profile/policy";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { readBuyerZip } from "@/lib/buyer-zip";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { FEE_SOURCE_TEXT, feeIsExact } from "@/lib/deal/fees";
import { carName } from "@/lib/deal/market";
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { mi, usd } from "@/lib/format";
import { aboutMiles, milesBetween, zipPoint } from "@/lib/geo/distance";
import { STATES, zipToState } from "@/lib/geo/zip";
import type { SavedSearch } from "@/lib/searches/match";
import { NICB_VINCHECK, vinSearchLink, yearRecordText } from "@/lib/searches/export";
import { checkShown, flagsShown, type Standing } from "@/lib/searches/standing";
import { standingWorkbook } from "@/lib/searches/standing-workbook";
import { writeXlsx } from "@/lib/xlsx";
import { cleanTitleFrom, counterOffer, PAGE_WORDS_FLAG, SEARCH_TIER_TEXT, sellerMessage, sourceName, titleSearched, type Reviewed } from "@/lib/searches/review";
import { CopyButton } from "@/components/CopyButton";
import { HELD_HREF } from "./BestBoard";
import { NewSearchForm } from "./SearchControls";
import { TrackBox } from "./TrackBox";
import { Auctions, type AuctionsInfo } from "./Auctions";
import { batteryFor, batteryText } from "@/lib/deal/battery";
import { moreFor } from "@/lib/searches/more";
import { REF } from "@/lib/sources";
import { listingFill, placeSold, type DeepOption } from "@/lib/searches/car-options";
import { checkText } from "@/lib/searches/check-text";
import { ResearchPanel } from "@/components/research/ResearchPanel";
import { listingFacts } from "@/lib/ai/research-facts";
import { ValueChart } from "./ValueChart";
import { YearsCard } from "./YearsCard";
import { nextVisit, sinceLast } from "@/lib/searches/since";
import { yearWarnings, type YearRow } from "@/lib/searches/years";
import { TRACK_TEXT, type Track } from "@/lib/searches/match";

type Source = "all" | "dealer" | "private" | "facebook" | "craigslist";
type Sort = "value" | "otd" | "new" | "drop";

const TONE = { stop: "text-bad", check: "text-warn", good: "text-good", note: "text-muted" } as const;
const MARK = { stop: "Serious", check: "Check", good: "Good", note: "Noted" } as const;

const NOT_CHECKED: Standing = { best: false, rank: null, status: "Not checked", reason: "Best so far hasn't checked this listing yet", title: null, accident: null, next: null };

type ModelInfo = { n: number; left: number; errorPct: number; trims: string[]; coef: number[]; features: string[] } | null;

/**
 * One search's results, every car it found. Only a car on Best so far (`standing`, the board's own decision) gets a deal
 * label, a saving, green or a place in Top picks; any other shows its status and the first thing that holds it (the
 * owner, 2026-12-26). `standing` is required, and a car without one counts as not checked.
 */
export function SearchResults({ search, reviewed, standing, model = null, years = [], canResearch = false, auctions = null, researchOffFor = null, deepLinks = {} }: { search: SavedSearch; reviewed: Reviewed[]; /** Each row's standing, by its id. */ standing: Record<number, Standing>; model?: ModelInfo; years?: YearRow[]; canResearch?: boolean; auctions?: AuctionsInfo; researchOffFor?: string | null; /** Each deep-checked car's results, by its row. */ deepLinks?: Record<number, DeepOption> }) {
  const options = (r: Reviewed, more?: ReactNode) => <CarOptions car={carName(r.car) || "this car"} url={r.url} place={placeSold(r.car)} fill={listingFill(r)} deep={deepLinks[r.id] ?? null} gone={!!r.gone}>{more}</CarOptions>;
  const standingOf = (r: Reviewed) => standing[r.id] ?? NOT_CHECKED;
  const isBest = (r: Reviewed) => standingOf(r).best;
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
      // A dropped connection shouldn't take the results down with it: say so and keep what's shown.
      const r = await runSearchAction(search.id, now).catch(() => ({ status: "error" as const, message: "Couldn't reach VinVerdict to search just now (check your connection). The cars below are from the last search." }));
      if (r.status === "error") setStatus(r.message);
      else if (r.status === "done") {
        setStatus(
          `Searched the whole US: ${r.found.toLocaleString("en-US")} dealer listings for these years (any price) and ${r.privateFound.toLocaleString("en-US")} private sellers. Of the cheapest ${r.checked}, ${r.seen} fit all your filters (${r.added} new). ${r.left ?? ""} ${r.notes.join(" ")}`.trim(),
        );
        router.refresh();
      } else if (now) setStatus(null);
    });
  useEffect(() => {
    // The nationwide search has no dealer search to refresh: the PC reads the sites for it.
    if (ran.current || !search.active || isProfileSearch(search)) return;
    ran.current = true;
    run(false);
  }); // runs once, on the first render

  const [source, setSource] = useState<Source>("all");
  const [sort, setSort] = useState<Sort>("value");
  const [hideStops, setHideStops] = useState(false);
  const [hideOutside, setHideOutside] = useState(false);
  const [hideGone, setHideGone] = useState(false);
  const [bestOnly, setBestOnly] = useState(false);
  // Amogh, 2026-12-07: "in the listing VIN should be present". On by default; a car without a VIN can't be checked.
  const [vinOnly, setVinOnly] = useState(true);
  const [maxAway, setMaxAway] = useState<number | null>(null);
  const [maxOtd, setMaxOtd] = useState("");
  // The negotiation tracker, as saved (updated here when a car's tracker is saved).
  const [tracks, setTracks] = useState<Record<number, Track | null>>(() => Object.fromEntries(reviewed.map((r) => [r.id, r.track])));
  // Starred cars, kept on this device for this search.
  // The previous visit to this search, on this device ("since your last look"); a reload within 30 minutes keeps it.
  const [lastLook, setLastLook] = useState<string | null>(null);
  useEffect(() => {
    const key = `vv-visit:${search.id}`;
    try {
      const v = nextVisit(JSON.parse(localStorage.getItem(key) ?? "null"));
      localStorage.setItem(key, JSON.stringify(v));
      setLastLook(v.previous); // eslint-disable-line react-hooks/set-state-in-effect
    } catch {}
  }, [search.id]);
  const starKey = `vv-stars:${search.id}`;
  const [stars, setStars] = useState<string[]>([]);
  const [starredOnly, setStarredOnly] = useState(false);
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(starKey) ?? "[]");
      // Reading this device's own list: an outside source, read once.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (Array.isArray(raw)) setStars(raw.filter((x) => typeof x === "string").slice(0, 200));
    } catch {}
  }, [starKey]);
  const toggleStar = (url: string) =>
    setStars((cur) => {
      const next = cur.includes(url) ? cur.filter((u) => u !== url) : [...cur, url];
      try {
        localStorage.setItem(starKey, JSON.stringify(next));
      } catch {}
      return next;
    });
  const otd = (r: Reviewed) =>
    state && r.car.year
      ? Math.round(outTheDoor({ state, price: r.price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total)
      : null;
  const away = (r: Reviewed) => (home && r.car.lat != null && r.car.lng != null ? milesBetween(home, { lat: r.car.lat, lng: r.car.lng }) : null);
  const isNew = (r: Reviewed) => r.isNew;
  // Out the door for this car at another price (its own fee, tax and state fees): for the offer in the message.
  const otdAt = (r: Reviewed) => (price: number) =>
    state && r.car.year ? Math.round(outTheDoor({ state, price, docFee: r.car.fee?.amount ?? 0, seller: r.car.seller === "private" ? "private" : "dealer", modelYear: r.car.year, inspection: 0, nj: { weightClass: "light", financed: false } }).total) : null;
  const otdCap = Number(maxOtd.replace(/[$,\s]/g, "")) || null;

  const shown = reviewed
    .filter((r) => source === "all" || (source === "dealer" ? r.car.seller === "dealer" && !/facebook|craigslist/.test(r.source) : source === "private" ? r.car.seller === "private" : r.source === source))
    .filter((r) => !vinOnly || !!(r.vin ?? r.car.vin))
    .filter((r) => !hideStops || !r.stop)
    .filter((r) => !hideOutside || !r.car.miss)
    .filter((r) => !hideGone || !r.maybeSold)
    .filter((r) => !bestOnly || isBest(r))
    .filter((r) => maxAway == null || (away(r) ?? Infinity) <= maxAway)
    .filter((r) => otdCap == null || (otd(r) ?? r.cost) <= otdCap)
    .filter((r) => !starredOnly || stars.includes(r.url));
  const list =
    sort === "value"
      ? shown
      : [...shown].sort((a, b) => (sort === "otd" ? (otd(a) ?? a.cost) - (otd(b) ?? b.cost) : sort === "drop" ? (b.drop ?? 0) - (a.drop ?? 0) : Date.parse(b.firstSeen) - Date.parse(a.firstSeen)));
  const starred = reviewed.filter((r) => stars.includes(r.url));
  const modelOn = !!model && model.errorPct <= 15 && model.n >= 40;
  // A flagged model year (a park-it recall, or by far the most complaints), shown on its cars and in Top picks.
  const yearWarn = yearWarnings(years);
  const working = reviewed.filter((r) => tracks[r.id]?.status);
  // Everything shown, as a spreadsheet (Excel / Google Sheets): one row per car, clickable links.
  const download = (rows: Reviewed[]) => {
    const byYear = new Map(years.map((y) => [y.year, y]));
    const exportRows = rows.map((r) => ({ ...r, track: tracks[r.id] ?? r.track, otd: otd(r), distance: away(r), message: sellerMessage(r, reviewed, otdAt(r)), yearRecord: r.car.year != null ? yearRecordText(byYear.get(r.car.year)) : "", yearWarning: r.car.year != null ? yearWarn.get(r.car.year) : undefined }));
    // An Excel workbook: the cars on Best so far, then dealers and private sellers on their own tabs.
    const file = writeXlsx(standingWorkbook({ standing: Object.fromEntries(rows.map((r) => [r.id, standingOf(r)])), searchName: search.name, rows: exportRows, site: window.location.origin, state: state ? STATES[state] ?? state : null, when: new Date() }));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([file as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    a.download = `vinverdict-${search.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "search"}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5_000);
  };
  const noVinCount = reviewed.length - reviewed.filter((r) => !!(r.vin ?? r.car.vin)).length;
  const more = moreFor(reviewed);
  // This search's cars on Best so far, in its order.
  const picks = reviewed.filter(isBest).sort((a, b) => standingOf(a).rank! - standingOf(b).rank!);
  // What VinVerdict did for this search, said plainly (the work behind the labels).
  const vinOf = (r: Reviewed) => r.vin ?? r.car.vin;
  const work = {
    withVin: reviewed.filter((r) => vinOf(r)).length,
    searched: reviewed.filter((r) => vinOf(r) && titleSearched(r)).length,
    caught: reviewed.filter((r) => r.research?.verdict === "problem").length,
    waiting: reviewed.filter((r) => vinOf(r) && !r.stop && !titleSearched(r)).length,
    noVin: reviewed.filter((r) => !vinOf(r)).length,
    pages: reviewed.filter((r) => r.flags.some((f) => f.text.startsWith(PAGE_WORDS_FLAG))).length,
    reports: reviewed.filter((r) => r.dealerReport).length,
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
        <details className="mt-2">
          <summary className="cursor-pointer text-muted hover:text-foreground">Change this search</summary>
          <div className="mt-2"><NewSearchForm initial={search} /></div>
        </details>
        <p className="nums mt-2">
          <strong>{counts.all}</strong> found in the last 3 weeks{counts.fresh ? `, ${counts.fresh} new` : ""}{counts.fb || counts.cl ? ` (${counts.fb} Facebook, ${counts.cl} Craigslist)` : ""}
          {counts.stops ? `; ${counts.stops} with a serious warning, listed last` : ""}.
          {state ? ` Out the door is for ${STATES[state]}${zip ? ` (ZIP ${zip})` : ""}.` : " Add your ZIP to the search (or the price check) for out-the-door prices and distances."}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary" disabled={running} onClick={() => run(true)}>{running ? "Searching…" : "Search dealers and private sellers now"}</button>
          <button type="button" className="btn btn-primary" disabled={!list.length} onClick={() => download(list)}>Download Excel workbook ({list.length} cars)</button>
          <span className="text-sm text-muted">Facebook and Craigslist come from your PC collector (Auto search page).</span>
        </div>
        {status && <p role="status" className="mt-2 text-sm">{status}</p>}
        <ModelNote model={model} make={search.make} name={`${search.model}${search.hybrid ? " Hybrid" : ""}`} />
      </div>

      {(canResearch || work.reports > 0 || work.pages > 0) && (
        <div className="card text-sm">
          <h3 className="font-semibold">What VinVerdict checked</h3>
          <ul className="mt-1 space-y-0.5">
            {canResearch && (
              <li>
                <strong>{work.searched}</strong> of {work.withVin} VINs searched online for auction, salvage and damage records
                {work.caught ? <>: <strong className="text-bad">{work.caught} had one</strong> and {work.caught === 1 ? "is" : "are"} marked with a serious warning</> : ". No record turned up, which isn't proof: a search can miss one"}.
              </li>
            )}
            {work.pages > 0 && <li><strong className="text-bad">{work.pages}</strong> dealer page{work.pages === 1 ? "" : "s"} say something about the title, quoted on the car{work.pages === 1 ? "" : "s"}.</li>}
            {work.reports > 0 && <li><strong>{work.reports}</strong> free Carfax or AutoCheck report{work.reports === 1 ? "" : "s"} found on the dealers&apos; own pages, linked on each car.</li>}
            {canResearch && work.waiting > 0 && <li className="text-warn">{work.waiting} with a VIN not searched yet: VinVerdict searches up to 10 each visit, the lowest priced for their year and miles first; until then they read &ldquo;Title not checked yet&rdquo;.</li>}
            {work.noVin > 0 && <li className="text-muted">{work.noVin} without a VIN in the listing (mostly the big sites): their title can&apos;t be checked until the seller gives the VIN.</li>}
          </ul>
        </div>
      )}

      {researchOffFor && (
        <div className="card border-warn">
          <p className="font-semibold text-warn">Web research of each VIN is off for this login, so these cars&apos; titles aren&apos;t checked online.</p>
          <p className="mt-1 text-sm">
            To turn it on, this login&apos;s ID must be in RESEARCH_USER_IDS (Vercel, then redeploy): <code className="font-mono [overflow-wrap:anywhere]">{researchOffFor}</code>{" "}
            <CopyButton text={researchOffFor} label="Copy the ID" className="link" />
          </p>
        </div>
      )}

      {lastLook && <SinceLastLook reviewed={reviewed} since={lastLook} otd={otd} options={options} isBest={isBest} />}

      {more.length > 0 && (
        <div className="card">
          <h3 className="font-semibold">Just outside this search</h3>
          <p className="text-sm text-muted">Cars with a VIN that miss one of your limits by a little. Best so far leaves them out for that; change the search (above) to have them checked against new limits.</p>
          <ul className="mt-2 space-y-2 text-sm">
            {more.map((g) => {
              const reach =
                g.miss === "price"
                  ? `Up to ${usd(g.reach ?? 0)}${search.maxPrice ? ` instead of ${usd(search.maxPrice)}` : ""}`
                  : g.miss === "perYear"
                    ? `Up to ${(g.reach ?? 0).toLocaleString("en-US")} miles a year${search.maxPerYear ? ` instead of ${search.maxPerYear.toLocaleString("en-US")}` : ""}`
                    : `Up to ${mi(g.reach ?? 0)}${search.maxMiles ? ` instead of ${mi(search.maxMiles)}` : ""}`;
              return (
                <li key={g.miss} className="nums">
                  <strong>{reach}</strong>: {g.cars.length} more car{g.cars.length === 1 ? "" : "s"}, in the list below.
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {picks.length > 0 ? (
        <div className="card">
          <h3 className="font-semibold">Top picks</h3>
          <p className="text-sm text-muted">
            {picks.length === 1 ? "The one car here that is" : `The ${picks.length} cars here that are`} on <Link href="/searches" className="link">Best so far</Link>: every check a pick needs is in.
          </p>
          <ol className="mt-2 space-y-1.5">
            {picks.map((r) => (
              <li key={r.id} className="nums">
                {r.tier ? <span className="tag mr-2 bg-good-soft text-good">{SEARCH_TIER_TEXT[r.tier]}</span> : null}
                <strong>{usd(otd(r) ?? r.cost)}</strong> {otd(r) ? "out the door" : ""}: {carName(r.car, { make: false })}, {r.car.miles != null ? mi(r.car.miles) : "miles not shown"}
                {r.perYear != null ? ` (${r.perYear.toLocaleString("en-US")} a year${r.perYear > HEAVY_USE_PER_YEAR ? ": heavy use" : ""})` : ""}
                {r.below != null && r.below > 0 ? `, about ${usd(r.below)} under typical` : ""}, {[r.car.city, r.car.state].filter(Boolean).join(", ") || sourceName(r)}
                {away(r) != null ? ` (${aboutMiles(away(r)!)})` : ""}
                <span className="block text-sm text-good">{[standingOf(r).accident, standingOf(r).title].filter(Boolean).join(". ")}.</span>
                {r.car.year != null && yearWarn.has(r.car.year) ? <span className="block text-sm text-warn">{yearWarn.get(r.car.year)}</span> : null}
                {options(r)}
              </li>
            ))}
          </ol>
        </div>
      ) : reviewed.length > 0 ? (
        <p className="max-w-[68ch]">
          None of these cars is on Best so far. Each one below says what holds it; <Link href={HELD_HREF} className="link">Why cars were held</Link> has the full list.
        </p>
      ) : null}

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
            <option value="value">Price against typical, lowest first</option>
            <option value="otd">Lowest out the door</option>
            <option value="new">Newest found</option>
            <option value="drop">Biggest price drop</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted">Distance from you</span>
          <select className="field py-1" value={maxAway ?? ""} disabled={!home} onChange={(e) => setMaxAway(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Nationwide</option>
            {[500, 250, 100, 50].map((n) => <option key={n} value={n}>{`Within ${n} miles`}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted">Out the door at most</span>
          <input className="field w-32 py-1" inputMode="numeric" placeholder="$18,000" value={maxOtd} onChange={(e) => setMaxOtd(e.target.value)} />
        </label>
        <div className="flex flex-col gap-1 text-[0.95rem]">
          <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={starredOnly} onChange={(e) => setStarredOnly(e.target.checked)} />Starred only ({stars.length})</label>
          <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={vinOnly} onChange={(e) => setVinOnly(e.target.checked)} />Only cars with a VIN in the listing{vinOnly && noVinCount ? ` (${noVinCount} without one hidden)` : ""}</label>
          <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={bestOnly} onChange={(e) => setBestOnly(e.target.checked)} />Only cars on Best so far</label>
          <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={hideStops} onChange={(e) => setHideStops(e.target.checked)} />Hide cars with a serious warning</label>
          <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={hideOutside} onChange={(e) => setHideOutside(e.target.checked)} />Hide cars just outside my search</label>
          <label className="cursor-pointer"><input type="checkbox" className="mr-2" checked={hideGone} onChange={(e) => setHideGone(e.target.checked)} />Hide cars that may have sold</label>
        </div>
      </div>

      {working.length > 0 && (
        <div className="card">
          <h3 className="font-semibold">Cars you&apos;re working on</h3>
          <ul className="mt-2 divide-y divide-border">
            {working.map((r) => {
              const t = tracks[r.id]!;
              const mine = otd(r);
              return (
                <li key={r.id} className="nums py-2">
                  <span className="tag mr-2 bg-surface-muted">{TRACK_TEXT[t.status!]}</span>
                  {carName(r.car, { make: false })}, {r.car.miles != null ? mi(r.car.miles) : "miles not shown"}, {[r.car.city, r.car.state].filter(Boolean).join(", ") || sourceName(r)}:{" "}
                  listed {usd(r.price)}{mine ? ` (${usd(mine)} out the door)` : ""}
                  {t.quote ? <>; their quote <strong>{usd(t.quote)}</strong>{mine && t.quote > mine ? <span className="text-warn"> ({usd(t.quote - mine)} over the listing&apos;s out the door: ask what was added)</span> : null}</> : null}
                  {t.note ? <span className="block text-sm text-muted">{t.note}</span> : null}
                  {options(r, r.car.seller !== "private" && (t.status === "offer" || t.status === "test-drive" || t.status === "replied") ? (
                    <a href={`/#check=${encodeURIComponent(checkText(r))}&go=dealer-numbers`} className="link">
                      Got their buyer&apos;s order? Check it line by line against this ad
                    </a>
                  ) : null)}
                  {(() => {
                    const c = t.quote && r.car.seller !== "private" ? counterOffer(r, reviewed, t.quote, otdAt(r)) : null;
                    if (!c) return null;
                    return (
                      <details className="mt-1 text-sm">
                        <summary className="cursor-pointer font-semibold">Counter at {usd(c.target)} out the door{c.feeKnown ? "" : " plus a documented doc fee"} ({c.basis === "comparable" ? "backed by a cheaper comparable car" : "the advertised price with nothing added"})</summary>
                        <p className="mt-1 whitespace-pre-line">{c.message}</p>
                        <CopyButton text={c.message} label="Copy the counter" />
                      </details>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {starred.length >= 2 && (
        <details className="card" open={starredOnly}>
          <summary className="cursor-pointer font-semibold">Compare your {starred.length} starred cars</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="nums w-full text-left text-sm">
              <thead>
                <tr className="text-muted"><th className="py-1 pr-2">Car</th><th className="pr-2">Status</th><th className="pr-2">Out the door</th><th className="pr-2">Miles</th><th className="pr-2">A year</th><th className="pr-2">Where</th><th className="pr-2">Listed</th><th className="pr-2">Warnings</th><th></th></tr>
              </thead>
              <tbody>
                {[...starred].sort((a, b) => (otd(a) ?? a.cost) - (otd(b) ?? b.cost)).map((r) => (
                  <tr key={r.id} className="border-t border-border align-top">
                    <td className="py-1.5 pr-2">{carName(r.car, { make: false })}<span className="block text-muted">{sourceName(r)}</span></td>
                    <td className="pr-2">{isBest(r) && r.tier ? SEARCH_TIER_TEXT[r.tier] : `${standingOf(r).status}: ${standingOf(r).reason}`}</td>
                    <td className="pr-2">{usd(otd(r) ?? r.cost)}{r.drop ? <span className={`block ${isBest(r) ? "text-good" : "text-muted"}`}>down {usd(r.drop)}</span> : null}</td>
                    <td className="pr-2">{r.car.miles != null ? r.car.miles.toLocaleString("en-US") : "?"}</td>
                    <td className={`pr-2 ${r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR ? "text-warn" : ""}`}>{r.perYear != null ? r.perYear.toLocaleString("en-US") : "?"}</td>
                    <td className="pr-2">{[r.car.city, r.car.state].filter(Boolean).join(", ")}{away(r) != null ? ` (${aboutMiles(away(r)!)})` : ""}</td>
                    <td className="pr-2">{r.car.daysListed != null ? `${r.car.daysListed} days` : ""}{r.gone ? <span className="block text-warn">taken down</span> : r.maybeSold ? <span className="block text-warn">may have sold</span> : null}</td>
                    <td className="pr-2">{r.flags.filter((f) => f.level === "stop").length ? <span className="text-bad">{r.flags.filter((f) => f.level === "stop").length} serious</span> : ""} {r.flags.filter((f) => f.level === "check").length ? `${r.flags.filter((f) => f.level === "check").length} to check` : ""}</td>
                    <td className="min-w-40">{options(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <ValueChart cars={list} isBest={isBest} />
      <Auctions info={auctions} reviewed={reviewed} home={home} state={state} otd={otd} options={options} heldBy={(r) => (isBest(r) ? null : standingOf(r).reason)} />

      <YearsCard rows={years} name={`${search.model}${search.hybrid ? " Hybrid" : ""}`} />

      {list.length === 0 ? (
        <p className="text-muted">{reviewed.length ? "Nothing matches these choices." : running ? "Searching…" : "Nothing found yet. The first search runs when this page opens; Facebook and Craigslist arrive when your PC collector runs."}</p>
      ) : (
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((r) => {
            const c = r.car;
            const total = otd(r);
            const d = away(r);
            const s = standingOf(r);
            const check = checkShown(r, s);
            const flags = flagsShown(r, s);
            const onRecord = cleanTitleFrom(r) === "you" || cleanTitleFrom(r) === "carfax";
            return (
              <li key={r.id} className={`card flex flex-col overflow-hidden p-0 ${r.stop ? "border-bad" : ""}`}>
                <Photo src={c.photo ?? null} alt={[c.year, c.make, c.model].filter(Boolean).join(" ")} />
                <div className="flex flex-1 flex-col gap-1 p-3">
                  <p className="text-sm text-muted">
                    {sourceName(r)}{c.dealer && !/facebook|craigslist/.test(r.source) && c.seller !== "private" ? ` · ${c.dealer}` : ""}
                    <button type="button" aria-pressed={stars.includes(r.url)} aria-label={stars.includes(r.url) ? "Unstar this car" : "Star this car"} onClick={() => toggleStar(r.url)} className={`-my-1.5 mr-1 inline-grid size-8 place-items-center rounded-md align-middle ${stars.includes(r.url) ? "text-warn" : "text-muted hover:text-foreground"}`}>
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={stars.includes(r.url) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round">
                        <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
                      </svg>
                    </button>
                    {isNew(r) ? <span className="tag ml-2 bg-accent-soft text-accent">New</span> : null}
                    {s.best && r.tier ? <span className="tag ml-2 bg-good-soft text-good">{SEARCH_TIER_TEXT[r.tier]}</span> : null}
                    {r.titleRisk ? <span className="tag ml-2 bg-warn-soft text-warn">Check title first</span> : null}
                    {!s.best && !r.titleRisk && !r.stop && !onRecord && !titleSearched(r) ? <span className="tag ml-2 bg-warn-soft text-warn">{r.vin ?? c.vin ? "Title not checked yet" : "No VIN: title can't be checked"}</span> : null}
                    {check && (s.best || check.level === "stop") ? <span title={check.text} className={`tag ml-2 ${check.level === "ok" ? "bg-good-soft text-good" : check.level === "ask" ? "bg-warn-soft text-warn" : "bg-bad-soft text-bad"}`}>{check.level === "ok" ? "✓ VIN matches" : check.level === "ask" ? "VIN not checked yet" : "Serious"}</span> : null}
                  </p>
                  <p className="font-semibold [overflow-wrap:anywhere]">{carName(c)}</p>
                  {!s.best && (
                    <p className="text-sm [overflow-wrap:anywhere]">
                      <span className="font-semibold">{s.status}:</span> {s.reason.replace(/\.$/, "")}. <Link href={HELD_HREF} prefetch={false} className="link">Why cars were held</Link>
                    </p>
                  )}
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
                  {s.best && r.below != null && r.below > 0 && <p className="nums text-sm font-semibold text-good">About {usd(r.below)} under typical for its year, miles{modelOn ? ", trim and region" : ""}</p>}
                  {r.car.year != null && yearWarn.has(r.car.year) && <p className="text-sm text-warn">{yearWarn.get(r.car.year)}</p>}
                  {(() => {
                    const b = batteryFor(c, search.hybrid);
                    return b ? <p className={`text-sm ${b.over && !(b.longerLeft && !b.longerLeft.over) ? "text-warn" : "text-muted"}`}>{batteryText(b)} <ExternalLink href={REF[b.term.source].href} className="link">source</ExternalLink></p> : null;
                  })()}
                  {check && <p className={`text-sm ${check.level === "ok" ? "text-good" : check.level === "ask" ? "text-warn" : "text-bad"}`}>{check.text}</p>}
                  {flags.length > 0 && (
                    <ul className="mt-1 space-y-0.5 text-sm">
                      {flags.map((f) => (
                        <li key={f.text} className={TONE[f.level]}>
                          <span className="font-semibold">{MARK[f.level]}:</span> {f.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-auto pt-1">{options(r)}</div>
                  <p className="flex flex-wrap gap-x-3 text-sm">
                    {r.dealerReport && <ExternalLink href={r.dealerReport.url} className="link font-semibold">Free {r.dealerReport.label} from the dealer</ExternalLink>}
                    <a href={`/#check=${encodeURIComponent(checkText(r))}`} className="link">Check this car</a>
                    {vinSearchLink(r.vin ?? c.vin) && (
                      <>
                        <ExternalLink href={NICB_VINCHECK} className="link">NICB VINCheck</ExternalLink>
                        <ExternalLink href={vinSearchLink(r.vin ?? c.vin)!} className="link">Search the VIN</ExternalLink>
                      </>
                    )}
                    {r.alsoOn.map((a) => (
                      <ExternalLink key={a.url} href={a.url} className="link">Also on {a.source}</ExternalLink>
                    ))}
                  </p>
                  {canResearch && (r.vin ?? c.vin) && <ResearchPanel vin={(r.vin ?? c.vin)!} note={r.research} listing={listingFacts(r)} compact />}
                  <TrackBox id={r.id} vin={r.vin ?? c.vin} track={tracks[r.id] ?? null} onSaved={(t) => setTracks((x) => ({ ...x, [r.id]: t }))} />
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted hover:text-foreground">Message to the {r.car.seller === "private" ? "seller" : "dealer"}</summary>
                    <pre className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{sellerMessage(r, reviewed, otdAt(r))}</pre>
                    <CopyButton text={sellerMessage(r, reviewed, otdAt(r))} label="Copy" className="btn btn-secondary mt-1 py-1 text-sm" />
                  </details>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      <p className="text-sm text-muted">
        {modelOn
          ? <>&quot;Typical&quot; is what the price model (above) expects for each car from its age, miles, trim, region and seller, learned from every listing your searches found: a guide, not an appraisal.</>
          : <>&quot;Typical&quot; is the middle price of what this search found, moved for each car&apos;s year and miles with slopes measured on the same cars: a guide, not an appraisal.</>}
        A VIN is decoded free by NHTSA. Before paying anything: see the car, the title and the seller&apos;s ID in person, and check it in VinVerdict.
      </p>
    </div>
  );
}

function Photo({ src, alt }: { src: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  // A photo that failed before the page came alive (server-rendered) never fires onError: check once on mount.
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && el.naturalWidth === 0) setBroken(true);
  }, []);
  if (!src || broken) return <div className="flex aspect-[4/3] w-full items-center justify-center bg-surface-muted text-sm text-muted">{src ? "Photo on the listing" : "No photo"}</div>;
  // A dealer's own photo, shown as-is (no referrer sent).
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={img} src={src} alt={alt} referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} className="aspect-[4/3] w-full bg-surface-muted object-cover" />;
}

/** What the price model learned, in words, and how accurate it is on listings it didn't see. */
function ModelNote({ model, make, name }: { model: ModelInfo; make: string; name: string }) {
  if (!model) return <p className="mt-2 text-sm text-muted">Price model: not enough listings yet (it needs 40 of this make and model); deals are judged against the middle price of what was found. It learns from every search and collector run.</p>;
  const pct = (b: number) => `${b >= 0 ? "+" : "−"}${Math.abs(Math.round((Math.exp(b) - 1) * 100))}%`;
  const usable = model.errorPct <= 15;
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-muted hover:text-foreground">
        Price model: trained on {model.n.toLocaleString("en-US")} {make} {name} listings, typical error ±{model.errorPct}% on listings it didn&apos;t see{usable ? "" : " (too rough to judge by yet)"}
      </summary>
      <p className="mt-1 text-muted">
        It predicts what each car should cost (price plus any dealer fee) from its age, miles, trim, region and seller, and is retrained from every listing seen so far each time this page opens.
        {model.left > 0 ? ` ${model.left.toLocaleString("en-US")} listing${model.left === 1 ? " was" : "s were"} left out of its learning as priced far from the rest (bait, down payments or typos).` : ""} What it learned:
      </p>
      <ul className="nums mt-1">
        {model.features.slice(1).map((f, i) => (
          <li key={f}>{f}: {pct(model.coef[i + 1])}</li>
        ))}
      </ul>
    </details>
  );
}

/** What changed since the last visit to this search (this device): new cars on Best so far and price drops, each with its link. */
export function SinceLastLook({ reviewed, since, otd, options, isBest }: { isBest: (r: Reviewed) => boolean; reviewed: Reviewed[]; since: string; otd: (r: Reviewed) => number | null; options: (r: Reviewed) => ReactNode }) {
  const s = sinceLast(reviewed, since);
  const picks = s.fresh.filter(isBest);
  const when = new Date(since).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (!s.fresh.length && !s.drops.length) return <p className="text-sm text-muted">Nothing new since your last look ({when}).</p>;
  const line = (r: Reviewed) => `${carName(r.car, { make: false })}, ${r.car.miles != null ? mi(r.car.miles) : "miles not shown"}, ${usd(otd(r) ?? r.cost)}${otd(r) ? " out the door" : ""}`;
  return (
    <div className="card border-accent">
      <h3 className="font-semibold">Since your last look ({when})</h3>
      <p className="mt-1">
        {s.fresh.length} new car{s.fresh.length === 1 ? "" : "s"}
        {picks.length ? `, ${picks.length} of them on Best so far` : ""}
        {s.drops.length ? `; ${s.drops.length} price drop${s.drops.length === 1 ? "" : "s"}` : ""}.
      </p>
      <ul className="nums mt-2 space-y-1">
        {picks.slice(0, 3).map((r) => (
          <li key={`n${r.id}`}>
            <span className="tag mr-2 bg-good-soft text-good">New</span>
            {line(r)}
            {options(r)}
          </li>
        ))}
        {s.drops.slice(0, 3).map((d) => (
          <li key={`d${d.r.id}`}>
            <span className={`tag mr-2 ${isBest(d.r) ? "bg-good-soft text-good" : "bg-surface-muted text-muted"}`}>Down {usd(d.amount)}</span>
            {line(d.r)}
            {options(d.r)}
          </li>
        ))}
      </ul>
    </div>
  );
}

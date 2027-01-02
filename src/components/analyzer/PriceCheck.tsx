"use client";

import { ManualCompare } from "./ManualCompare";
import { useEffect, useRef, useState } from "react";
import type { PriceState } from "@/app/actions/price";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { carFill } from "@/lib/listing/paste";
import { Turnstile, type TurnstileStatus } from "@/components/Turnstile";
import type { Analysis } from "@/lib/analyze";
import { readBuyerZip } from "@/lib/buyer-zip";
import type { HistoryRecord } from "@/lib/history/parse";
import type { LiveListing } from "@/lib/live/parse";
import { hybridForPricing } from "@/lib/nhtsa/parse";
import type { Comp, CompEstimate } from "@/lib/value/comps";
import { dealText, fmt, TOO_CHEAP_PCT, type DealLabel, type PriceSources, type Valuation } from "@/lib/value/estimate";
import type { PriceAnswer } from "@/lib/value/answer";
import { basisText, priceBasis } from "@/lib/value/basis";
import { dealerFee } from "@/lib/format";
import { carIdentity } from "@/lib/identity";
import { LiveFacts } from "./LiveListing";
import { LookupProgress, useElapsed } from "./LookupProgress";
import { SellValue } from "./SellValue";

/** Details the person can correct after the lookup (VIN only). null = use what was found. */
export type Details = { miles: string | null; trim: string | null };

type Props = {
  /** The analysis with live facts merged in. */
  a: Analysis;
  /** Row in "My cars" to store the result on, if the check was saved. */
  carId: number | null;
  state: PriceState;
  action: (formData: FormData) => void;
  pending: boolean;
  valuation: Valuation | null;
  /** Demo visitor: show the limits and the "I'm human" check. */
  guest?: boolean;
  /** Demo example: the date its data was recorded. */
  recordedAt?: string | null;
  /** Buying it (is the price fair?) or selling your own (what's it worth?). */
  purpose: "buy" | "sell";
  /** Only a VIN was entered: show the details to confirm. */
  vinOnly: boolean;
  details: Details;
  onDetails: (d: Details) => void;
  /** Miles and trim as found (listing, live listing or history), shown until edited. */
  known: { miles: number | null; trim: string | null; milesFrom: string | null };
  /** Selling: the private-sale and dealer valuations, and the for-sale comps. */
  sell: { privateV: Valuation | null; dealerV: Valuation | null; active: CompEstimate | null } | null;
  /** The page's one price answer (lib/value/answer.ts): its offer is the one shown, and it may rest on the similar cars. */
  answer?: PriceAnswer | null;
  /** The car's miles are disputed: no label, range or offer, only this (lib/verdict/full-check.ts milesHoldText). */
  hold?: string | null;
};

const TONE: Record<DealLabel, string> = {
  great: "text-good",
  good: "text-good",
  fair: "text-foreground",
  high: "text-warn",
  over: "text-bad",
};

// Free places to compare by hand. No Kelley Blue Book: its values are too far from real prices (the owner, 2026-12-27).
const CHECK_YOURSELF = [
  { name: "CarGurus price trends", href: "https://www.cargurus.com/research/price-trends" },
  { name: "Edmunds appraisal", href: "https://www.edmunds.com/appraisal/" },
];

/**
 * Features 2 + 2b: the live listing, listing history and price. With a valid
 * VIN it runs by itself (visitors once the "I'm human" check passes), so the
 * car is always looked up online before the result claims anything.
 */
export function PriceCheck(props: Props) {
  const { a, carId, state, action, pending, valuation: v, guest = false, recordedAt = null, purpose, vinOnly, details, onDetails, known, sell, answer = null, hold = null } = props;
  const l = a.listing;
  const d = a.decoded;
  // Client-only component (rendered after a check), so localStorage is safe here.
  const [zip, setZip] = useState(() => readBuyerZip().zip || l.zip || "");
  const [humanToken, setHumanToken] = useState<string | null>(null);
  const [humanStatus, setHumanStatus] = useState<TurnstileStatus | null>(null);
  // A Turnstile token works once: a new widget for each try.
  const [attempt, setAttempt] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const fired = useRef(false);
  const { year, make, model } = carIdentity(a);
  const vinOk = !!(l.vin && a.vinCheck?.ok);
  const done = state.status === "done" ? state : null;
  const selling = purpose === "sell";

  // Look the VIN up straight away: no button to press, and nothing is claimed before it's checked.
  const autoRun = vinOk && !recordedAt;
  useEffect(() => {
    if (!autoRun || fired.current || state.status !== "idle" || pending) return;
    if (guest && !humanToken) return;
    fired.current = true;
    formRef.current?.requestSubmit();
  }, [autoRun, state.status, pending, guest, humanToken]);

  // Visitors: the lookup waits for Cloudflare's "I'm human" pass. Say so, and say when it needs a click.
  const waitingForHuman = guest && autoRun && !done && !pending && !humanToken && state.status === "idle";
  const waited = useElapsed(waitingForHuman);

  if (!(vinOk || (year && make && model))) return null;
  // Looked up, but not priced yet (no ZIP anywhere): ask for one.
  const needsZip = !!done && !done.sources && !!done.car && !recordedAt;
  const zipOk = zip.length === 5 || (vinOk && zip.length === 0 && !done);
  const shown = selling ? sell?.privateV ?? null : v;
  const zipShown = zip.length === 5 ? zip : l.zip ?? null;
  const steps = [
    ...(vinOk ? [`Where it's listed now (${guest ? "Auto.dev" : "Auto.dev, then MarketCheck"})`, "Past listings of this VIN that MarketCheck recorded since 2015"] : []),
    `Similar cars listed now or recently ${zipShown ? `near ${zipShown}` : "near where it's listed"} (MarketCheck, Auto.dev)`,
  ];

  const form = (
    <form
      ref={formRef}
      action={action}
      onSubmit={() => {
        setAttempt((n) => n + 1);
        setHumanToken(null);
      }}
      className="space-y-3"
    >
      {!done && (
        <p className="max-w-2xl">
          {vinOk
            ? "Looking this VIN up online: where it's listed now, the past listings MarketCheck recorded, and the advertised prices of similar cars near you."
            : "Compares this car with the advertised prices of similar cars near you, listed now or recently ended."}
        </p>
      )}
      <input type="hidden" name="vin" value={vinOk ? l.vin ?? "" : ""} />
      <input type="hidden" name="year" value={year ?? ""} />
      <input type="hidden" name="make" value={make ? make[0] + make.slice(1).toLowerCase() : ""} />
      <input type="hidden" name="model" value={model ?? ""} />
      <input type="hidden" name="trim" value={details.trim ?? l.trim ?? (d?.trim && !/^hybrid$/i.test(d.trim) ? d.trim : "")} />
      <input type="hidden" name="miles" value={details.miles ?? l.miles ?? ""} />
      <input type="hidden" name="hybrid" value={{ true: "1", false: "0", null: "" }[String(hybridForPricing(d, l.adHybrid)) as "true" | "false" | "null"]} />
      <input type="hidden" name="carId" value={carId ?? ""} />
      <input type="hidden" name="price" value={l.price ?? ""} />
      <input type="hidden" name="sellerType" value={l.sellerType} />
      <input type="hidden" name="accident" value={l.accident} />
      <input type="hidden" name="titleStatus" value={l.titleStatus} />
      <input type="hidden" name="usage" value={l.usage} />
      <input type="hidden" name="listingZip" value={l.zip ?? ""} />
      <div className="flex flex-wrap items-end gap-3">
        <label className="w-40">
          <span className="text-sm font-semibold">Your ZIP code</span>
          <input
            name="zip"
            className="field mt-1"
            inputMode="numeric"
            autoComplete="postal-code"
            value={zip}
            onChange={(e) => setZip(e.target.value.replace(/\D/g, "").slice(0, 5))}
            placeholder="08540"
          />
        </label>
        <button type="submit" disabled={pending || !zipOk || (guest && !humanToken)} className="btn btn-primary">
          {pending ? (vinOk && !done ? "Looking it up…" : "Checking prices…") : state.status === "error" ? "Try again" : needsZip ? "Price it" : vinOk ? "Look it up" : "Check the price"}
        </button>
      </div>
      {pending && <LookupProgress steps={steps} usual={vinOk ? "5 to 15 seconds" : "3 to 10 seconds"} />}
      {waitingForHuman && (
        <p role="status" className={`rounded-md px-3 py-2 text-sm ${humanStatus === "interactive" || waited >= 6 ? "bg-warn-soft text-warn" : "text-muted"}`}>
          {humanStatus === "error"
            ? "The \"I'm human\" check didn't load. Turn off ad or script blockers for this site, or press Try the check again."
            : humanStatus === "expired"
              ? "The \"I'm human\" check timed out. Press Try the check again."
              : humanStatus === "interactive"
                ? "Cloudflare wants a quick check first: tick the box below and the lookup starts by itself."
                : waited >= 6
                ? "Still confirming you're not a bot (Cloudflare). If a box appears below, tick it: the lookup starts by itself."
                : "Confirming you're not a bot (Cloudflare), then the lookup starts by itself…"}
          {(humanStatus === "error" || humanStatus === "expired") && (
            <>
              {" "}
              <button
                type="button"
                className="link font-semibold"
                onClick={() => {
                  setHumanStatus(null);
                  setAttempt((n) => n + 1);
                }}
              >
                Try the check again
              </button>
            </>
          )}
        </p>
      )}
      {vinOk && !done && <p className="text-sm text-muted">The ZIP sets where prices are compared. Without one, it&apos;s priced where the car is listed.</p>}
      {guest ? (
        <>
          <p className="text-sm text-muted">
            Live lookups: two per visitor per day, and a few for everyone each day, because the listing data comes from free plans with small
            monthly limits. It starts by itself once the &quot;I&apos;m human&quot; check passes. The full examples on the home page include lookups.
          </p>
          <Turnstile key={attempt} action="price" onToken={(t) => { setHumanToken(t); if (t) setHumanStatus(null); }} onStatus={setHumanStatus} />
        </>
      ) : (
        <p className="text-sm text-muted">Uses up to 5 free listing-data lookups. The same car again today is free.</p>
      )}
      {state.status === "error" && !pending && (
        <p role="alert" className="rounded-md bg-bad-soft px-3 py-2 text-bad">
          {state.message} The rest of this report doesn&apos;t need the lookup and is already complete.
        </p>
      )}
      {!done && !v && !selling && (
        <p className="text-sm text-muted">
          No lookup needed: get a value from{" "}
          <ExternalLink href={CHECK_YOURSELF[1].href} className="link">Edmunds</ExternalLink> and tell it to VinVerdict in the box at the top
          (&quot;Edmunds private party 12,500&quot;). The price, the offer and the costs are worked out from it.
        </p>
      )}
    </form>
  );

  return (
    <section className="border-t border-border pt-8" id="price-check">
      <h2 className="section-title">{selling ? "What your car is worth" : "Is the price fair?"}</h2>

      {!done && v && !selling && (
        <div className="mb-6 space-y-4">
          <p className="text-sm text-muted">From the price guide value you told VinVerdict (in the box above). The check below compares it with cars for sale nearby.</p>
          {v.unpriced ? <p className="rounded-md bg-warn-soft px-4 py-3">{v.unpriced}</p> : <ValueSummary v={v} price={l.price} fee={dealerFee(l)} answer={answer} hold={hold} />}
          <Sources v={v} />
        </div>
      )}
      {!done && form}

      {done && (
        <div className="space-y-8">
          {recordedAt && (
            <p className="text-sm text-muted">
              Example data recorded on {recordedAt}
              {done.sources ? ` for ZIP ${done.sources.zip}` : ""}, from the same sources a live check uses.
            </p>
          )}

          {vinOk && <FoundOnline vin={l.vin!} live={done.live} history={done.history} guest={guest} />}

          {vinOnly && done.car && <ConfirmDetails car={done.car} details={details} onDetails={onDetails} known={known} canReprice={!!done.sources?.comps} />}

          {needsZip && form}

          {selling ? (
            sell?.privateV ? (
              <SellValue privateV={sell.privateV} dealerV={sell.dealerV} live={done.live} active={sell.active} zip={done.sources!.zip} />
            ) : (
              done.sources && <p>Not enough similar cars nearby to price it. Try the links below.</p>
            )
          ) : v ? (
            <>
              <ValueSummary v={v} price={l.price} fee={dealerFee(l)} answer={answer} hold={hold} />
              {done.sources && <PriceBasis sources={done.sources} miles={l.miles} />}
            </>
          ) : (
            done.sources && <p>Not enough similar cars nearby to price this one. Try the links below.</p>
          )}
          {!selling && done.live && <LiveFacts l={done.live} />}
          {shown && !shown.unpriced && <Sources v={shown} />}
          {done.sources?.marketDays && (
            <p>
              Similar listings near {done.sources.zip} ended after about <strong>{done.sources.marketDays} days</strong>
              {done.live?.daysOnMarket ? <>; this one has been listed for <strong>{done.live.daysOnMarket}</strong>.</> : "."}{" "}
              <span className="text-muted">
                {selling ? "Priced inside the range, yours should sell in about that time." : "Cars that sit longer than usual have more room to negotiate."}
              </span>
            </p>
          )}
          {done.sources && <SimilarCars comps={[...(done.sources.sold?.closest ?? []), ...(done.sources.active?.closest ?? [])]} />}
          <div>
            <h3 className="font-semibold">Compare by hand</h3>
            <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
              {CHECK_YOURSELF.map((c) => (
                <ExternalLink key={c.name} href={c.href} className="link">{c.name}</ExternalLink>
              ))}
            </p>
          </div>
          {done.notes.length > 0 && (
            <ul className="space-y-1 text-sm text-muted">
              {done.notes.map((n) => <li key={n}>Note: {n}</li>)}
            </ul>
          )}
        </div>
      )}

      {!selling && l.price != null && <ManualCompare asking={l.price} />}
    </section>
  );
}

function ValueSummary({ v, price, fee = 0, answer = null, hold = null }: { v: Valuation; price: number | null; fee?: number; answer?: PriceAnswer | null; hold?: string | null }) {
  if (v.unpriced) {
    return (
      <div className="space-y-2">
        <p className="rounded-md bg-warn-soft px-4 py-3">{v.unpriced}</p>
        <p className="nums text-muted">For reference, the same car with a clean history: {fmt(v.low)}–{fmt(v.high)}.</p>
      </div>
    );
  }
  // The miles are disputed: the estimate was made for miles nobody can vouch for, so no label, range or offer.
  if (hold) {
    return (
      <div className="space-y-2">
        <p className="font-serif text-2xl font-semibold text-warn">Price on hold</p>
        <p className="rounded-md bg-warn-soft px-4 py-3">{hold}.</p>
        {price !== null && <p className="nums text-muted">The asking price is still {fmt(price)}{fee > 0 ? `, plus the dealer's ${fmt(fee)} fee` : ""}.</p>}
      </div>
    );
  }
  // Where the asking price sits on a bar from 20% under the low end to 20% over the high end.
  const min = v.low * 0.8;
  const max = v.high * 1.2;
  const pos = (n: number) => `${Math.min(100, Math.max(0, ((n - min) / (max - min)) * 100))}%`;
  const diff = price !== null ? v.fair - price : null;
  // The similar cars for sale outweigh a low-confidence check: the page's answer comes from them (the Deal finder).
  if (answer?.basis === "similar-cars") {
    return (
      <div className="space-y-3">
        <p className="rounded-md bg-warn-soft px-4 py-3">
          This price check has low confidence ({v.confidenceWhy}): about {fmt(v.fair)}. The page goes by {answer.basisText} instead:{" "}
          <strong>{answer.labelText ?? "not labelled"}</strong>, fair {fmt(answer.low)}–{fmt(answer.high)}. The offer is in the{" "}
          <a href="#deal-finder" className="link">Deal finder</a>.
        </p>
        <p className="text-sm text-muted">
          Confidence: <strong className="text-foreground">{v.confidence}</strong> ({v.confidenceWhy}).
        </p>
      </div>
    );
  }
  // The page's answer decides (it withholds the offer during a payment warning); the price check's own only without one.
  const open = answer ? answer.open : v.offer?.open ?? null;
  const walk = answer ? answer.walkAway : v.offer?.max ?? null;
  return (
    <div className="space-y-5">
      <div>
        {v.label && <p className={`font-serif text-3xl font-semibold ${v.pctUnder != null && v.pctUnder >= TOO_CHEAP_PCT ? "text-bad" : TONE[v.label]}`}>{dealText(v)}</p>}
        {v.pctUnder != null && v.pctUnder >= TOO_CHEAP_PCT && (
          <p className="mt-1 font-semibold text-bad">
            {Math.round(v.pctUnder * 100)}% under the most likely price. That can be real (damage, a seller in a hurry), but it&apos;s the bait fake listings use: see the car, the title and the seller&apos;s ID in person before any money changes hands.
          </p>
        )}
        <p className="nums mt-1 text-lg">
          Fair price for this car: <strong>{fmt(v.low)}–{fmt(v.high)}</strong>
          <span className="text-muted">, most likely {fmt(v.fair)}</span>
        </p>
        {diff !== null && Math.abs(diff) >= 100 && (
          <p className="nums text-muted">
            The asking price is {fmt(Math.abs(diff))} {diff > 0 ? "under" : "over"} the most likely price.
          </p>
        )}
        {price !== null && fee > 0 && (
          <p className="nums text-sm text-muted">
            Compared using {fmt(price)}, the price before the dealer&apos;s {fmt(fee)} fee. The offer below is for that price too; the fee
            comes on top (see Out the door).
          </p>
        )}
        <p className="mt-1 text-sm text-muted">
          Confidence: <strong className="text-foreground">{v.confidence}</strong> ({v.confidenceWhy}).
        </p>
        {v.assumesClean && (
          <p className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-sm">
            Priced as a car with no accidents and a clean title, which isn&apos;t confirmed yet. Record what the history report says (above) and
            this updates.
          </p>
        )}
      </div>

      <div aria-hidden className="relative h-10">
        <div className="absolute inset-x-0 top-4 h-2 rounded-full bg-surface-muted" />
        <div className="absolute top-4 h-2 rounded-full bg-good/50" style={{ left: pos(v.low), width: `calc(${pos(v.high)} - ${pos(v.low)})` }} />
        {price !== null && (
          <div className="absolute top-0 -translate-x-1/2 text-center" style={{ left: pos(price) }}>
            <div className="mx-auto h-10 w-0.5 bg-foreground" />
          </div>
        )}
        <span className="nums absolute top-7 -translate-x-1/2 text-xs text-muted" style={{ left: pos(v.low) }}>{fmt(v.low)}</span>
        <span className="nums absolute top-7 -translate-x-1/2 text-xs text-muted" style={{ left: pos(v.high) }}>{fmt(v.high)}</span>
      </div>
      {price !== null && <p className="-mt-2 text-sm text-muted">The tall line is the asking price; green is the fair range.</p>}

      {v.offer && open != null && walk != null && (
        <div className="rounded-md border-l-4 border-l-accent bg-accent-soft px-5 py-4">
          <p className="nums text-lg">
            Offer <strong>{fmt(open)}</strong> to start. Don&apos;t go above <strong>{fmt(walk)}</strong>.
          </p>
          {answer?.openWhy && <p className="nums mt-1 text-sm text-muted">{answer.openWhy}.</p>}
          {answer?.disagree && (
            <p className="nums mt-2 text-sm font-semibold text-warn">
              {answer.disagree.name} say{answer.disagree.name.endsWith("s") ? "" : "s"} about {fmt(answer.disagree.likely)} ({Math.round(Math.abs(answer.disagree.pct) * 100)}% {answer.disagree.pct > 0 ? "more" : "less"}): {answer.disagree.why}.
            </p>
          )}
          {v.offer.reasons.length > 0 && (
            <>
              <p className="mt-2 font-semibold">Reasons to give the seller</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {v.offer.reasons.map((r) => <li key={r}>{r}</li>)}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** What the estimate rests on: how many similar cars, how close, how recent, and any reason to doubt it. */
function PriceBasis({ sources, miles }: { sources: PriceSources; miles: number | null }) {
  const comps = sources.comps;
  // Older saved checks kept only the counts.
  if (!comps) {
    const n = [sources.sold?.n && `${sources.sold.n} ended`, sources.active?.n && `${sources.active.n} current`].filter(Boolean).join(" and ");
    return n ? <p className="text-sm text-muted">Based on {n} listings within 100 miles.</p> : null;
  }
  const b = priceBasis({ ...comps, target: { ...comps.target, miles: miles ?? comps.target.miles } });
  return (
    <p className="text-sm text-muted">
      {basisText(b)}
      {b.cautions.length > 0 && <span className="text-warn"> Caution: {b.cautions.join("; ")}.</span>}
    </p>
  );
}

function Sources({ v }: { v: Valuation }) {
  return (
    <div>
      <h3 className="font-semibold">How we worked it out</h3>
      <ul className="nums mt-2 divide-y divide-border border-y border-border">
        {v.sources.map((s) => (
          <li key={s.name} className="flex flex-wrap justify-between gap-x-4 py-2">
            <span>
              {s.name}
              <span className="block text-sm text-muted">{s.note}</span>
            </span>
            <span className="font-semibold">{fmt(s.value)}</span>
          </li>
        ))}
        {v.adjustments.map((x) => (
          <li key={x.label} className="flex justify-between gap-4 py-2">
            <span>{x.label}</span>
            <span className="font-semibold text-bad">{Math.round(x.pct * 100)}%</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-muted">
        Clean-history dealer prices first, then this car&apos;s history and seller. Used cars usually sell 4–11% under their first
        asking price, private sellers ask 10–20% less than dealers, and a past accident takes about 3–12% off (
        <ExternalLink href="https://www.cargurus.com/press/20121213.html">CarGurus study, 2012</ExternalLink>), so damage is shown as that whole
        range.
      </p>
    </div>
  );
}

function SimilarCars({ comps }: { comps: Comp[] }) {
  const list = comps.slice(0, 8);
  if (!list.length) return null;
  return (
    <div>
      <h3 className="font-semibold">Similar cars nearby</h3>
      <p className="text-sm text-muted">The closest matches by year and miles. Their prices are before any accident or seller adjustment.</p>
      <ul className="nums mt-2 divide-y divide-border border-y border-border">
        {list.map((c, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 py-2">
            {c.photos?.[0] && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.photos[0]} alt="" width={64} height={40} loading="lazy" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.style.display = "none")} className="h-10 w-16 shrink-0 rounded object-cover" />
            )}
            <span className="min-w-0 flex-1">
              {[c.year, c.trim].filter(Boolean).join(" ")} · {c.miles.toLocaleString("en-US")} mi
              <span className="text-sm text-muted">
                {" "}· {c.sold ? `listing ended${c.seen ? ` around ${c.seen}` : ""}, last advertised` : "asking now"}
                {c.city ? ` · ${c.city}${c.state ? `, ${c.state}` : ""}` : ""}
              </span>
            </span>
            <span>
              <strong>{fmt(c.price)}</strong>
            </span>
            <CarOptions
              className="basis-full"
              car={`${[c.year, c.trim].filter(Boolean).join(" ")}, ${fmt(c.price)}`}
              url={c.url}
              place={c.city ? false : c.state || null}
              fill={carFill({ name: [c.year, c.trim].filter(Boolean).join(" "), price: c.price, miles: c.miles, vin: c.vin, place: [c.city, c.state].filter(Boolean).join(", "), url: c.url })}
              gone={c.sold}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** After a VIN lookup: say plainly what was found online, and what wasn't. */
function FoundOnline({ vin, live, history, guest }: { vin: string; live: LiveListing | null; history: HistoryRecord[] | null; guest: boolean }) {
  if (live && !live.removedAt) return null; // the listing is shown in detail below
  const past = history?.length ?? 0;
  const searched = `listing data covering most US dealer websites (${guest ? "Auto.dev" : "Auto.dev and MarketCheck"}) and this VIN's listing history since 2015 (MarketCheck)`;
  return (
    <div className="rounded-md border border-border bg-surface px-4 py-3">
      <p className="font-semibold">{past > 0 || live ? "Not for sale online right now" : `No online listing found for VIN ${vin}`}</p>
      <p className="mt-1 text-sm">
        We searched {searched}.{" "}
        {past > 0
          ? `It was listed ${past} time${past === 1 ? "" : "s"} before: see "Where this car has been listed" below.`
          : live
            ? "Its last listing has ended."
            : "It hasn't been listed on any of them."}
      </p>
      <p className="mt-1 text-sm text-muted">
        Facebook Marketplace and most Craigslist ads aren&apos;t in this data. If it&apos;s listed there, paste the listing text or screenshots at the
        top for the full check. Otherwise confirm the details below to price it.
      </p>
    </div>
  );
}

/** VIN only: what the VIN says, plus the miles and trim to price it at. Edits re-price instantly. */
function ConfirmDetails({ car, details, onDetails, known, canReprice }: {
  car: { year: number; make: string; model: string };
  details: Details;
  onDetails: (d: Details) => void;
  known: Props["known"];
  canReprice: boolean;
}) {
  const miles = details.miles ?? known.miles?.toString() ?? "";
  const trim = details.trim ?? known.trim ?? "";
  return (
    <div>
      <h3 className="font-semibold">Confirm the details</h3>
      <p className="mt-1 text-sm text-muted">
        Year, make and model come from the VIN (NHTSA decode). Check the miles and trim: they move the price most.
        {canReprice ? " Changes re-price instantly from the same similar cars, with no new lookup." : ""}
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <p className="min-w-40">
          <span className="block text-sm font-semibold">Car (from the VIN)</span>
          <span className="mt-1 block py-2">
            {car.year} {car.make[0].toUpperCase() + car.make.slice(1).toLowerCase()} {car.model}
          </span>
        </p>
        <label className="w-40">
          <span className="text-sm font-semibold">Trim</span>
          <input
            className="field mt-1"
            value={trim}
            maxLength={40}
            onChange={(e) => onDetails({ ...details, trim: e.target.value.replace(/[^\w .\/-]/g, "") })}
            placeholder="e.g. LE, EX-L"
          />
        </label>
        <label className="w-36">
          <span className="text-sm font-semibold">Miles</span>
          <input
            className="field mt-1"
            inputMode="numeric"
            value={miles}
            onChange={(e) => onDetails({ ...details, miles: e.target.value.replace(/\D/g, "").slice(0, 6) })}
            placeholder="e.g. 95000"
          />
        </label>
      </div>
      {details.miles === null && known.milesFrom && <p className="mt-1 text-sm text-muted">Miles {known.milesFrom}. Change them if the odometer says otherwise.</p>}
      <p className="mt-2 text-sm text-muted">Accidents and title: set them under the history report above.</p>
    </div>
  );
}

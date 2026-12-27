import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerHub } from "@/components/cars/OwnerHub";
import { MarketRows } from "@/components/market/MarketRows";
import { MARKET_MODELS } from "@/lib/market/rows";
import { listMarket } from "@/lib/market/store";
import { deepLinks } from "../board-data";

export const metadata: Metadata = { title: "Market data" };

/**
 * Every listing the market table keeps (supabase/migrations/20261209b_market_listings.sql), each linked to the listing
 * itself so the owner can cross-check what was stored (Amogh, 2026-12-09). Read with the owner's session (RLS).
 */
export default function MarketPage({ searchParams }: { searchParams: Promise<{ model?: string; q?: string }> }) {
  return (
    <>
      <OwnerHub active="/searches" description="Every Camry Hybrid and Accord Hybrid listing the collector has read, at any price, kept to judge each car against its twins. Each one links to the listing itself." />
      <Suspense fallback={<p className="text-muted">Loading the market data…</p>}>
        {searchParams.then((p) => (
          <Market model={typeof p.model === "string" ? p.model : ""} q={typeof p.q === "string" ? p.q.slice(0, 60) : ""} />
        ))}
      </Suspense>
    </>
  );
}

const SHOW = 500;

async function Market({ model, q }: { model: string; q: string }) {
  // The dates read the clock: render per request.
  await connection();
  const [r, deep] = await Promise.all([listMarket(180, 20_000), deepLinks()]);
  if (!r.ok)
    return r.reason === "not-set-up" ? (
      <p className="text-muted">The market data appears here once supabase/migrations/20261209b_market_listings.sql has been run in Supabase.</p>
    ) : (
      <p className="text-bad">Couldn&apos;t load the market data just now. Reload to try again.</p>
    );
  const fam = MARKET_MODELS.find((m) => m.key === model);
  const needle = q.trim().toLowerCase();
  const rows = r.value
    .filter((x) => !fam || (x.make === fam.make && x.model === fam.model))
    .filter((x) => !needle || `${x.year} ${x.car.trim ?? ""} ${x.vin ?? ""} ${x.source} ${x.car.city ?? ""} ${x.car.state ?? ""}`.toLowerCase().includes(needle));
  const tab = (key: string, label: string) => (
    <Link href={key ? `/searches/market?model=${key}` : "/searches/market"} className={model === key ? "font-semibold underline" : "link"} aria-current={model === key ? "page" : undefined}>
      {label}
    </Link>
  );
  return (
    <section className="space-y-4">
      <p>
        <Link href="/searches" className="link">Back to Auto search</Link>
      </p>
      <nav className="flex flex-wrap gap-4 text-sm" aria-label="Which model">
        {tab("", "Both")}
        {MARKET_MODELS.map((m) => <span key={m.key}>{tab(m.key, m.label)}</span>)}
      </nav>
      <form action="/searches/market" className="flex flex-wrap items-end gap-2 text-sm">
        {fam && <input type="hidden" name="model" value={fam.key} />}
        <label className="flex flex-col">
          <span>Find (year, trim, VIN, site or place)</span>
          <input name="q" defaultValue={q} maxLength={60} className="field" />
        </label>
        <button className="btn btn-secondary">Find</button>
      </form>
      <p className="text-sm text-muted nums">
        {rows.length.toLocaleString("en-US")} listing{rows.length === 1 ? "" : "s"} seen in the last 180 days
        {rows.length > SHOW ? `; the ${SHOW} seen most recently are shown` : ""}. &ldquo;Title&rdquo; is what the listing itself says; it is not a history check.
      </p>
      {rows.length === 0 ? (
        <p className="text-muted">Nothing yet: the collector adds listings here on its next run.</p>
      ) : (
        <MarketRows rows={rows.slice(0, SHOW)} deep={deep} />
      )}
    </section>
  );
}

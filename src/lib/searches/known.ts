import type { MarketCar } from "@/lib/deal/market";
import { notADrop } from "@/lib/deal/offers";
import { placeOf, sourceName } from "./review";

/**
 * What the owner's Auto searches already know about one exact car (same VIN, or the same listing link): when it was
 * first seen and at what price, every price change, and every site it's listed on. Free: his own stored listings.
 */
export type KnownRow = { url: string; source: string; price: number; prices: { p: number; at: string }[]; first_seen: string; last_seen: string; car: MarketCar };

export type KnownCar = {
  firstSeen: string;
  firstPrice: number;
  /** Where it was first seen ("by a dealer", "on Facebook Marketplace"). */
  firstWhere: string;
  /** Days between first seen and the latest sighting. */
  days: number;
  /** The price changes of the listing with the longest history, oldest first (only when it changed). */
  history: { p: number; at: string }[];
  /** The biggest drop within one listing: its highest price minus its price now (null when none came down). */
  dropped: number | null;
  /** Every listing of it, cheapest first. */
  /** `self`: this is the listing being checked (its link, with or without tracking). */
  listings: { site: string; where: string; url: string; price: number; miles: number | null; lastSeen: string; self: boolean; /** Where it's sold, when its listing says. */ place: string | null }[];
  /** The listings' miles disagree by 3,000 or more (odometer or a typo). */
  milesSpread: { low: number; high: number } | null;
};

export function knownCar(rows: KnownRow[], self: string[] = []): KnownCar | null {
  if (!rows.length) return null;
  const pointsOf = (r: KnownRow) => (r.prices?.length ? r.prices : [{ p: r.price, at: r.first_seen }]);
  const firstOf = (r: KnownRow) => [...pointsOf(r)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  const earliest = [...rows].sort((a, b) => Date.parse(firstOf(a).at) - Date.parse(firstOf(b).at))[0];
  const first = firstOf(earliest);
  const firstSeen = rows.map((r) => r.first_seen).sort()[0];
  const lastSeen = rows.map((r) => r.last_seen).sort().at(-1)!;
  const longest = [...rows].sort((a, b) => (b.prices?.length ?? 0) - (a.prices?.length ?? 0))[0];
  const history = (longest.prices ?? []).filter((x, i, all) => i === 0 || x.p !== all[i - 1].p);
  // A drop is only ever within one listing: two sites asking different prices isn't a price cut.
  const drop = Math.max(0, ...rows.map((r) => { const top = Math.max(...pointsOf(r).map((x) => x.p)); return r.car && notADrop(r.car, top, r.price) ? 0 : top - r.price; }));
  const miles = rows.map((r) => r.car?.miles).filter((m): m is number => typeof m === "number");
  const spread = miles.length >= 2 && Math.max(...miles) - Math.min(...miles) >= 3_000 ? { low: Math.min(...miles), high: Math.max(...miles) } : null;
  return {
    firstSeen,
    firstPrice: first.p,
    firstWhere: placeOf(sourceName(earliest)),
    days: Math.max(0, Math.round((Date.parse(lastSeen) - Date.parse(firstSeen)) / 86_400_000)),
    history: history.length >= 2 ? history : [],
    dropped: drop >= 100 ? drop : null,
    listings: rows
      .map((r) => ({ site: sourceName(r), where: placeOf(sourceName(r)), url: r.url, price: r.price, miles: r.car?.miles ?? null, lastSeen: r.last_seen, self: self.includes(r.url), place: [r.car?.city, r.car?.state].filter(Boolean).join(", ") || null }))
      .sort((a, b) => a.price - b.price),
    milesSpread: spread,
  };
}

/** The link as stored by the searches, and without its query or fragment (Facebook and others add tracking). */
export function linkForms(url: string): string[] {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return [];
    const bare = `${u.origin}${u.pathname}`;
    return [...new Set([url, bare, bare.endsWith("/") ? bare.slice(0, -1) : `${bare}/`])];
  } catch {
    return [];
  }
}

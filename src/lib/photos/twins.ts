/**
 * What a listing's photos say once compared with every photo VinVerdict has seen (plan step 4): other listings with
 * the same photos (stolen photos, a dealer posing as private, the same car relisted, with its first-seen date), and
 * stock or placeholder photos many listings share. Pure: the route reads the rows (photo_twins), this decides.
 *
 * Accuracy first: one photo counts on its own only when every hash agrees ("same"); a match on one hash (a thumbnail,
 * a cropped or mirrored copy) needs a second photo of the same listing to count. A photo shared by 4 or more other
 * listings is a stock or placeholder photo and proves nothing about either car.
 */

import { fromSigned, samePhoto, type PhotoPrint, type Same } from "./print";

/** A stored print as the database returns it (bigints as numbers or text). */
export type PrintRow = {
  i: number;
  listing: string;
  host: string;
  photo: number;
  p: string | number;
  d: string | number;
  c: string | number;
  s: string | number;
  price: number | null;
  place: string | null;
  car: string | null;
  first_seen: string;
  last_seen: string;
};

export type Twin = {
  listing: string;
  host: string;
  car: string | null;
  price: number | null;
  place: string | null;
  firstSeen: string;
  lastSeen: string;
  /** Which of this listing's photos (0 = first) match which of theirs, and how. */
  photos: { mine: number; theirs: number; how: Same }[];
};

export type TwinLine = { tone: "bad" | "warn" | "info"; text: string; href: string | null };

const STOCK_AT = 4;

export function findTwins(mine: { i: number; print: PhotoPrint }[], rows: PrintRow[]): { twins: Twin[]; stock: number[] } {
  const byI = new Map(mine.map((m) => [m.i, m.print]));
  const hits: (PrintRow & { how: Same })[] = [];
  for (const r of rows) {
    const a = byI.get(r.i);
    if (!a) continue;
    const how = samePhoto(a, { p: fromSigned(r.p), d: fromSigned(r.d), c: fromSigned(r.c), s: fromSigned(r.s) });
    if (how) hits.push({ ...r, how });
  }
  // Stock or placeholder: one of my photos in 4+ other listings.
  const listingsPer = new Map<number, Set<string>>();
  for (const h of hits) listingsPer.set(h.i, (listingsPer.get(h.i) ?? new Set()).add(h.listing));
  const stock = [...listingsPer].filter(([, ls]) => ls.size >= STOCK_AT).map(([i]) => i).sort((a, b) => a - b);

  const by = new Map<string, Twin>();
  for (const h of hits) {
    if (stock.includes(h.i)) continue;
    const t = by.get(h.listing) ?? { listing: h.listing, host: h.host, car: h.car, price: h.price, place: h.place, firstSeen: h.first_seen, lastSeen: h.last_seen, photos: [] };
    if (!t.photos.some((x) => x.mine === h.i)) t.photos.push({ mine: h.i, theirs: h.photo, how: h.how });
    else if (h.how === "same") t.photos = t.photos.map((x) => (x.mine === h.i ? { mine: h.i, theirs: h.photo, how: "same" } : x));
    if (h.first_seen < t.firstSeen) t.firstSeen = h.first_seen;
    by.set(h.listing, t);
  }
  const twins = [...by.values()]
    .filter((t) => t.photos.some((x) => x.how === "same") || t.photos.length >= 2)
    .map((t) => ({ ...t, photos: t.photos.sort((a, b) => a.mine - b.mine) }))
    .sort((a, b) => b.photos.length - a.photos.length || a.firstSeen.localeCompare(b.firstSeen));
  return { twins, stock };
}

const SITE: [RegExp, string][] = [
  [/facebook\.com$/, "Facebook Marketplace"], [/craigslist\.org$/, "Craigslist"], [/offerup\.com$/, "OfferUp"], [/cargurus\.com$/, "CarGurus"],
  [/autotrader\.com$/, "Autotrader"], [/cars\.com$/, "Cars.com"], [/carmax\.com$/, "CarMax"], [/carvana\.com$/, "Carvana"], [/truecar\.com$/, "TrueCar"],
  [/autolist\.com$/, "Autolist"],
];
export const siteName = (host: string) => SITE.find(([re]) => re.test(host))?.[1] ?? host;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const safe = (u: string) => {
  try {
    return new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};

/** Plain sentences for the panel and the result page: each says what was seen, and what it could mean. */
export function twinLines(me: { price: number | null; place: string | null; printed: number }, found: { twins: Twin[]; stock: number[] }): TwinLine[] {
  const out: TwinLine[] = [];
  for (const t of found.twins.slice(0, 5)) {
    const n = t.photos.length;
    const how = t.photos.every((x) => x.how === "mirrored") ? " (mirrored)" : "";
    const where = [siteName(t.host), t.place ? `in ${t.place}` : null, t.price != null ? `at ${usd(t.price)}` : null].filter(Boolean).join(" ");
    const priceGap = me.price != null && t.price != null && Math.abs(me.price - t.price) >= Math.max(300, me.price * 0.05);
    const placeGap = !!me.place && !!t.place && me.place.toLowerCase() !== t.place.toLowerCase();
    const base = `${n === 1 ? "One of its photos is" : `${n} of its photos are`} the same as ${t.car ? `a ${t.car}` : "another listing"} on ${where}${how}, first seen ${day(t.firstSeen)}.`;
    if (how) {
      out.push({ tone: "bad", text: `${base} Mirrored photos are a trick to hide stolen pictures from image search: ask for a photo of the car with today's date written on paper.`, href: safe(t.listing) });
    } else if (priceGap || placeGap) {
      const gap = [priceGap ? `${usd(Math.abs(me.price! - t.price!))} ${t.price! < me.price! ? "less" : "more"} there` : null, placeGap ? "another place" : null].filter(Boolean).join(", ");
      out.push({ tone: "warn", text: `${base} (${gap}.) The same seller may post on more than one site, but another price or place can mean stolen photos or a dealer posing as private: ask which one is real, and see the VIN on the car.`, href: safe(t.listing) });
    } else {
      out.push({ tone: "info", text: `${base} Probably the same car posted again: it has been for sale since at least ${day(t.firstSeen)}.`, href: safe(t.listing) });
    }
  }
  if (found.stock.length) {
    const all = me.printed > 0 && found.stock.length >= me.printed;
    out.push({
      tone: all ? "bad" : "info",
      text: all
        ? "Every photo VinVerdict read here also appears in 4 or more other listings: stock or placeholder photos, none of this car. Ask for real photos before going further."
        : `${found.stock.length === 1 ? "One photo is" : `${found.stock.length} photos are`} also in 4 or more other listings (a stock or placeholder photo); it says nothing about this car.`,
      href: null,
    });
  }
  return out;
}

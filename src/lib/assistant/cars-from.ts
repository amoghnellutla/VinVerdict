/** The board's cars as "Ask about your cars" reads them (./cars): one row a car, in the board's own order, every word from its own decision and place. Pure. */
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { carName } from "@/lib/deal/market";
import { mi } from "@/lib/format";
import { aboutMiles } from "@/lib/geo/distance";
import type { Grouped } from "@/lib/searches/best";
import { inBoardOrder, moneyWords, reportOf, type Where } from "@/lib/searches/look";
import { sourceOf } from "@/lib/searches/match";
import { cleanRecord, hasTitle, lastSeen } from "@/lib/searches/place";
import { sourceName } from "@/lib/searches/review";
import { listingKey, reportHref } from "@/lib/searches/run-view";
import type { AskedCar } from "./cars";

const unique = (xs: string[]) => xs.filter((t, k) => xs.indexOf(t) === k);
/** A site's "ANN ARBOR" as a person writes it. */
const tidy = (t: string) => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase()) : t);
const said = (xs: (string | null)[]) => unique(xs.filter((t): t is string => !!t));

/**
 * The cars waiting for a better price in the page's own order (`page`: their keys, from lib/searches/look): it puts the nearest
 * to its target first, which the board's order doesn't know. Every other car keeps its place.
 */
export function waitingAsShown(pool: AskedCar[], page: string[]): AskedCar[] {
  const at = new Map(page.map((k, i) => [k, i]));
  const mine = pool.filter((c) => c.section === "waiting" && at.has(c.key));
  const ranks = mine.map((c) => c.rank).sort((a, b) => a - b);
  const now = new Map([...mine].sort((a, b) => at.get(a.key)! - at.get(b.key)!).map((c, i) => [c.key, ranks[i]]));
  return pool.map((c) => (now.has(c.key) ? { ...c, rank: now.get(c.key)! } : c));
}

export function askedCars(decided: Grouped[], now: Date, where: Where): AskedCar[] {
  return inBoardOrder(decided, now, where).map(({ offers, rank, first }, k) => {
    const { x, p } = offers[0];
    const { r } = x;
    const d = x.decision.behind ? { ...x.decision, ...x.decision.behind } : x.decision;
    const ads = offers.flatMap((o) => [o.x.r, ...(o.x.r.merged ?? [])]);
    const at = where(x);
    const vin = (r.vin ?? r.car.vin)?.toUpperCase() ?? null;
    return {
      key: vin ?? listingKey(r.url), vin, name: carName(r.car) || "This car", year: r.car.year, model: r.car.hybrid && r.car.model && !/hybrid/i.test(r.car.model) ? `${r.car.model} Hybrid` : r.car.model ?? "",
      trim: r.car.trim, color: r.car.color, city: r.car.city && tidy(r.car.city), state: r.car.state, cities: said(ads.map((a) => a.car.city)), states: said(ads.map((a) => a.car.state)), away: at.away, price: r.price, cost: r.cost, money: moneyWords(r, d.price.charges), miles: r.car.miles,
      facts: [r.car.miles != null ? mi(r.car.miles) : "Miles not stated", [r.car.city ? [tidy(r.car.city), r.car.state].filter(Boolean).join(", ") : at.place || null, at.away != null ? `${aboutMiles(at.away)} away` : null].filter(Boolean).join(", ")].filter(Boolean),
      under: r.typical ? (r.below ?? 0) / r.typical : null,
      section: p.section, group: p.group, first: first === true, rank: k, high: rank.high, holds: unique(p.needs.length ? p.needs.map((q) => q.text) : [d.reason]),
      title: hasTitle(d) ? "record" : d.title.state === "branded" ? "bad" : d.title.state === "seller" ? "said" : "unknown",
      accidents: cleanRecord(d) ? "none" : d.accident.state === "reported" ? "reported" : "unknown",
      oneOwner: ads.some((a) => a.car.oneOwner === true || a.car.history?.owners === 1), stale: !lastSeen(x, now).there, heavy: r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR,
      private: r.car.seller === "private", found: r.firstSeen, next: p.needs[0]?.next || d.action, free: reportOf(offers),
      url: r.url, site: /^(?:facebook|craigslist|web)$/.test(r.source) ? sourceName(r) : sourceOf(r.url), report: reportHref(r),
    };
  });
}

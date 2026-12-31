/** The board's cars as "Ask about your cars" reads them (./cars): one row a car, every word from its own decision and place. Pure. */
import { HEAVY_USE_PER_YEAR } from "@/lib/deal/insights";
import { carName } from "@/lib/deal/market";
import { mi } from "@/lib/format";
import { aboutMiles } from "@/lib/geo/distance";
import type { Grouped } from "@/lib/searches/best";
import { freeReport } from "@/lib/searches/eligibility";
import { byCar, moneyWords } from "@/lib/searches/look";
import { sourceOf } from "@/lib/searches/match";
import { hasTitle, lastSeen } from "@/lib/searches/place";
import { sourceName } from "@/lib/searches/review";
import { listingKey, reportHref } from "@/lib/searches/run-view";
import type { AskedCar } from "./cars";

const unique = (xs: string[]) => xs.filter((t, k) => xs.indexOf(t) === k);
/** A site's "ANN ARBOR" as a person writes it. */
const tidy = (t: string) => (t === t.toUpperCase() ? t.toLowerCase().replace(/\b[a-z]/g, (x) => x.toUpperCase()) : t);
const said = (xs: (string | null)[]) => unique(xs.filter((t): t is string => !!t));

export function askedCars(decided: Grouped[], now: Date, where: (x: Grouped) => { place: string; away: number | null }): AskedCar[] {
  return byCar(decided, now).map((offers) => {
    const { x, p } = offers[0];
    const { r, decision: d } = x;
    const ads = offers.flatMap((o) => [o.x.r, ...(o.x.r.merged ?? [])]);
    const at = where(x);
    const vin = (r.vin ?? r.car.vin)?.toUpperCase() ?? null;
    return {
      key: vin ?? listingKey(r.url), vin, name: carName(r.car) || "This car", year: r.car.year, model: r.car.hybrid && r.car.model && !/hybrid/i.test(r.car.model) ? `${r.car.model} Hybrid` : r.car.model ?? "",
      trim: r.car.trim, color: r.car.color, city: r.car.city && tidy(r.car.city), state: r.car.state, cities: said(ads.map((a) => a.car.city)), states: said(ads.map((a) => a.car.state)), away: at.away, price: r.price, cost: r.cost, money: moneyWords(r, d.price.charges), miles: r.car.miles,
      facts: [r.car.miles != null ? mi(r.car.miles) : "Miles not stated", [r.car.city ? [tidy(r.car.city), r.car.state].filter(Boolean).join(", ") : at.place || null, at.away != null ? `${aboutMiles(at.away)} away` : null].filter(Boolean).join(", ")].filter(Boolean),
      under: r.typical ? (r.below ?? 0) / r.typical : null,
      section: p.section, holds: unique(p.needs.length ? p.needs.map((q) => q.text) : [d.reason]),
      title: hasTitle(d) ? "record" : d.title.state === "branded" ? "bad" : d.title.state === "seller" ? "said" : "unknown",
      accidents: d.accident.state === "none" && d.accident.providers.length ? "none" : d.accident.state === "reported" ? "reported" : "unknown",
      oneOwner: ads.some((a) => a.car.oneOwner === true || a.car.history?.owners === 1), stale: !lastSeen(x, now).there, heavy: r.perYear != null && r.perYear > HEAVY_USE_PER_YEAR,
      private: r.car.seller === "private", found: r.firstSeen, next: p.needs[0]?.next || d.action, free: freeReport(r),
      url: r.url, site: /^(?:facebook|craigslist|web)$/.test(r.source) ? sourceName(r) : sourceOf(r.url), report: reportHref(r),
    };
  });
}

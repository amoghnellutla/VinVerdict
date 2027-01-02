import { CarOptions } from "@/components/CarOptions";
import { carName } from "@/lib/deal/market";
import { mi, usd } from "@/lib/format";
import { carFill } from "@/lib/listing/paste";
import { linkedDeep, type DeepOption } from "@/lib/searches/car-options";
import { cleanLabel } from "@/lib/market/labels";
import type { MarketListing } from "@/lib/market/store";

/** What the listing itself says about the title (its own words and feed flags only: no outside check is implied). */
export const TITLE_SAYS = { verified: "Clean title stated", clean: "Clean title stated", unknown: "Title not stated", branded: "Brand or accident words" } as const;

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });

/** The market table's listings, each linked to the listing itself so what was stored can be cross-checked. */
export function MarketRows({ rows, deep = {} }: { deep?: Record<string, DeepOption>; rows: Pick<MarketListing, "url" | "source" | "vin" | "price" | "miles" | "car" | "prices" | "firstSeen" | "lastSeen">[] }) {
  return (
    <ul className="divide-y divide-border">
      {rows.map((x) => {
        const was = x.prices.length > 1 ? x.prices[0].price : null;
        const says = TITLE_SAYS[cleanLabel({ car: x.car })];
        const who = x.car.seller === "private" ? "Private seller" : x.car.seller === "dealer" ? x.car.dealer || "Dealer" : null;
        const where = [x.car.city, x.car.state].filter(Boolean).join(", ") || null;
        return (
          <li key={x.url} className="py-2 text-sm nums [overflow-wrap:anywhere]">
            <span className="font-semibold">{carName(x.car, { make: true })}</span> {usd(x.price)}
            {was != null && was !== x.price ? <span className="text-muted"> (first seen at {usd(was)})</span> : null}, {x.miles != null ? mi(x.miles) : "miles not stated"}
            <br />
            <span className="text-muted">
              {[who, where, x.source].filter(Boolean).join(", ")}. <span className={says === TITLE_SAYS.branded ? "text-bad" : ""}>{says}</span>.{" "}
              {x.vin ? `VIN ${x.vin}. ` : "No VIN. "}
              Seen {day(x.firstSeen)}
              {day(x.lastSeen) !== day(x.firstSeen) ? ` to ${day(x.lastSeen)}` : ""}.
            </span>
            <CarOptions className="" car={`${carName(x.car, { make: true })}, ${usd(x.price)}`} url={x.url} place={where ? false : null} fill={carFill({ name: carName(x.car, { make: true }), price: x.price, miles: x.miles, vin: x.vin, place: where, url: x.url })} deep={linkedDeep(deep, x.url, x.vin)} />
          </li>
        );
      })}
    </ul>
  );
}

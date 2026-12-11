import { feeIsExact } from "@/lib/deal/fees";
import { carName } from "@/lib/deal/market";
import type { Reviewed } from "./review";

/** The listing's facts as a paste for VinVerdict's own check (its words when they were read, else its card facts). */
export function checkText(r: Pick<Reviewed, "car" | "price" | "url">): string {
  const c = r.car;
  return (
    c.adText ??
    [carName(c), `$${r.price.toLocaleString("en-US")}`, c.fee?.amount != null && c.fee.amount > 0 && feeIsExact(c.fee) ? `Documentation fee $${c.fee.amount.toLocaleString("en-US")}` : "", c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "", c.vin ? `VIN ${c.vin}` : "", c.seller === "private" ? "Private seller" : c.dealer ? `Dealer: ${c.dealer}` : "", [c.city, c.state].filter(Boolean).join(", "), r.url]
      .filter(Boolean)
      .join("\n")
  );
}

/** The link that opens this car in VinVerdict's full check (the home page reads the listing from the address). */
export const checkHref = (r: Pick<Reviewed, "car" | "price" | "url">) => `/#check=${encodeURIComponent(checkText(r))}`;

import { feeIsExact } from "@/lib/deal/fees";
import { carName } from "@/lib/deal/market";
import type { Reviewed } from "./review";

/**
 * What the listing's site states about the title and accidents (its card or feed), as lines the check reads. The
 * check treats them as the listing's own claims (assumptions), never as a record. Without them the deep check saw the
 * title as unknown while the search had read "Clean title" on the site (live audit 2026-12-11), and the two disagreed.
 */
function stated(c: Reviewed["car"], words: string): string[] {
  const has = (re: RegExp) => re.test(words);
  return [
    c.cleanTitle === true && !has(/clean title/i) ? "Clean title" : "",
    has(/accident/i) ? "" : c.accident === "reported" ? "Accident reported" : c.accident === "none" ? "No accidents reported" : "",
  ].filter(Boolean);
}

/** The listing's facts as a paste for VinVerdict's own check (its words when they were read, else its card facts). */
export function checkText(r: Pick<Reviewed, "car" | "price" | "url">): string {
  const c = r.car;
  if (c.adText) return [c.adText, ...stated(c, c.adText)].join("\n");
  return [
    carName(c),
    `$${r.price.toLocaleString("en-US")}`,
    c.fee?.amount != null && c.fee.amount > 0 && feeIsExact(c.fee) ? `Documentation fee $${c.fee.amount.toLocaleString("en-US")}` : "",
    c.miles != null ? `${c.miles.toLocaleString("en-US")} miles` : "",
    c.vin ? `VIN ${c.vin}` : "",
    c.seller === "private" ? "Private seller" : c.dealer ? `Dealer: ${c.dealer}` : "",
    [c.city, c.state].filter(Boolean).join(", "),
    ...stated(c, ""),
    r.url,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The link that opens this car in VinVerdict's full check (the home page reads the listing from the address). */
export const checkHref = (r: Pick<Reviewed, "car" | "price" | "url">) => `/#check=${encodeURIComponent(checkText(r))}`;

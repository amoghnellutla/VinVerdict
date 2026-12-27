/**
 * The price facts at the top of a result (components/analyzer/Result.tsx `CarLine`), worked out here so the words and
 * the arithmetic are tested. One figure per labelled choice, never a single certain total when the ad leaves a charge
 * open: a product priced without its status makes the figure "at least", with the total if it's required and extra; a
 * cash price and a dealer-financing price stay two labelled choices; fees the ad adds without an amount are unknown,
 * never $0. Whole dollars throughout (the ad's own figures are whole dollars).
 */

import { dealerFee, usd } from "@/lib/format";
import { termsTotals, unclearNames, type ParsedListing } from "./parse";

export type PriceFact = { value: string; label: string };

const sum = (xs: { amount: number }[]) => xs.reduce((s, x) => s + x.amount, 0);

export function priceFacts(l: ParsedListing, entered = ""): PriceFact[] {
  const out: PriceFact[] = [];
  const fee = dealerFee(l);
  const unstated = l.feeUnstated ? "; plus dealer fees the ad doesn't state" : "";
  if (l.price != null) {
    const base = l.price + fee;
    const what = l.priceOptions ? "cash price" : "asking";
    const label = fee ? `${what} with the ${usd(fee)} dealer fee (${usd(l.price)} before it)${entered}` : `${what}${entered}`;
    const open = l.addonsUnclear ?? [];
    if (open.length) {
      out.push({ value: `At least ${usd(base)}`, label: `${label}${unstated}; potentially ${usd(base + sum(open))} if ${unclearNames(open)} mandatory and not in the price` });
    } else {
      out.push({ value: usd(base), label: `${label}${unstated}` });
    }
    if (l.priceOptions) {
      const f = l.priceOptions.financing + fee;
      out.push({ value: `${open.length ? "At least " : ""}${usd(f)}`, label: `with dealer financing${fee ? ` and the ${usd(fee)} fee` : ""}, before finance charges, ${l.priceOptions.condition}` });
    }
    return out;
  }
  const t = l.priceTerms ? termsTotals(l.priceTerms) : null;
  if (t && l.priceTerms) {
    const of = `above the advertised ${l.priceTerms.down != null ? "balance" : "price"} of ${usd(l.priceTerms.advertised)}`;
    const revised = t.revised != null ? `; ${usd(t.revised)} if the seller's removal is confirmed in writing` : "";
    out.push(t.potential != null
      ? { value: `At least ${usd(t.total)} before tax and registration`, label: `${usd(t.over)} ${of}; potentially ${usd(t.potential)} if ${unclearNames(t.unclear)} mandatory and not in the price${revised}` }
      : { value: `${usd(t.total)} before tax and registration`, label: `${usd(t.over)} ${of}${revised}` });
  }
  return out;
}

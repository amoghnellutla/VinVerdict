/**
 * The ad's own financing example ("Estimated monthly payment of $214 based on a vehicle price of $14,876, 8.49% APR
 * for 72 months, $2,975 down payment, and $12,086 amount financed. Total of all payments: $18,441"), read as it is
 * written, and checked against the ad's cash price. Pure. Nothing here is VinVerdict's estimate: every number is the
 * ad's, and the only thing computed is the difference the ad doesn't explain.
 */

export type FinanceExample = {
  monthly: number | null;
  apr: number | null;
  months: number | null;
  down: number | null;
  financed: number | null;
  /** "Total of all payments", as the ad says it (some include the down payment). */
  totalPayments: number | null;
  /** Amount financed minus (cash price with the dealer's fees minus the down payment), when all are known. */
  gap: number | null;
};

const num = (s: string) => Number(s.replace(/[$,\s]/g, ""));
const AMT = String.raw`\$\s?(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d{1,6}(?:\.\d{2})?)`;

/** `text` is the normalized (lowercase) listing text. `cash` is the price plus the dealer's own fees, when known. */
export function financeExample(text: string, cash: number | null): FinanceExample | null {
  const financed = new RegExp(String.raw`${AMT}\s*(?:amount financed|financed)\b|\bamount financed:?\s*${AMT}`).exec(text);
  // The example's own terms come from around its "amount financed" first: a price box's "Cash $14,998 / Down Payment
  // $2,975" would otherwise read $14,998 as the down payment.
  const near = financed ? text.slice(Math.max(0, financed.index - 300), financed.index + 200) : "";
  const first = (re: RegExp) => (near && re.exec(near)) || re.exec(text);
  const down = first(new RegExp(String.raw`${AMT}\s*down(?: payment)?(?=\s*[,.;)]|\s+(?:and|with|for|at|required)\b)|\bdown payment:?\s*${AMT}`));
  const monthly = first(new RegExp(String.raw`\bmonthly payment of ${AMT}|${AMT}\s*(?:\/\s*mo\b|per month|a month)`));
  const apr = first(/(\d{1,2}(?:\.\d{1,3})?)%\s*apr\b/);
  const months = first(/\b(?:for )?(\d{2,3})\s*(?:months|mo\.?)\b/);
  const total = new RegExp(String.raw`\btotal of (?:all )?payments:?\s*${AMT}`).exec(text);
  const pick = (m: RegExpExecArray | null) => (m ? num(m[1] ?? m[2]) : null);
  const ex: FinanceExample = {
    monthly: pick(monthly),
    apr: apr ? Number(apr[1]) : null,
    months: months ? Number(months[1]) : null,
    down: pick(down),
    financed: pick(financed),
    totalPayments: pick(total),
    gap: null,
  };
  if (ex.financed == null && ex.monthly == null) return null;
  if (cash != null && ex.financed != null && ex.down != null) {
    const gap = Math.round(ex.financed - (cash - ex.down));
    // Rounding in the ad's own example isn't a gap; a gap the size of a second car isn't this example's.
    if (Math.abs(gap) >= 1 && Math.abs(gap) <= 5_000) ex.gap = gap;
  }
  return ex;
}

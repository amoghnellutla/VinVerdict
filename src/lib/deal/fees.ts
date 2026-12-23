/**
 * A dealer's doc fee for a car, from the best source there is (Amogh, 2026-12-06: "layered, best source first", never
 * a made-up number):
 *   the fee the buyer typed → a private seller (none) → the listing says its price includes the fees → the fee in the
 *   ad → the same dealer's fee, read from its own website → the state's legal maximum → not known.
 * Out-the-door prices are compared with these fees in them, so a low price with a big fee doesn't look like a deal.
 * Pure.
 */

import type { SourceRef } from "@/lib/sources";

export type FeeSource = "you" | "private" | "included" | "ad" | "dealer" | "cap" | "unknown";
export type Fee = { amount: number | null; source: FeeSource };

export const FEE_SOURCE_TEXT: Record<FeeSource, string> = {
  you: "the fee you entered",
  private: "private seller: no dealer fee",
  included: "the price includes the dealer's fees",
  ad: "the dealer's fee in the ad",
  dealer: "this dealer's fee, read from its own website",
  cap: "the state's legal maximum doc fee",
  unknown: "dealer fee not known",
};

/** Exact (said by the ad, the dealer's own site, the seller being private, or the buyer) vs an upper bound or unknown. */
export const feeIsExact = (f: Fee) => f.source !== "cap" && f.source !== "unknown";

/**
 * States whose law caps the doc fee on a used-car sale, with the official page that says so (each fetched and read,
 * 2026-12-06). Only confirmed figures: Illinois and Ohio cap it by law but publish no official 2026 amount; Texas and
 * South Carolina only review fees above $225; Georgia, Utah and Maine say there's no limit. A state missing here has
 * no cap VinVerdict can cite. Where two caps apply (California $85 or $70, Pennsylvania $490 or $409, Oregon $250 or
 * $200), the higher is used: the most the fee can be.
 */
export type DocFeeCap = { cap: number; year: number; source: SourceRef; pctOfPrice?: number; noFeeUnder?: number; note?: string };
const cap = (name: string, href: string) => ({ name, href });
export const DOC_FEE_CAPS: Record<string, DocFeeCap> = {
  AR: { cap: 129, year: 2021, source: cap("Arkansas State Police: dealer service and handling fee rules", "https://media.ark.org/dps/UMVD-Service-Handling-Fees-Rules_Current-Effective-as-of-7.23.21.pdf") },
  CA: { cap: 85, year: 2024, source: cap("California DMV: document processing charge (manual §3.030)", "https://www.dmv.ca.gov/portal/wp-json/wp/v2/dmv_handbook/13504"), note: "$70 if the dealer isn't a DMV partner" },
  IA: { cap: 180, year: 2026, source: cap("Iowa Code 322.19A: documentary fee", "https://www.legis.iowa.gov/docs/code/322.19A.pdf") },
  IN: { cap: 261.72, year: 2026, source: cap("Indiana Secretary of State: documentary fees in 2026", "https://www.in.gov/sos/dealer/files/Doc-Fees-in-2026.pdf") },
  LA: { cap: 436, year: 2026, source: cap("Louisiana Motor Vehicle Commission: maximum documentary fee for 2026", "https://www.lmvc.la.gov/wp-content/uploads/2026/01/Bulletin-2026-001-Maximum-Documentary-Fee-for-2026-Calendar-Year.pdf") },
  MD: { cap: 800, year: 2024, source: cap("Maryland Code, Transportation §15-311.1: dealer processing charge", "https://mgaleg.maryland.gov/2026RS/Statute_Web/gtr/15-311.1.pdf") },
  MI: { cap: 280, pctOfPrice: 0.05, year: 2025, source: cap("Michigan DIFS Bulletin 2025-03-CF: documentary preparation fee", "https://www.michigan.gov/difs/-/media/Project/Websites/difs/Bulletins/2025/Bulletin_2025-03-CF.pdf") },
  MN: { cap: 350, pctOfPrice: 0.1, year: 2025, source: cap("Minnesota Statutes 168.27, subd. 31: documentary fee", "https://www.revisor.mn.gov/statutes/cite/168.27") },
  MO: { cap: 620.79, year: 2026, source: cap("Missouri Department of Revenue: 2026 maximum administrative fee", "https://dor.mo.gov/motor-vehicle/dealers-lienholders/documents/DealerNewsletterApril2026.pdf") },
  MS: { cap: 425, year: 2026, source: cap("Mississippi Motor Vehicle Commission: Regulation 8", "https://www.mmvc.ms.gov/sites/mmvc/files/rules/Regulation8.pdf") },
  NY: { cap: 175, year: 2026, source: cap("New York DMV: let the buyer be aware", "https://dmv.ny.gov/brochure/let-the-buyer-be-aware") },
  OR: { cap: 250, year: 2026, source: cap("Oregon ORS 822.043: document processing fee", "https://www.oregonlegislature.gov/bills_laws/ors/ors822.html"), note: "$200 if the dealer doesn't use an integrator" },
  PA: { cap: 490, year: 2026, source: cap("Pennsylvania State Board of Vehicle Manufacturers, Dealers and Salespersons: 2026 documentary fee", "https://www.pa.gov/content/dam/copapwp-pagov/en/dos/department-and-offices/bpoa/vehicle/Annual%20Fee.pdf"), note: "$409 if not filed electronically" },
  RI: { cap: 400, noFeeUnder: 10_000, year: 2022, source: cap("Rhode Island rule 280-RICR-30-20-1 §1.6(N)", "https://rules.sos.ri.gov/Regulations/part/280-30-20-1") },
  WA: { cap: 200, year: 2022, source: cap("Washington RCW 46.70.180: documentary service fee", "https://app.leg.wa.gov/RCW/default.aspx?cite=46.70.180") },
};

/** The most a dealer in `state` may charge as a doc fee on a car at `price`; null when the state has no cap on file. */
export function capFor(state: string | null, price: number): { amount: number; cap: DocFeeCap } | null {
  const c = state ? DOC_FEE_CAPS[state.toUpperCase()] : undefined;
  if (!c) return null;
  if (c.noFeeUnder && price < c.noFeeUnder) return { amount: 0, cap: c };
  const amount = c.pctOfPrice ? Math.min(c.cap, price * c.pctOfPrice) : c.cap;
  return { amount: Math.round(amount * 100) / 100, cap: c };
}

export type FeeInput = {
  seller: "dealer" | "private" | null;
  /** The car's price, for caps that are a share of it. */
  price?: number | null;
  feesIncluded: boolean | null;
  /** The dealer's state (two letters), for its legal cap. */
  state: string | null;
  /** The fee printed in this car's own listing. */
  adFee?: number | null;
  /** This dealer's fee read from its own website (another of its listings). */
  dealerFee?: number | null;
  /** The fee the buyer typed. */
  youFee?: number | null;
};

const ok = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 5_000;

export function feeFor(c: FeeInput): Fee {
  if (ok(c.youFee)) return { amount: Math.round(c.youFee), source: "you" };
  if (c.seller === "private") return { amount: 0, source: "private" };
  if (c.feesIncluded === true) return { amount: 0, source: "included" };
  if (ok(c.adFee)) return { amount: Math.round(c.adFee), source: "ad" };
  if (ok(c.dealerFee)) return { amount: Math.round(c.dealerFee), source: "dealer" };
  const capped = capFor(c.state, c.price ?? Infinity);
  if (capped) return { amount: Math.round(capped.amount), source: "cap" };
  return { amount: null, source: "unknown" };
}

/** A dealer's website, as the key its fee is kept under: "www.toyotaofashland.com" → "toyotaofashland.com". */
export function dealerSite(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
    // Marketplaces list many dealers' cars: their address says nothing about which dealer.
    return /(?:^|\.)(?:cargurus|cars|autotrader|carmax|carvana|truecar|edmunds|facebook|craigslist|offerup|ebay|autotempest|autolist|kbb)\.com$|craigslist\.org$/.test(h) ? null : h;
  } catch {
    return null;
  }
}

const FEE_WORDS = String.raw`(?:doc(?:ument(?:ation|ary)?)?\.?|dealer|processing|administrative|admin|service|documentary service)`;
/**
 * A dealer's doc fee as its own website words it, beyond what the listing reader knows: a "Documentation Fee $699"
 * label (the amount may be on the next line), or a disclaimer "Tax, tag, title, license and $399 service fee are
 * extra". Only ever run on a dealer's own pages, so the fee is that dealer's. $50 to $3,000, else nothing.
 */
export function dealerSiteFee(text: string): number | null {
  const labelled = new RegExp(String.raw`\b${FEE_WORDS} (?:fee|charge)s?\b(?: of)?\s*:?\s*\$\s?(\d{2,4}(?:\.\d{2})?)\b`, "i").exec(text);
  const disclaimed = new RegExp(String.raw`\$\s?(\d{2,4}(?:\.\d{2})?)\s+(?:non-?negotiable\s+)?${FEE_WORDS} (?:fee|charge)\b`, "i").exec(text);
  const n = Number((labelled ?? disclaimed)?.[1]);
  return Number.isFinite(n) && n >= 50 && n <= 3_000 ? Math.round(n) : null;
}

/** "The vehicle price includes the documentation fee" on a dealer's own site. */
export function dealerSiteIncludesFee(text: string): boolean {
  return /\bprice(?:s)? (?:include|includes|including) (?:all |the |any )?(?:dealer |doc(?:ument(?:ation|ary)?)? |processing |administrative )(?:fees?|charges?)\b/i.test(text);
}

/**
 * A listing feed's price for a car whose ad shows a price plus a dealer fee, put on the ad's footing (before the
 * fee). Feeds often give the total: Auto.dev reads Autotrader's "Total Price", which has the dealer's fee in it (a
 * $7,995 + $699 car comes back as $8,694). Comparing that with $7,995, or adding the $699 again, made a car look
 * pricier or "up $699" when nothing changed (Amogh, 2026-12-10). The feed's price is read as the total when it's
 * nearer the ad's price plus the fee than the ad's price alone, so a later drop of the total is still read right.
 */
export function feedBase(feed: number, ad: { price: number | null; fee: number | null }): { base: number; feeIncluded: boolean } {
  const fee = ad.fee != null && ad.fee > 0 ? ad.fee : 0;
  if (!fee || ad.price == null) return { base: feed, feeIncluded: false };
  return Math.abs(feed - (ad.price + fee)) < Math.abs(feed - ad.price) ? { base: feed - fee, feeIncluded: true } : { base: feed, feeIncluded: false };
}
